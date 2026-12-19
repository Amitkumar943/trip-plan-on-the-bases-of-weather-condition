import {
  getOverpassRegion,
  OVERPASS_ENDPOINTS_BY_REGION,
  OVERPASS_FALLBACK_ENDPOINTS,
  PLACE_SEARCH_RADIUS_KM,
} from "./config.js";

const SEARCH_RADIUS_METERS = PLACE_SEARCH_RADIUS_KM * 1000;
const SEARCH_RADIUS_KM = PLACE_SEARCH_RADIUS_KM;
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

function getSearchBoundingBoxes(city) {
  const angularRadius = SEARCH_RADIUS_KM / EARTH_RADIUS_KM;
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

function buildDiscoveryQuery(city) {
  const tagFilters = [
    '["tourism"~"^(attraction|viewpoint|museum|artwork|zoo|aquarium|theme_park|gallery|picnic_site|camp_site|caravan_site)$"]',
    '["historic"~"^(monument|castle|fort|fortress|fortification|monastery|battlefield|tomb|memorial|archaeological_site|ruins|city_gate|manor|wayside_shrine|wayside_cross|heritage|church)$"]',
    '["leisure"~"^(park|garden|nature_reserve|water_park)$"]',
    '["amenity"~"^(place_of_worship|museum|arts_centre|theatre)$"]',
    '["man_made"~"^(monument|obelisk|lighthouse)$"]',
    '["natural"~"^(water|waterfall|peak|cave_entrance|spring|hot_spring|beach|volcano|cliff|geyser|glacier)$"]',
    '["waterway"="waterfall"]',
    '["water"~"^(lake|reservoir|lagoon|pond|oxbow)$"]',
    '["building"~"^(church|cathedral|mosque|temple|synagogue|chapel|shrine|monastery|convent|gurdwara)$"]',
  ];
  const selectors = getSearchBoundingBoxes(city).flatMap((bbox) => tagFilters.map(
    (tagFilter) => `  nwr(${bbox})["name"]${tagFilter};`,
  ));
  return `[out:json][timeout:30][maxsize:134217728];
(
${selectors.join("\n")}
);
out center;`;
}

function buildCustomSearchQuery(city, query) {
  const namePattern = `.*${escapeRegex(query)}.*`;
  const selectors = getSearchBoundingBoxes(city).map((bbox) => (
    `nwr(${bbox})["name"~${JSON.stringify(namePattern)},i];`
  ));
  return `[out:json][timeout:25][maxsize:134217728];
(
${selectors.join("\n")}
);
out center;`;
}

function readCoordinates(element) {
  const latitude = Number.isFinite(element.lat) ? element.lat : element.center?.lat;
  const longitude = Number.isFinite(element.lon) ? element.lon : element.center?.lon;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }
  return { latitude, longitude };
}

function getCategory(tags) {
  if (
    tags.amenity === "place_of_worship"
    || ["church", "cathedral", "mosque", "temple", "synagogue", "chapel", "shrine", "monastery", "convent", "gurdwara"].includes(tags.building)
    || ["church", "wayside_shrine"].includes(tags.historic)
  ) {
    return "Temples and religious places";
  }
  if (
    ["museum", "gallery"].includes(tags.tourism)
    || tags.amenity === "museum"
  ) {
    return "Museums";
  }
  if (["park", "garden", "nature_reserve"].includes(tags.leisure)) {
    return "Parks and gardens";
  }
  if (
    ["water", "waterfall", "peak", "cave_entrance", "spring", "hot_spring", "beach", "volcano", "cliff", "geyser", "glacier"].includes(tags.natural)
    || tags.waterway === "waterfall"
    || ["lake", "reservoir", "lagoon", "pond", "oxbow"].includes(tags.water)
  ) {
    return "Natural attractions";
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
      "church",
    ].includes(tags.historic)
  ) {
    return "Historical monuments and forts";
  }
  if (
    tags.man_made === "monument"
    || tags.man_made === "obelisk"
    || tags.man_made === "lighthouse"
    || tags.tourism === "artwork"
  ) {
    return "Popular public landmarks";
  }
  if (
    ["arts_centre", "theatre"].includes(tags.amenity)
    || ["stadium", "water_park"].includes(tags.leisure)
    || tags.tourism === "picnic_site"
  ) {
    return "Other notable attractions";
  }
  if (tags.tourism) {
    return "Tourist attractions";
  }
  if (tags.historic) {
    return "Historical monuments and forts";
  }
  return "Other named place";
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
  return {
    osmType: element.type,
    osmId: element.id,
    name,
    category: getCategory(tags),
    address: buildAddress(tags),
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    distanceKm: calculateDistanceKm(city, coordinates),
    osmUrl,
  };
}

function normalizeElements(elements, city, { includeOther = false } = {}) {
  const places = [];
  const seenIds = new Set();
  const seenCoordinates = new Set();

  elements.forEach((element) => {
    const place = normalizeElement(element, city);
    if (
      !place
      || place.distanceKm > SEARCH_RADIUS_KM
      || (!includeOther && place.category === "Other named place")
    ) {
      return;
    }

    const idKey = `${place.osmType}/${place.osmId}`;
    const coordinateKey = `${place.latitude.toFixed(5)},${place.longitude.toFixed(5)}`;
    if (seenIds.has(idKey) || seenCoordinates.has(coordinateKey)) {
      return;
    }

    seenIds.add(idKey);
    seenCoordinates.add(coordinateKey);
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
  }, 35000);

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
  return fetchPlaces(
    discoveryCache,
    cityKey,
    DISCOVERY_CACHE_TTL,
    buildDiscoveryQuery(city),
    city,
    signal,
    { includeOther: false },
  );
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
  const sameCoordinates = Number.isFinite(first.latitude)
    && Number.isFinite(first.longitude)
    && Number.isFinite(second.latitude)
    && Number.isFinite(second.longitude)
    && first.latitude.toFixed(5) === second.latitude.toFixed(5)
    && first.longitude.toFixed(5) === second.longitude.toFixed(5);

  return Boolean(sameOsmId || sameCoordinates);
}

export function getPlaceKey(place) {
  if (place.osmType && Number.isInteger(place.osmId)) {
    return `${place.osmType}/${place.osmId}`;
  }
  return `${place.latitude.toFixed(5)},${place.longitude.toFixed(5)}`;
}
