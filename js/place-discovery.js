import {
  getOverpassSearchRadiusKm,
  getWikidataSearchRadiusKm,
  WIKIPEDIA_SEARCH_RADIUS_KM,
} from "./config.js";
import { discoverNotablePlaces } from "./places.js";
import { throwIfAborted } from "./place-api.js";
import { discoverWikidataPlaces } from "./wikidata.js";
import { discoverWikipediaPlaces } from "./wikipedia.js";

const EARTH_RADIUS_KM = 6371;
const NAME_PROXIMITY_KM = 0.2;

function normalizeName(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

function distanceBetween(first, second) {
  const radians = (value) => (value * Math.PI) / 180;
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

function isSamePlace(first, second) {
  if (first.wikidataId && first.wikidataId === second.wikidataId) {
    return true;
  }
  if (
    first.osmType
    && first.osmId !== undefined
    && first.osmType === second.osmType
    && first.osmId === second.osmId
  ) {
    return true;
  }
  return normalizeName(first.name) === normalizeName(second.name)
    && distanceBetween(first, second) <= NAME_PROXIMITY_KM;
}

function mergeEvidence(first = {}, second = {}) {
  return Object.fromEntries([...new Set([...Object.keys(first), ...Object.keys(second)])]
    .map((key) => [key, Boolean(first[key] || second[key])]));
}

function mergePlace(target, incoming) {
  const sourceIds = { ...(target.sourceIds || {}), ...(incoming.sourceIds || {}) };
  const classificationEvidence = [...new Set([
    ...(target.classificationEvidence || []),
    ...(incoming.classificationEvidence || []),
  ])];
  const sources = [...new Set([
    ...(target.sources || [target.source].filter(Boolean)),
    ...(incoming.sources || [incoming.source].filter(Boolean)),
  ])];
  const hasSpecificTargetCategory = target.category !== "Additional nearby places";
  const hasSpecificIncomingCategory = incoming.category !== "Additional nearby places";
  const category = hasSpecificTargetCategory
    ? target.category
    : hasSpecificIncomingCategory
      ? incoming.category
      : target.category || incoming.category;
  const osmTags = Object.keys(target.osmTags || {}).length
    ? target.osmTags
    : incoming.osmTags || {};
  const scope = target.scope === "city_boundary" || incoming.scope === "city_boundary"
    ? "city_boundary"
    : target.scope || incoming.scope || "city_vicinity";

  return {
    ...target,
    ...incoming,
    source: sources.join(", "),
    sources,
    sourceIds,
    sourceId: target.sourceId || incoming.sourceId,
    wikidataId: target.wikidataId || incoming.wikidataId || "",
    wikidataUrl: target.wikidataUrl || incoming.wikidataUrl || "",
    wikipediaUrl: incoming.wikipediaUrl || target.wikipediaUrl || "",
    osmUrl: target.osmUrl || incoming.osmUrl || "",
    osmType: target.osmType || incoming.osmType || "",
    osmId: target.osmId ?? incoming.osmId ?? null,
    osmTags,
    description: incoming.description?.length > (target.description || "").length
      ? incoming.description
      : target.description || incoming.description || "",
    category,
    classificationEvidence,
    evidence: mergeEvidence(target.evidence, incoming.evidence),
    scope,
    distanceKm: Math.min(
      Number.isFinite(target.distanceKm) ? target.distanceKm : Infinity,
      Number.isFinite(incoming.distanceKm) ? incoming.distanceKm : Infinity,
    ),
  };
}

function mergePlaces(city, sourcePlaces) {
  const merged = [];
  sourcePlaces.forEach((place) => {
    if (
      typeof place.name !== "string"
      || !place.name.trim()
      || !Number.isFinite(place.latitude)
      || !Number.isFinite(place.longitude)
      || place.latitude < -90
      || place.latitude > 90
      || place.longitude < -180
      || place.longitude > 180
    ) {
      return;
    }
    const candidate = {
      ...place,
      distanceKm: distanceBetween(city, place),
      address: place.address || "",
      description: place.description || "",
      classificationEvidence: place.classificationEvidence || [],
      evidence: place.evidence || {},
      sourceIds: place.sourceIds || {},
      sources: place.sources || [place.source].filter(Boolean),
    };
    const matchIndex = merged.findIndex((existing) => isSamePlace(existing, candidate));
    if (matchIndex === -1) {
      merged.push(candidate);
    } else {
      merged[matchIndex] = mergePlace(merged[matchIndex], candidate);
    }
  });
  return merged;
}

function scorePlace(place) {
  const evidence = place.evidence || {};
  let score = 0;
  if (evidence.wikidataHeritage) {
    score += 50;
  }
  if (evidence.wikidataClassification) {
    score += 30;
  }
  if (evidence.wikipediaArticle) {
    score += 10;
  }
  if (evidence.wikipediaCategory) {
    score += 10;
  }
  if (evidence.osmClassification) {
    score += 10;
  }
  if ((place.sources || []).length > 1) {
    score += 5;
  }
  if (evidence.cityBoundary) {
    score += 5;
  }
  return Math.min(score, 100);
}

function applyRelevance(place) {
  const osmTags = place.osmTags || {};
  const osmEvidence = Boolean(
    osmTags.tourism
    || osmTags.historic
    || osmTags.leisure
    || osmTags.man_made
    || osmTags.natural
    || osmTags.waterway
    || osmTags.water
    || osmTags.amenity,
  );
  const evidence = {
    ...(place.evidence || {}),
    osmClassification: Boolean(place.evidence?.osmClassification || osmEvidence),
    cityBoundary: place.scope === "city_boundary",
  };
  const scoredPlace = { ...place, evidence };
  const relevanceScore = scorePlace(scoredPlace);
  const isMajorAttraction = evidence.wikidataHeritage
    || (
      evidence.wikidataTouristAttraction
      && evidence.wikipediaArticle
      && evidence.osmClassification
    );
  const relevanceLabel = isMajorAttraction
    ? "Major attraction"
    : relevanceScore >= 40
      ? "Notable place"
      : "Other nearby place";
  const confidence = evidence.wikidataHeritage
    || (evidence.wikidataClassification && evidence.wikipediaArticle && evidence.osmClassification)
    ? "High"
    : evidence.wikidataClassification
      || evidence.wikipediaCategory
      || evidence.osmClassification
        ? "Medium"
        : "Low";

  return {
    ...scoredPlace,
    relevanceScore,
    relevanceLabel,
    confidence,
    confidenceLabel: `${confidence} confidence`,
  };
}

function getSourceResult(result, sourceName) {
  if (result.status === "fulfilled") {
    return {
      places: result.value,
      status: "available",
      count: result.value.length,
      error: "",
    };
  }
  if (result.reason?.name === "AbortError") {
    throw result.reason;
  }
  return {
    places: [],
    status: "unavailable",
    count: 0,
    error: `${sourceName}: ${result.reason?.message || "request failed"}`,
  };
}

export async function discoverCityPlaces(city, { signal } = {}) {
  if (
    !city
    || !Number.isFinite(city.latitude)
    || !Number.isFinite(city.longitude)
    || city.latitude < -90
    || city.latitude > 90
    || city.longitude < -180
    || city.longitude > 180
  ) {
    throw new TypeError("Place discovery needs the selected city's valid geocoding coordinates.");
  }

  const [wikidataResult, wikipediaResult, osmResult] = await Promise.allSettled([
    discoverWikidataPlaces(city, { signal }),
    discoverWikipediaPlaces(city, { signal }),
    discoverNotablePlaces(city, { signal }),
  ]);
  throwIfAborted(signal);

  const wikidata = getSourceResult(wikidataResult, "Wikidata");
  let wikipedia = getSourceResult(wikipediaResult, "Wikipedia");
  const openstreetmap = getSourceResult(osmResult, "OpenStreetMap");

  if (wikidata.status === "available" && wikipedia.status === "available") {
    const enrichedWiki = await discoverWikipediaPlaces(city, {
      wikidataIds: wikidata.places.map((place) => place.wikidataId),
      signal,
    });
    const byId = new Map(wikipedia.places.map((place) => [place.sourceId, place]));
    enrichedWiki.forEach((place) => byId.set(place.sourceId, place));
    wikipedia = { ...wikipedia, places: [...byId.values()], count: byId.size };
  }

  const sourceStatuses = {
    Wikidata: { status: wikidata.status, count: wikidata.count, error: wikidata.error },
    Wikipedia: { status: wikipedia.status, count: wikipedia.count, error: wikipedia.error },
    OpenStreetMap: {
      status: openstreetmap.status,
      count: openstreetmap.count,
      error: openstreetmap.error,
      warning: openstreetmap.places.searchArea?.boundaryWarning || "",
    },
  };
  const availableSources = Object.values(sourceStatuses)
    .filter((source) => source.status === "available").length;
  if (availableSources === 0) {
    const errors = Object.values(sourceStatuses).map((source) => source.error).filter(Boolean);
    throw new Error(errors.join(" "));
  }

  const places = mergePlaces(city, [
    ...wikidata.places,
    ...wikipedia.places,
    ...openstreetmap.places,
  ])
    .map(applyRelevance)
    .sort((first, second) => (
      second.relevanceScore - first.relevanceScore
      || first.distanceKm - second.distanceKm
      || first.name.localeCompare(second.name)
    ));

  return {
    places,
    sourceStatuses,
    searchArea: {
      ...(openstreetmap.places.searchArea || {
        scope: "city_vicinity",
        radiusKm: getOverpassSearchRadiusKm(city),
        boundaryName: "",
        boundaryWarning: "",
      }),
      sourceRadii: {
        wikidata: getWikidataSearchRadiusKm(city),
        openstreetmap: openstreetmap.places.searchArea?.scope === "city_boundary"
          ? null
          : openstreetmap.places.searchArea?.radiusKm ?? getOverpassSearchRadiusKm(city),
        wikipedia: WIKIPEDIA_SEARCH_RADIUS_KM,
      },
    },
  };
}

export function mergeDiscoveredPlaces(city, sourcePlaces) {
  return mergePlaces(city, sourcePlaces).map(applyRelevance);
}
