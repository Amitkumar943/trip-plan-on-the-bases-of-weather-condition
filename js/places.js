import {
  getOverpassSearchRadiusKm,
  getOverpassRegion,
  OVERPASS_ENDPOINTS_BY_REGION,
  OVERPASS_FALLBACK_ENDPOINTS,
  PLACE_SEARCH_RADIUS_KM,
} from "./config.js";

const EARTH_RADIUS_KM = 6371;
const DISCOVERY_CACHE_TTL = 6 * 60 * 60 * 1000;
const CUSTOM_SEARCH_CACHE_TTL = 15 * 60 * 1000;
const CACHE_LIMIT = 40;
const MIN_REQUEST_GAP_MS = 2000;

const discoveryCache = new Map();
const customSearchCache = new Map();
let requestQueue = Promise.resolve();
let lastRequestAt = 0;

function readCache(cache, key, ttl) {
  const entry = cache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache(cache, key, value, ttl) {
  cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + ttl });
  while (cache.size > CACHE_LIMIT) {
    cache.delete(cache.keys().next().value);
  }
}

function getCityKey(city) {
  return `${city.latitude.toFixed(5)},${city.longitude.toFixed(5)}`;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatLowerBound(value) {
  return (Math.floor(value * 100000) / 100000).toFixed(5);
}

function formatUpperBound(value) {
  return (Math.ceil(value * 100000) / 100000).toFixed(5);
}

function getSearchBoundingBoxes(city, radiusKm = PLACE_SEARCH_RADIUS_KM) {
  const angularRadius = radiusKm / EARTH_RADIUS_KM;
  const latitudeRadians = (city.latitude * Math.PI) / 180;
  const latitudeDelta = (angularRadius * 180) / Math.PI;
  const latitudeBounds = [
    Math.max(-90, city.latitude - latitudeDelta),
    Math.min(90, city.latitude + latitudeDelta),
  ];
  const longitudeRatio = Math.sin(angularRadius) / Math.cos(latitudeRadians);
  const longitudeDelta = Math.abs(longitudeRatio) >= 1
    ? 180
    : (Math.asin(Math.abs(longitudeRatio)) * 180) / Math.PI;
  const west = city.longitude - longitudeDelta;
  const east = city.longitude + longitudeDelta;
  const south = formatLowerBound(latitudeBounds[0]);
  const north = formatUpperBound(latitudeBounds[1]);

  if (west < -180) {
    return [
      `${south},${formatLowerBound(west + 360)},${north},180.00000`,
      `${south},-180.00000,${north},${formatUpperBound(east)}`,
    ];
  }
  if (east > 180) {
    return [
      `${south},${formatLowerBound(west)},${north},180.00000`,
      `${south},-180.00000,${north},${formatUpperBound(east - 360)}`,
    ];
  }
  return [`${south},${formatLowerBound(west)},${north},${formatUpperBound(east)}`];
}

function buildDiscoveryQuery(city, radiusKm = getOverpassSearchRadiusKm(city)) {
  const tagFilters = [
    '["tourism"~"^(attraction|viewpoint|museum|artwork|zoo|aquarium|theme_park|gallery)$"]',
    '["historic"~"^(monument|castle|fort|fortress|fortification|monastery|battlefield|tomb|memorial|archaeological_site|ruins|city_gate|manor|wayside_shrine|wayside_cross|heritage|church|building)$"]',
    '["leisure"~"^(park|garden|nature_reserve|water_park)$"]',
    '["amenity"~"^(museum|arts_centre|theatre)$"]',
    '["amenity"="place_of_worship"]["wikidata"]',
    '["man_made"~"^(monument|obelisk|lighthouse)$"]',
    '["natural"~"^(water|waterfall|peak|cave_entrance|spring|hot_spring|beach|volcano|cliff|geyser|glacier)$"]',
    '["waterway"="waterfall"]',
    '["water"~"^(lake|reservoir|lagoon|oxbow)$"]',
  ];
  const selectors = getSearchBoundingBoxes(city, radiusKm).flatMap((bbox) => tagFilters.map(
    (tagFilter) => `  nwr(${bbox})["name"]${tagFilter};`,
  ));
  return `[out:json][timeout:20][maxsize:134217728];
(
${selectors.join("\n")}
);
out center;`;
}

function buildBoundaryDiscoveryQuery(areaId) {
  const tagFilters = [
    '["tourism"~"^(attraction|viewpoint|museum|artwork|zoo|aquarium|theme_park|gallery)$"]',
    '["historic"~"^(monument|castle|fort|fortress|fortification|monastery|battlefield|tomb|memorial|archaeological_site|ruins|city_gate|manor|wayside_shrine|wayside_cross|heritage|church|building)$"]',
    '["leisure"~"^(park|garden|nature_reserve|water_park)$"]',
    '["amenity"~"^(museum|arts_centre|theatre)$"]',
    '["amenity"="place_of_worship"]["wikidata"]',
    '["man_made"~"^(monument|obelisk|lighthouse)$"]',
    '["natural"~"^(water|waterfall|peak|cave_entrance|spring|hot_spring|beach|volcano|cliff|geyser|glacier)$"]',
    '["waterway"="waterfall"]',
    '["water"~"^(lake|reservoir|lagoon|oxbow)$"]',
  ];
  return `[out:json][timeout:20][maxsize:134217728];
(
${tagFilters.map((tagFilter) => `  nwr(area:${areaId})["name"]${tagFilter};`).join("\n")}
);
out center;`;
}

function buildCustomSearchQuery(city, query) {
  const namePattern = `.*${escapeRegex(query)}.*`;
  const selectors = getSearchBoundingBoxes(city).map((bbox) => (
    `nwr(${bbox})["name"~${JSON.stringify(namePattern)},i];`
  ));
  return `[out:json][timeout:20][maxsize:134217728];
(
${selectors.join("\n")}
);
out center;`;
}

function readCoordinates(element) {
  const latitude = Number.isFinite(element.lat) ? element.lat : element.center?.lat;
  const longitude = Number.isFinite(element.lon) ? element.lon : element.center?.lon;
  if (
    !Number.isFinite(latitude)
    || !Number.isFinite(longitude)
    || latitude < -90
    || latitude > 90
    || longitude < -180
    || longitude > 180
  ) {
    return null;
  }
  return { latitude, longitude };
}

function getCategory(tags) {
  if (tags["heritage:operator"] === "whc" || tags.unesco === "yes") {
    return "UNESCO World Heritage Sites";
  }
  if (["museum", "gallery"].includes(tags.tourism) || tags.amenity === "museum") {
    return "Museums and galleries";
  }
  if (["park", "garden", "nature_reserve"].includes(tags.leisure)) {
    return "Gardens and public parks";
  }
  if (["water", "waterfall", "beach"].includes(tags.natural)
    || tags.waterway === "waterfall"
    || ["lake", "reservoir", "lagoon", "oxbow"].includes(tags.water)) {
    return "Waterfalls, lakes and beaches";
  }
  if (["peak", "cave_entrance", "spring", "hot_spring", "volcano", "cliff", "geyser", "glacier"].includes(tags.natural)
    || tags.leisure === "nature_reserve") {
    return "National parks and natural attractions";
  }
  if (tags.amenity === "place_of_worship" || ["church", "wayside_shrine"].includes(tags.historic)) {
    return "Religious and cultural landmarks";
  }
  if (
    tags.historic
    && ["castle", "fort", "fortress", "fortification"].includes(tags.historic)
  ) {
    return "Forts and castles";
  }
  if (tags.historic === "building") {
    return "Famous buildings and architecture";
  }
  if (
    tags.historic
    && [
      "monument",
      "castle",
      "fort",
      "fortress",
      "memorial",
      "archaeological_site",
      "ruins",
      "city_gate",
      "manor",
      "wayside_shrine",
      "wayside_cross",
      "fortification",
      "monastery",
      "battlefield",
      "tomb",
      "heritage",
    ].includes(tags.historic)
  ) {
    return "Historical monuments and forts";
  }
  if (
    tags.man_made === "lighthouse"
  ) {
    return "Famous buildings and architecture";
  }
  if (
    tags.man_made === "monument"
    || tags.man_made === "obelisk"
    || tags.tourism === "artwork"
  ) {
    return "Other notable landmarks";
  }
  if (
    ["arts_centre", "theatre"].includes(tags.amenity)
    || ["stadium", "water_park"].includes(tags.leisure)
  ) {
    return "Other notable landmarks";
  }
  if (["zoo", "aquarium", "theme_park", "attraction", "viewpoint"].includes(tags.tourism)) {
    return "Famous tourist attractions";
  }
  return "Additional nearby places";
}

function buildAddress(tags) {
  if (typeof tags["addr:full"] === "string" && tags["addr:full"].trim()) {
    return tags["addr:full"].trim();
  }

  const parts = [
    tags["addr:housenumber"],
    tags["addr:street"] || tags["addr:place"],
    tags["addr:suburb"],
    tags["addr:city"],
    tags["addr:postcode"],
    tags["addr:state"],
    tags["addr:country"],
  ].filter((part) => typeof part === "string" && part.trim());

  return [...new Set(parts)].join(", ");
}

function calculateDistanceKm(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(second.latitude - first.latitude);
  const longitudeDelta = radians(second.longitude - first.longitude);
  const firstLatitude = radians(first.latitude);
  const secondLatitude = radians(second.latitude);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(firstLatitude)
      * Math.cos(secondLatitude)
      * Math.sin(longitudeDelta / 2) ** 2;

  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function normalizeElement(element, city) {
  const tags = element.tags && typeof element.tags === "object" ? element.tags : {};
  const coordinates = readCoordinates(element);
  const name = typeof tags.name === "string" ? tags.name.trim() : "";

  if (!element.type || !Number.isInteger(element.id) || !name || !coordinates) {
    return null;
  }

  const osmUrl = `https://www.openstreetmap.org/${encodeURIComponent(element.type)}/${element.id}`;
  const wikidataId = typeof tags.wikidata === "string" && /^Q\d+$/.test(tags.wikidata)
    ? tags.wikidata
    : "";
  const wikipediaTag = typeof tags.wikipedia === "string" ? tags.wikipedia.trim() : "";
  const wikipediaParts = wikipediaTag.match(/^([a-z-]+):(.+)$/i);
  const wikipediaUrl = wikipediaParts
    ? `https://${wikipediaParts[1]}.wikipedia.org/wiki/${encodeURIComponent(wikipediaParts[2].replace(/ /g, "_"))}`
    : "";
  return {
    osmType: element.type,
    osmId: element.id,
    source: "OpenStreetMap",
    sourceId: `${element.type}/${element.id}`,
    sourceIds: { osm: `${element.type}/${element.id}` },
    osmTags: tags,
    wikidataId,
    wikidataUrl: wikidataId ? `https://www.wikidata.org/wiki/${wikidataId}` : "",
    wikipediaUrl,
    name,
    category: getCategory(tags),
    address: buildAddress(tags),
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    distanceKm: calculateDistanceKm(city, coordinates),
    osmUrl,
    classificationEvidence: [`OpenStreetMap tags: ${Object.entries(tags)
      .filter(([key]) => ["tourism", "historic", "leisure", "amenity", "natural", "waterway", "water", "man_made"].includes(key))
      .map(([key, value]) => `${key}=${value}`)
      .join(", ")}`],
  };
}

function normalizeElements(elements, city, {
  includeOther = false,
  radiusKm = PLACE_SEARCH_RADIUS_KM,
  scope = "city_vicinity",
} = {}) {
  const places = [];
  const seenIds = new Set();

  elements.forEach((element) => {
    const place = normalizeElement(element, city);
    if (
      !place
      || (scope !== "city_boundary" && place.distanceKm > radiusKm)
      || (!includeOther && place.category === "Other named place")
    ) {
      return;
    }

    const idKey = `${place.osmType}/${place.osmId}`;
    if (seenIds.has(idKey)) {
      return;
    }

    seenIds.add(idKey);
    place.scope = scope;
    places.push(place);
  });

  return places.sort((first, second) => first.distanceKm - second.distanceKm);
}

async function requestOverpassAt(endpoint, query, signal) {
  const elapsed = Date.now() - lastRequestAt;
  const remainingDelay = Math.max(0, MIN_REQUEST_GAP_MS - elapsed);
  if (remainingDelay) {
    await new Promise((resolve) => setTimeout(resolve, remainingDelay));
  }
  if (signal?.aborted) {
    throw new DOMException("The Overpass request was cancelled.", "AbortError");
  }

  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  signal?.addEventListener("abort", forwardAbort, { once: true });
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 20000);

  try {
    lastRequestAt = Date.now();
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      },
      body: new URLSearchParams({ data: query }),
      signal: controller.signal,
      referrerPolicy: "origin",
    });

    const contentType = response.headers.get("content-type") || "";
    if (!/^application\/(?:json|[\w.-]+\+json)(?:\s*;|$)/i.test(contentType)) {
      throw new Error(
        `returned an unexpected content type${contentType ? ` (${contentType})` : ""} (HTTP ${response.status})`,
      );
    }

    const responseText = await response.text();
    let data = null;
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error(`returned a non-JSON response (HTTP ${response.status})`);
    }

    if (!data || typeof data !== "object") {
      throw new Error("returned an unexpected response format");
    }

    if (!response.ok || data.remark) {
      const detail = typeof data.remark === "string"
        ? `: ${data.remark.slice(0, 200)}`
        : "";
      throw new Error(`request failed (HTTP ${response.status})${detail}`);
    }

    if (!Array.isArray(data.elements)) {
      throw new Error("returned an unexpected response format");
    }

    return data.elements;
  } catch (error) {
    if (timedOut) {
      throw new Error("place search timed out");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", forwardAbort);
  }
}

