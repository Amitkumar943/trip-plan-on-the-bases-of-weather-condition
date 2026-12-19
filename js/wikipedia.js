import { WIKIPEDIA_SEARCH_RADIUS_KM } from "./config.js";
import { createRateLimitedRequest, fetchSourceJson } from "./place-api.js";

const GEOSPATIAL_SEARCH_RADIUS_METERS = WIKIPEDIA_SEARCH_RADIUS_KM * 1000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_LIMIT = 40;
const requestAtSafeRate = createRateLimitedRequest(1500);
const resultCache = new Map();
const API_USER_AGENT = "Weatherbound place discovery (https://github.com/Amitkumar943/trip-plan-on-the-bases-of-weather-condition)";

function getCacheKey(city) {
  return `${getWikipediaLanguage()}|${city.latitude.toFixed(5)},${city.longitude.toFixed(5)}`;
}

function getWikipediaLanguage() {
  const language = globalThis.navigator?.language?.split("-")[0].toLowerCase() || "en";
  return /^[a-z]{2,3}$/.test(language) ? language : "en";
}

function readCache(key) {
  const entry = resultCache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    resultCache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache(key, value) {
  resultCache.delete(key);
  resultCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  while (resultCache.size > CACHE_LIMIT) {
    resultCache.delete(resultCache.keys().next().value);
  }
}

function classifyWikipediaCategories(categories) {
  const titles = Array.isArray(categories)
    ? categories.map((category) => category.title?.replace(/^Category:/i, "") || "")
    : [];
  const text = titles.join(" | ");
  if (/UNESCO World Heritage Sites/i.test(text)) {
    return { category: "UNESCO World Heritage Sites", evidence: "Wikipedia category: UNESCO World Heritage Site" };
  }
  if (/\b(museums?|art galleries|art museums)\b/i.test(text)) {
    return { category: "Museums and galleries", evidence: "Wikipedia category: museum or gallery" };
  }
  if (/\b(monuments?|historic sites?|forts?|castles?|archaeological sites?|heritage sites?)\b/i.test(text)) {
    return { category: "Historical monuments and forts", evidence: "Wikipedia category: historic site or monument" };
  }
  if (/\b(national parks?|nature reserves?|natural attractions)\b/i.test(text)) {
    return { category: "National parks and natural attractions", evidence: "Wikipedia category: protected natural area" };
  }
  if (/\b(waterfalls?|lakes?|beaches)\b/i.test(text)) {
    return { category: "Waterfalls, lakes and beaches", evidence: "Wikipedia category: natural water feature" };
  }
  if (/\b(gardens?|public parks?)\b/i.test(text)) {
    return { category: "Gardens and public parks", evidence: "Wikipedia category: garden or public park" };
  }
  if (/\b(churches?|cathedrals?|mosques?|temples?|synagogues?|religious buildings?)\b/i.test(text)) {
    return { category: "Religious and cultural landmarks", evidence: "Wikipedia category: religious or cultural landmark" };
  }
  if (/\b(landmarks?|tourist attractions?|visitor attractions?)\b/i.test(text)) {
    return { category: "Famous tourist attractions", evidence: "Wikipedia category: landmark or tourist attraction" };
  }
  return null;
}

function normalizePages(data, wikidataIds) {
  const pages = data.query?.pages;
  if (!pages || typeof pages !== "object") {
    return [];
  }
  const knownWikidataIds = new Set(wikidataIds);
  return Object.values(pages).flatMap((page) => {
    const coordinates = page.coordinates?.[0];
    const latitude = Number(coordinates?.lat);
    const longitude = Number(coordinates?.lon);
    const wikidataId = typeof page.pageprops?.wikibase_item === "string"
      ? page.pageprops.wikibase_item
      : "";
    const category = classifyWikipediaCategories(page.categories);
    if (
      !Number.isInteger(page.pageid)
      || typeof page.title !== "string"
      || !Number.isFinite(latitude)
      || !Number.isFinite(longitude)
      || latitude < -90
      || latitude > 90
      || longitude < -180
      || longitude > 180
      || (!category && !knownWikidataIds.has(wikidataId))
    ) {
      return [];
    }

    const language = getWikipediaLanguage();
    const sourceId = `${language}wiki/${page.pageid}`;
    return [{
      source: "Wikipedia",
      sourceId,
      sourceIds: { wikipedia: sourceId, ...(wikidataId ? { wikidata: wikidataId } : {}) },
      wikidataId,
      wikidataUrl: wikidataId ? `https://www.wikidata.org/wiki/${wikidataId}` : "",
      wikipediaUrl: `https://${language}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
      name: page.title.trim(),
      category: category?.category || "Additional nearby places",
      description: typeof page.extract === "string" ? page.extract.trim().slice(0, 700) : "",
      latitude,
      longitude,
      distanceKm: null,
      address: "",
      osmTags: {},
      scope: "city_vicinity",
      classificationEvidence: category ? [category.evidence] : [],
      evidence: {
        wikidataClassification: false,
        wikidataHeritage: category?.category === "UNESCO World Heritage Sites",
        wikipediaArticle: true,
        wikipediaCategory: Boolean(category),
        osmClassification: false,
        cityBoundary: false,
      },
    }];
  });
}

async function fetchPageCategories(pageIds, signal) {
  if (!pageIds.length) {
    return {};
  }

  const language = getWikipediaLanguage();
  const url = new URL(`https://${language}.wikipedia.org/w/api.php`);
  const parameters = {
    action: "query",
    prop: "categories",
    pageids: pageIds.join("|"),
    cllimit: "50",
    maxlag: "5",
    format: "json",
    origin: "*",
  };
  Object.entries(parameters).forEach(([key, value]) => url.searchParams.set(key, value));

  const data = await requestAtSafeRate(
    () => fetchSourceJson(url, {
      serviceName: "Wikipedia categories",
      signal,
      timeoutMs: 18000,
      headers: {
        Accept: "application/json",
        "Api-User-Agent": API_USER_AGENT,
      },
    }),
    signal,
  );
  const pages = data.query?.pages;
  if (!pages || typeof pages !== "object") {
    throw new Error("Wikipedia returned an unexpected categories response.");
  }
  return pages;
}

function mergePageCategories(geosearchData, categoryPages) {
  const pages = geosearchData.query?.pages;
  if (!pages || typeof pages !== "object") {
    return geosearchData;
  }
  Object.entries(pages).forEach(([pageId, page]) => {
    const categories = categoryPages[pageId]?.categories;
    if (Array.isArray(categories)) {
      page.categories = categories;
    }
  });
  return geosearchData;
}

export async function discoverWikipediaPlaces(city, {
  wikidataIds = [],
  signal,
} = {}) {
  const cacheKey = getCacheKey(city);
  const cached = readCache(cacheKey);
  if (cached) {
    return normalizePages(cached, wikidataIds);
  }

  const language = getWikipediaLanguage();
  const url = new URL(`https://${language}.wikipedia.org/w/api.php`);
  const parameters = {
    action: "query",
    generator: "geosearch",
    ggscoord: `${city.latitude}|${city.longitude}`,
    ggsradius: String(GEOSPATIAL_SEARCH_RADIUS_METERS),
    ggslimit: "50",
    ggsprop: "type|name|dim|country|region",
    prop: "coordinates|pageprops|extracts|categories",
    ppprop: "wikibase_item",
    cllimit: "10",
    exintro: "1",
    explaintext: "1",
    exchars: "700",
    maxlag: "5",
    format: "json",
    origin: "*",
  };
  Object.entries(parameters).forEach(([key, value]) => url.searchParams.set(key, value));

  const data = await requestAtSafeRate(
    () => fetchSourceJson(url, {
      serviceName: "Wikipedia",
      signal,
      timeoutMs: 18000,
      headers: {
        Accept: "application/json",
        "Api-User-Agent": API_USER_AGENT,
      },
    }),
    signal,
  );
  const pageIds = Object.values(data.query?.pages || {})
    .map((page) => page.pageid)
    .filter(Number.isInteger);
  const categoryPages = await fetchPageCategories(pageIds, signal);
  const enrichedData = mergePageCategories(data, categoryPages);
  writeCache(cacheKey, enrichedData);
  return normalizePages(enrichedData, wikidataIds);
}
