const CITY_SEARCH_URL = "https://geocoding-api.open-meteo.com/v1/search";
const OSM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const SEARCH_CACHE_TTL = 15 * 60 * 1000;
const ADMIN_CACHE_TTL = 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 50;

const citySearchCache = new Map();
const administrativeCache = new Map();
const pendingAdministrativeLookups = new Map();
let reverseRequestQueue = Promise.resolve();
let lastReverseRequestAt = 0;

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

async function readJsonResponse(response, serviceName) {
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`${serviceName} returned an unreadable response.`);
  }

  if (!response.ok || data?.error) {
    const reason = typeof data?.reason === "string" ? `: ${data.reason}` : "";
    throw new Error(`${serviceName} request failed (HTTP ${response.status})${reason}`);
  }

  return data;
}

function normalizeCity(result) {
  if (
    !result
    || typeof result.name !== "string"
    || !result.name.trim()
    || !Number.isFinite(result.latitude)
    || !Number.isFinite(result.longitude)
  ) {
    return null;
  }

  return {
    id: result.id ?? null,
    name: result.name.trim(),
    country: typeof result.country === "string" ? result.country : "",
    countryCode: typeof result.country_code === "string" ? result.country_code : "",
    admin1: typeof result.admin1 === "string" ? result.admin1 : "",
    admin2: typeof result.admin2 === "string" ? result.admin2 : "",
    latitude: result.latitude,
    longitude: result.longitude,
    population: Number.isFinite(result.population) ? result.population : null,
  };
}

export async function searchCities(query, signal) {
  const trimmedQuery = query.trim();
  if (trimmedQuery.length < 2) {
    return [];
  }

  const cacheKey = trimmedQuery.toLocaleLowerCase();
  const cachedResults = readCache(citySearchCache, cacheKey, SEARCH_CACHE_TTL);
  if (cachedResults) {
    return cachedResults;
  }

  const url = new URL(CITY_SEARCH_URL);
  url.searchParams.set("name", trimmedQuery);
  url.searchParams.set("count", "8");
  url.searchParams.set("language", "en");
  url.searchParams.set("format", "json");

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15000);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener("abort", forwardAbort, { once: true });

  try {
    const response = await fetch(url, { signal: controller.signal });
    const data = await readJsonResponse(response, "Open-Meteo geocoding");
    const results = Array.isArray(data.results)
      ? data.results.map(normalizeCity).filter(Boolean)
      : [];
    writeCache(citySearchCache, cacheKey, results, SEARCH_CACHE_TTL);
    return results;
  } catch (error) {
    if (timedOut) {
      throw new Error("Open-Meteo geocoding timed out. Please try again.");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", forwardAbort);
  }
}

export function areSameCity(first, second) {
  if (!first || !second) {
    return false;
  }
  if (first.id !== null && second.id !== null) {
    return first.id === second.id;
  }

  const sameCoordinates = first.latitude.toFixed(5) === second.latitude.toFixed(5)
    && first.longitude.toFixed(5) === second.longitude.toFixed(5);
  const normalize = (value) => value.trim().toLowerCase();
  return sameCoordinates
    && normalize(first.name) === normalize(second.name)
    && normalize(first.countryCode || first.country) === normalize(second.countryCode || second.country);
}

export function getAdministrativeFields(city, address = {}) {
  const firstValue = (...values) => values.find(
    (value) => typeof value === "string" && value.trim(),
  )?.trim() || "";

  return {
    state: firstValue(address.state, city.admin1),
    district: firstValue(address.state_district, address.district, city.admin2),
    subdistrict: firstValue(
      address.subdistrict,
      address.sub_district,
      address.taluk,
      address.taluka,
      address.tehsil,
      address.mandal,
      address.block,
    ),
  };
}

function cityCoordinatesKey(city) {
  return `${city.latitude.toFixed(5)},${city.longitude.toFixed(5)}`;
}

async function requestAdministrativeAddress(city) {
  const elapsed = Date.now() - lastReverseRequestAt;
  const remainingDelay = Math.max(0, 1000 - elapsed);
  if (remainingDelay) {
    await new Promise((resolve) => setTimeout(resolve, remainingDelay));
  }

  const url = new URL(OSM_REVERSE_URL);
  url.searchParams.set("lat", String(city.latitude));
  url.searchParams.set("lon", String(city.longitude));
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("zoom", "12");

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15000);

  try {
    lastReverseRequestAt = Date.now();
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      referrerPolicy: "origin",
    });
    const data = await readJsonResponse(response, "OpenStreetMap Nominatim");
    return data.address && typeof data.address === "object" ? data.address : {};
  } catch (error) {
    if (timedOut) {
      throw new Error("OpenStreetMap administrative lookup timed out.");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function reverseGeocodeAdministrativeDetails(city, { force = false } = {}) {
  const cacheKey = cityCoordinatesKey(city);
  if (!force) {
    const cachedAddress = readCache(administrativeCache, cacheKey, ADMIN_CACHE_TTL);
    if (cachedAddress) {
      return cachedAddress;
    }
  }

  const pendingRequest = pendingAdministrativeLookups.get(cacheKey);
  if (pendingRequest) {
    return pendingRequest;
  }

  const request = reverseRequestQueue.then(
    () => requestAdministrativeAddress(city),
    () => requestAdministrativeAddress(city),
  );
  reverseRequestQueue = request.then(() => undefined, () => undefined);
  pendingAdministrativeLookups.set(cacheKey, request);

  try {
    const address = await request;
    writeCache(administrativeCache, cacheKey, address, ADMIN_CACHE_TTL);
    return address;
  } finally {
    if (pendingAdministrativeLookups.get(cacheKey) === request) {
      pendingAdministrativeLookups.delete(cacheKey);
    }
  }
}