async function requestOverpass(query, city, signal) {
  const endpointErrors = [];
  const region = getOverpassRegion(city);
  const regionalEndpoint = OVERPASS_ENDPOINTS_BY_REGION[region];
  const endpoints = [
    ...(regionalEndpoint ? [regionalEndpoint] : []),
    ...OVERPASS_FALLBACK_ENDPOINTS,
  ];
  for (const endpoint of endpoints) {
    try {
      return await requestOverpassAt(endpoint, query, signal);
    } catch (error) {
      if (signal?.aborted || error.name === "AbortError") {
        throw error;
      }
      endpointErrors.push(`${endpoint.name} ${error.message}`);
    }
  }

  throw new Error(`All configured Overpass instances failed: ${endpointErrors.join("; ")}.`);
}

function queueOverpassRequest(query, city, signal) {
  const request = requestQueue.then(
    () => requestOverpass(query, city, signal),
    () => requestOverpass(query, city, signal),
  );
  requestQueue = request.then(() => undefined, () => undefined);
  return request;
}

async function fetchPlaces(cache, cacheKey, ttl, query, city, signal, options) {
  const cachedPlaces = readCache(cache, cacheKey, ttl);
  if (cachedPlaces) {
    return cachedPlaces;
  }

  const elements = await queueOverpassRequest(query, city, signal);
  const places = normalizeElements(elements, city, options);
  writeCache(cache, cacheKey, places, ttl);
  return places;
}

