import { getWikidataSearchRadiusKm } from "./config.js";
import {
  createRateLimitedRequest,
  fetchSourceJson,
} from "./place-api.js";

const WIKIDATA_ENDPOINT = "https://query.wikidata.org/sparql";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_LIMIT = 40;
const requestAtSafeRate = createRateLimitedRequest(1500);
const resultCache = new Map();

const WIKIDATA_CATEGORIES = {
  Q570116: "Famous tourist attractions",
  Q4989906: "Historical monuments and forts",
  Q839954: "Historical monuments and forts",
  Q23413: "Forts and castles",
  Q57821: "Forts and castles",
  Q33506: "Museums and galleries",
  Q207694: "Museums and galleries",
  Q17431399: "Museums and galleries",
  Q3329412: "Museums and galleries",
  Q46169: "National parks and natural attractions",
  Q22698: "Gardens and public parks",
  Q34038: "Waterfalls, lakes and beaches",
  Q23397: "Waterfalls, lakes and beaches",
  Q40080: "Waterfalls, lakes and beaches",
  Q1107656: "Gardens and public parks",
  Q1370598: "Religious and cultural landmarks",
  Q9259: "UNESCO World Heritage Sites",
  Q2319498: "Famous buildings and architecture",
  Q1440476: "Famous buildings and architecture",
  Q1440300: "Famous buildings and architecture",
  Q162875: "Historical monuments and forts",
  Q381885: "Historical monuments and forts",
  Q11303: "Famous buildings and architecture",
  Q7362268: "Historical monuments and forts",
  Q483110: "Other notable landmarks",
  Q153562: "Famous buildings and architecture",
  Q38048707: "Historical monuments and forts",
};
const WIKIDATA_SEARCH_CLASS_IDS = [
  "Q570116",
  "Q4989906",
  "Q839954",
  "Q23413",
  "Q57821",
  "Q33506",
  "Q207694",
  "Q17431399",
  "Q3329412",
  "Q46169",
  "Q1370598",
  "Q2319498",
  "Q1440476",
  "Q1440300",
  "Q7362268",
  "Q483110",
  "Q153562",
  "Q38048707",
];
const CATEGORY_PRIORITY = {
  "UNESCO World Heritage Sites": 100,
  "Forts and castles": 90,
  "Historical monuments and forts": 80,
  "Museums and galleries": 70,
  "Religious and cultural landmarks": 70,
  "Famous buildings and architecture": 65,
  "Famous tourist attractions": 60,
  "National parks and natural attractions": 50,
  "Waterfalls, lakes and beaches": 50,
  "Gardens and public parks": 40,
};