export async function discoverNotablePlaces(city, { signal } = {}) {
  const cityKey = getCityKey(city);
  const radiusKm = getOverpassSearchRadiusKm(city);
  const cacheKey = `${cityKey}|${radiusKm}`;
  const cachedPlaces = readCache(discoveryCache, cacheKey, DISCOVERY_CACHE_TTL);
  if (cachedPlaces) {
    return cachedPlaces;
  }

  let boundaryWarning = "";
  let elements = [];
  let scope = "city_vicinity";
  const boundaryAreaId = Number.isSafeInteger(city.osmBoundaryAreaId)
    ? city.osmBoundaryAreaId
    : null;
  const hasMatchedBoundary = boundaryAreaId !== null
    && city.osmBoundaryName
    && city.osmBoundaryName.trim().toLocaleLowerCase() === city.name.trim().toLocaleLowerCase();
  if (hasMatchedBoundary) {
    try {
      elements = await queueOverpassRequest(
        buildBoundaryDiscoveryQuery(boundaryAreaId),
        city,
        signal,
      );
      scope = "city_boundary";
      if (elements.length === 0) {
        scope = "city_vicinity";
      }
    } catch (error) {
      if (signal?.aborted || error.name === "AbortError") {
        throw error;
      }
      boundaryWarning = error.message;
    }
  }

  if (!hasMatchedBoundary || boundaryWarning || elements.length === 0) {
    elements = await queueOverpassRequest(
      buildDiscoveryQuery(city, radiusKm),
      city,
      signal,
    );
    scope = "city_vicinity";
  }

  const places = normalizeElements(elements, city, {
    includeOther: false,
    radiusKm,
    scope,
  });
  places.searchArea = {
    scope,
    radiusKm: scope === "city_vicinity" ? radiusKm : null,
    boundaryName: scope === "city_boundary" ? city.osmBoundaryName : "",
    boundaryWarning,
  };
  writeCache(discoveryCache, cacheKey, places, DISCOVERY_CACHE_TTL);
  return places;
}

export async function searchCustomPlaces(query, city, { signal } = {}) {
  const normalizedQuery = query.trim().replace(/\s+/g, " ").toLowerCase();
  if (normalizedQuery.length < 3) {
    return [];
  }

  const cacheKey = `${getCityKey(city)}|${normalizedQuery}`;
  return fetchPlaces(
    customSearchCache,
    cacheKey,
    CUSTOM_SEARCH_CACHE_TTL,
    buildCustomSearchQuery(city, normalizedQuery),
    city,
    signal,
    { includeOther: true },
  );
}

export function areSamePlace(first, second) {
  if (!first || !second) {
    return false;
  }

  const sameOsmId = first.osmType
    && first.osmId
    && first.osmType === second.osmType
    && first.osmId === second.osmId;
  const sameWikidataId = first.wikidataId
    && second.wikidataId
    && first.wikidataId === second.wikidataId;
  const sameCoordinates = Number.isFinite(first.latitude)
    && Number.isFinite(first.longitude)
    && Number.isFinite(second.latitude)
    && Number.isFinite(second.longitude)
    && first.latitude.toFixed(5) === second.latitude.toFixed(5)
    && first.longitude.toFixed(5) === second.longitude.toFixed(5);

  return Boolean(sameOsmId || sameWikidataId || sameCoordinates);
}

export function getPlaceKey(place) {
  if (place.osmType && Number.isInteger(place.osmId)) {
    return `${place.osmType}/${place.osmId}`;
  }
  if (place.wikidataId) {
    return `wikidata/${place.wikidataId}`;
  }
  return `${place.latitude.toFixed(5)},${place.longitude.toFixed(5)}`;
}