function getCacheKey(city) {
  return `${city.latitude.toFixed(5)},${city.longitude.toFixed(5)}|${getWikidataSearchRadiusKm(city)}`;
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

function getLabelLanguages() {
  const requested = [
    ...(globalThis.navigator?.languages || []),
    globalThis.navigator?.language || "",
    "en",
    "mul",
  ];
  return [...new Set(requested
    .map((language) => language.split("-")[0].toLowerCase())
    .filter((language) => /^[a-z]{2,3}$/.test(language)))].join(", ");
}

export function buildWikidataQuery(city) {
  const radiusKm = getWikidataSearchRadiusKm(city);
  const classes = WIKIDATA_SEARCH_CLASS_IDS
    .map((id) => `wd:${id}`)
    .join(" ");
  const highConfidenceClasses = [
    "Q9259",
    "Q839954",
    "Q4989906",
    "Q2319498",
    "Q38048707",
    "Q7362268",
  ].map((id) => `wd:${id}`).join(", ");
  return `
SELECT DISTINCT ?item ?itemLabel ?itemDescription ?coordinate ?type ?typeLabel ?article WHERE {
  SERVICE wikibase:around {
    ?item wdt:P625 ?coordinate.
    bd:serviceParam wikibase:center "Point(${city.longitude} ${city.latitude})"^^geo:wktLiteral.
    bd:serviceParam wikibase:radius "${radiusKm}".
  }
  {
    ?item wdt:P31 ?type.
    VALUES ?type { ${classes} }
  } UNION {
    ?item wdt:P1435 wd:Q9259.
    BIND(wd:Q9259 AS ?type)
  }
  OPTIONAL {
    ?article schema:about ?item;
      schema:isPartOf <https://en.wikipedia.org/>.
  }
  BIND(IF(?type = wd:Q570116, 3, IF(?type IN (${highConfidenceClasses}), 2, 1)) AS ?sourcePriority)
  SERVICE wikibase:label {
    bd:serviceParam wikibase:language "${getLabelLanguages()}".
  }
}
ORDER BY DESC(?sourcePriority) DESC(BOUND(?article))
LIMIT 80`;
}

function parsePoint(value) {
  const match = typeof value === "string"
    ? value.match(/^Point\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/)
    : null;
  if (!match) {
    return null;
  }
  const longitude = Number(match[1]);
  const latitude = Number(match[2]);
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

function valueOf(binding, key) {
  return typeof binding?.[key]?.value === "string" ? binding[key].value : "";
}

function entityId(uri) {
  const match = uri.match(/\/(Q\d+)$/);
  return match ? match[1] : "";
}

function parseResults(data) {
  const placesById = new Map();
  const bindings = data.results?.bindings;
  if (!Array.isArray(bindings)) {
    throw new Error("Wikidata returned an unexpected SPARQL result format.");
  }

  bindings.forEach((binding) => {
    const wikidataId = entityId(valueOf(binding, "item"));
    const coordinates = parsePoint(valueOf(binding, "coordinate"));
    const name = valueOf(binding, "itemLabel").trim();
    const typeValues = valueOf(binding, "types")
      ? valueOf(binding, "types").split("|")
      : [valueOf(binding, "type")];
    const typeIds = typeValues
      .map((value) => entityId(value.trim()))
      .filter((id) => WIKIDATA_CATEGORIES[id]);
    const typeLabels = valueOf(binding, "typeLabels")
      ? valueOf(binding, "typeLabels").split("|").map((label) => label.trim()).filter(Boolean)
      : [valueOf(binding, "typeLabel").trim()].filter(Boolean);
    const typeId = typeIds.sort((first, second) => (
      (CATEGORY_PRIORITY[WIKIDATA_CATEGORIES[second]] || 0)
      - (CATEGORY_PRIORITY[WIKIDATA_CATEGORIES[first]] || 0)
    ))[0];
    const articleUrl = valueOf(binding, "article");
    if (
      !wikidataId
      || !name
      || /^Q\d+$/i.test(name)
      || !coordinates
      || !typeId
    ) {
      return;
    }

    const isHeritage = typeIds.includes("Q9259");
    const isTouristAttraction = typeIds.includes("Q570116");
    const place = placesById.get(wikidataId) || {
      source: "Wikidata",
      sourceId: wikidataId,
      sourceIds: {
        wikidata: wikidataId,
        ...(articleUrl ? { wikipedia: articleUrl } : {}),
      },
      sources: articleUrl ? ["Wikidata", "Wikipedia"] : ["Wikidata"],
      wikidataId,
      wikidataUrl: `https://www.wikidata.org/wiki/${wikidataId}`,
      name,
      category: WIKIDATA_CATEGORIES[typeId],
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      distanceKm: null,
      description: valueOf(binding, "itemDescription").trim(),
      wikipediaUrl: articleUrl,
      classificationEvidence: [],
      osmTags: {},
      scope: "city_vicinity",
      evidence: {
        wikidataClassification: true,
        wikidataTouristAttraction: isTouristAttraction,
        wikidataHeritage: isHeritage,
        wikipediaArticle: Boolean(articleUrl),
        wikipediaCategory: false,
        osmClassification: false,
        cityBoundary: false,
      },
    };
    place.evidence.wikidataTouristAttraction ||= isTouristAttraction;
    if (isHeritage) {
      place.evidence.wikidataHeritage = true;
    }
    if (articleUrl) {
      place.wikipediaUrl = articleUrl;
      place.sourceIds.wikipedia = articleUrl;
      place.sources = [...new Set([...(place.sources || []), "Wikipedia"])];
      place.evidence.wikipediaArticle = true;
    }
    typeIds.forEach((classificationId) => {
      const evidence = `Wikidata classification: ${WIKIDATA_CATEGORIES[classificationId]}`;
      if (!place.classificationEvidence.includes(evidence)) {
        place.classificationEvidence.push(evidence);
      }
    });
    const category = WIKIDATA_CATEGORIES[typeId];
    if ((CATEGORY_PRIORITY[category] || 0) > (CATEGORY_PRIORITY[place.category] || 0)) {
      place.category = category;
    }
    if (isHeritage) {
      place.evidence.wikidataHeritage = true;
      place.category = "UNESCO World Heritage Sites";
      if (!place.classificationEvidence.includes("Wikidata heritage designation: UNESCO World Heritage Site")) {
        place.classificationEvidence.push("Wikidata heritage designation: UNESCO World Heritage Site");
      }
    }
    placesById.set(wikidataId, place);
  });
  return [...placesById.values()];
}

export async function discoverWikidataPlaces(city, { signal } = {}) {
  const cacheKey = getCacheKey(city);
  const cached = readCache(cacheKey);
  if (cached) {
    return cached;
  }

  const url = new URL(WIKIDATA_ENDPOINT);
  url.searchParams.set("query", buildWikidataQuery(city));
  url.searchParams.set("format", "json");
  const data = await requestAtSafeRate(
    () => fetchSourceJson(url, {
      serviceName: "Wikidata Query Service",
      signal,
      timeoutMs: 18000,
      headers: { Accept: "application/sparql-results+json" },
    }),
    signal,
  );
  const places = parseResults(data);
  writeCache(cacheKey, places);
  return places;
}
