import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { getFallbackPlaceSearchRadiusKm } from "../js/config.js";
import {
  discoverCityPlaces,
  mergeDiscoveredPlaces,
} from "../js/place-discovery.js";
import { buildWikidataQuery } from "../js/wikidata.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeResponse(data, { status = 200, contentType = "application/json" } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": contentType },
  });
}

function makeWikidataResponse({
  id = "Q1001",
  name = "Test City Museum",
  latitude = 12.9717,
  longitude = 77.5947,
  type = "Q33506",
  types = [type],
} = {}) {
  return {
    results: {
      bindings: types.map((typeId) => ({
        item: { value: `http://www.wikidata.org/entity/${id}` },
        itemLabel: { value: name },
        itemDescription: { value: "A museum used by the controlled test response." },
        coordinate: { value: `Point(${longitude} ${latitude})` },
        type: { value: `http://www.wikidata.org/entity/${typeId}` },
        typeLabel: { value: typeId === "Q33506" ? "museum" : "tourist attraction" },
        article: { value: `https://en.wikipedia.org/wiki/${encodeURIComponent(name.replace(/ /g, "_"))}` },
      })),
    },
  };
}

function makeWikipediaResponse({
  id = 1001,
  title = "Test City Museum",
  wikidataId = "Q1001",
  latitude = 12.9717,
  longitude = 77.5947,
  categories = [{ title: "Category:Art museums in Test City" }],
} = {}) {
  return {
    query: {
      pages: {
        [id]: {
          pageid: id,
          title,
          coordinates: [{ lat: latitude, lon: longitude }],
          pageprops: wikidataId ? { wikibase_item: wikidataId } : {},
          categories,
          extract: "A short source-provided description for the test museum.",
        },
        1002: {
          pageid: 1002,
          title: "Unrelated nearby club",
          coordinates: [{ lat: latitude + 0.001, lon: longitude + 0.001 }],
          pageprops: { wikibase_item: "Q999999" },
          categories: [{ title: "Category:Clubs in Test City" }],
          extract: "This result is not a visitor attraction.",
        },
      },
    },
  };
}

function makeCity(overrides = {}) {
  return {
    id: 123,
    name: "Test City",
    country: "Test Country",
    countryCode: "IN",
    admin1: "Test State",
    population: 800000,
    latitude: 12.9716,
    longitude: 77.5946,
    ...overrides,
  };
}

test("uses selected city coordinates and merges Wikidata, Wikipedia, and OSM evidence", async () => {
  const city = makeCity({ osmBoundaryAreaId: 999, osmBoundaryName: "Test City" });
  const requestedQueries = [];
  globalThis.fetch = async (url, options = {}) => {
    const urlValue = String(url);
    if (urlValue.startsWith("https://query.wikidata.org/sparql")) {
      requestedQueries.push(new URL(urlValue).searchParams.get("query"));
      return makeResponse(makeWikidataResponse());
    }
    if (urlValue.includes(".wikipedia.org/w/api.php")) {
      requestedQueries.push(new URL(urlValue).searchParams.toString());
      return makeResponse(makeWikipediaResponse());
    }
    if (options.method === "POST") {
      const query = new URLSearchParams(options.body).get("data");
      requestedQueries.push(query);
      assert.match(query, /area:999/);
      return makeResponse({
        elements: [{
          type: "node",
          id: 4001,
          lat: 12.9717,
          lon: 77.5947,
          tags: {
            name: "Test City Museum",
            tourism: "museum",
            wikidata: "Q1001",
            wikipedia: "en:Test_City_Museum",
          },
        }],
      });
    }
    throw new Error(`Unexpected request: ${urlValue}`);
  };

  const result = await discoverCityPlaces(city);

  const wikidataQuery = requestedQueries.find((query) => query.includes("Point("));
  assert.ok(wikidataQuery.includes(`Point(${city.longitude} ${city.latitude})`));
  assert.match(wikidataQuery, /SELECT DISTINCT/);
  assert.match(wikidataQuery, /ORDER BY DESC\(\?sourcePriority\)/);
  assert.match(wikidataQuery, /wd:Q2319498/);
  assert.doesNotMatch(wikidataQuery, /wd:Q174782/);
  assert.match(wikidataQuery, /LIMIT 80/);
  assert.equal(getFallbackPlaceSearchRadiusKm(city), 12);
  assert.match(wikidataQuery, /"12"/);
  assert.equal(result.searchArea.scope, "city_boundary");
  assert.equal(result.searchArea.boundaryName, "Test City");
  assert.equal(result.places.length, 1);
  assert.equal(result.places[0].name, "Test City Museum");
  assert.equal(result.places[0].wikidataId, "Q1001");
  assert.equal(result.places[0].scope, "city_boundary");
  assert.deepEqual(result.places[0].sources, ["Wikidata", "Wikipedia", "OpenStreetMap"]);
  assert.equal(result.places[0].relevanceLabel, "Notable place");
  assert.equal(result.places[0].confidence, "High");
  assert.match(result.places[0].description, /source-provided/);
  assert.equal(result.sourceStatuses.Wikidata.status, "available");
  assert.equal(result.sourceStatuses.Wikipedia.status, "available");
  assert.equal(result.sourceStatuses.OpenStreetMap.status, "available");
  assert.ok(requestedQueries.some((query) => query.includes("area:999")));
});

test("matches only verified Wikipedia categories and reports partial source failures", async () => {
  const city = makeCity({ name: "International City", countryCode: "GB", latitude: 51.5, longitude: -0.12 });
  globalThis.fetch = async (url, options = {}) => {
    const urlValue = String(url);
    if (urlValue.startsWith("https://query.wikidata.org/sparql")) {
      return makeResponse({ error: "service unavailable" }, { status: 503 });
    }
    if (urlValue.includes(".wikipedia.org/w/api.php")) {
      return makeResponse(makeWikipediaResponse({
        title: "Musee international",
        wikidataId: "",
        latitude: city.latitude + 0.002,
        longitude: city.longitude + 0.002,
        categories: [{ title: "Category:Museums in London" }],
      }));
    }
    if (options.method === "POST") {
      const query = new URLSearchParams(options.body).get("data");
      if (query.includes("is_in(")) {
        return makeResponse({ elements: [] });
      }
      assert.match(query, /nwr\(/);
      return makeResponse({ elements: [] });
    }
    throw new Error(`Unexpected request: ${urlValue}`);
  };

  const result = await discoverCityPlaces(city);

  assert.equal(result.sourceStatuses.Wikidata.status, "unavailable");
  assert.equal(result.sourceStatuses.Wikipedia.status, "available");
  assert.equal(result.sourceStatuses.OpenStreetMap.status, "available");
  assert.equal(result.places.length, 1);
  assert.equal(result.places[0].name, "Musee international");
  assert.equal(result.places[0].category, "Museums and galleries");
  assert.equal(result.places[0].relevanceLabel, "Other nearby place");
  assert.equal(result.searchArea.scope, "city_vicinity");
  assert.equal(result.searchArea.radiusKm, 12);
});

test("fetches Wikipedia categories for geosearch results that omit them", async () => {
  const city = makeCity({
    name: "Category enrichment test",
    latitude: 18.34567,
    longitude: 76.4321,
  });
  const wikipediaRequests = [];
  globalThis.fetch = async (url, options = {}) => {
    const urlValue = String(url);
    if (urlValue.startsWith("https://query.wikidata.org/sparql")) {
      return makeResponse({ error: "service unavailable" }, { status: 503 });
    }
    if (urlValue.includes(".wikipedia.org/w/api.php")) {
      const requestUrl = new URL(urlValue);
      wikipediaRequests.push(requestUrl.searchParams);
      if (requestUrl.searchParams.get("prop") === "categories") {
        return makeResponse({
          query: {
            pages: {
              6201: {
                pageid: 6201,
                categories: [{ title: "Category:Art museums in Category enrichment test" }],
              },
            },
          },
        });
      }
      return makeResponse({
        query: {
          pages: {
            6201: {
              pageid: 6201,
              title: "Category Enrichment Museum",
              coordinates: [{ lat: city.latitude, lon: city.longitude }],
              pageprops: {},
              extract: "A source-provided museum article.",
            },
          },
        },
      });
    }
    if (options.method === "POST") {
      return makeResponse({ elements: [] });
    }
    throw new Error(`Unexpected request: ${urlValue}`);
  };

  const result = await discoverCityPlaces(city);

  assert.equal(wikipediaRequests.length, 2);
  assert.equal(wikipediaRequests[1].get("pageids"), "6201");
  assert.equal(result.sourceStatuses.Wikipedia.status, "available");
  assert.equal(result.places.length, 1);
  assert.equal(result.places[0].category, "Museums and galleries");
});

test("does not display Wikidata entity IDs as place names", async () => {
  const city = makeCity({
    name: "Unnamed Entity Test",
    latitude: 18.12345,
    longitude: 76.54321,
    population: null,
  });
  globalThis.fetch = async (url, options = {}) => {
    const urlValue = String(url);
    if (urlValue.startsWith("https://query.wikidata.org/sparql")) {
      return makeResponse(makeWikidataResponse({
        id: "Q7654321",
        name: "Q7654321",
        latitude: city.latitude,
        longitude: city.longitude,
      }));
    }
    if (urlValue.includes(".wikipedia.org/w/api.php")) {
      return makeResponse({ query: { pages: {} } });
    }
    if (options.method === "POST") {
      return makeResponse({ elements: [] });
    }
    throw new Error(`Unexpected request: ${urlValue}`);
  };

  const result = await discoverCityPlaces(city);

  assert.equal(result.sourceStatuses.Wikidata.status, "available");
  assert.equal(result.sourceStatuses.Wikidata.count, 0);
  assert.equal(result.places.some((place) => /^Q\d+$/i.test(place.name)), false);
});

test("aggregates multiple Wikidata classifications into one named place", async () => {
  const city = makeCity({
    name: "Classification Test",
    latitude: 18.23456,
    longitude: 76.65432,
  });
  globalThis.fetch = async (url, options = {}) => {
    const urlValue = String(url);
    if (urlValue.startsWith("https://query.wikidata.org/sparql")) {
      return makeResponse(makeWikidataResponse({
        id: "Q7654322",
        name: "Historic Art Museum",
        latitude: city.latitude,
        longitude: city.longitude,
        types: ["Q33506", "Q839954", "Q9259"],
      }));
    }
    if (urlValue.includes(".wikipedia.org/w/api.php")) {
      return makeResponse({ query: { pages: {} } });
    }
    if (options.method === "POST") {
      return makeResponse({ elements: [] });
    }
    throw new Error(`Unexpected request: ${urlValue}`);
  };

  const result = await discoverCityPlaces(city);

  assert.equal(result.places.length, 1);
  assert.equal(result.places[0].name, "Historic Art Museum");
  assert.equal(result.places[0].category, "UNESCO World Heritage Sites");
  assert.equal(result.places[0].evidence.wikidataHeritage, true);
  assert.ok(result.places[0].classificationEvidence.length >= 2);
});

test("population-scaled fallback is capped per source", () => {
  assert.equal(getFallbackPlaceSearchRadiusKm(makeCity({ population: 10_000_000 })), 20);
  assert.equal(getFallbackPlaceSearchRadiusKm(makeCity({ population: 1_500_000 })), 15);
  assert.equal(getFallbackPlaceSearchRadiusKm(makeCity({ population: 300_000 })), 12);
  assert.equal(getFallbackPlaceSearchRadiusKm(makeCity({ population: 60_000 })), 10);
  assert.equal(getFallbackPlaceSearchRadiusKm(makeCity({ population: null })), 8);
  assert.match(
    buildWikidataQuery(makeCity({ population: 1_500_000 })),
    /wikibase:radius "15"/,
  );
});

test("duplicate matching requires shared identity or exact normalized name and proximity", () => {
  const city = makeCity();
  const places = mergeDiscoveredPlaces(city, [
    {
      source: "Wikidata",
      sourceId: "Q1",
      wikidataId: "Q1",
      name: "Musée de la Ville",
      latitude: 12.9716,
      longitude: 77.5946,
      category: "Museums and galleries",
      sources: ["Wikidata"],
      sourceIds: { wikidata: "Q1" },
      evidence: { wikidataClassification: true },
    },
    {
      source: "OpenStreetMap",
      sourceId: "node/1",
      osmType: "node",
      osmId: 1,
      wikidataId: "Q1",
      name: "Musee de la Ville",
      latitude: 12.9717,
      longitude: 77.5947,
      category: "Museums and galleries",
      sources: ["OpenStreetMap"],
      sourceIds: { osm: "node/1", wikidata: "Q1" },
      osmTags: { tourism: "museum" },
    },
    {
      source: "Wikipedia",
      sourceId: "enwiki/2",
      name: "Musee de la Ville Annex",
      latitude: 12.9717,
      longitude: 77.5947,
      category: "Museums and galleries",
      sources: ["Wikipedia"],
      sourceIds: { wikipedia: "enwiki/2" },
    },
    {
      source: "OpenStreetMap",
      sourceId: "node/3",
      osmType: "node",
      osmId: 3,
      name: "Musée de la Ville",
      latitude: 13.1,
      longitude: 77.7,
      category: "Museums and galleries",
      sources: ["OpenStreetMap"],
      sourceIds: { osm: "node/3" },
      osmTags: { tourism: "museum" },
    },
    {
      source: "OpenStreetMap",
      sourceId: "node/invalid",
      name: "Invalid coordinates",
      latitude: 91,
      longitude: 77,
    },
  ]);

  assert.equal(places.length, 3);
  assert.equal(places.find((place) => place.wikidataId === "Q1").sources.length, 2);
  assert.ok(places.some((place) => place.name === "Musee de la Ville Annex"));
  assert.ok(places.some((place) => place.osmId === 3));
});

test("major attraction labels require stronger evidence than a single source", () => {
  const [unverified] = mergeDiscoveredPlaces(makeCity(), [{
    source: "OpenStreetMap",
    sourceId: "node/5",
    name: "Named park",
    latitude: 12.9717,
    longitude: 77.5947,
    category: "Gardens and public parks",
    sources: ["OpenStreetMap"],
    sourceIds: { osm: "node/5" },
    osmType: "node",
    osmId: 5,
    osmTags: { leisure: "park" },
  }]);
  const [corroborated] = mergeDiscoveredPlaces(makeCity(), [{
    source: "Wikidata",
    sourceId: "Q570116",
    wikidataId: "Q570116",
    name: "Corroborated attraction",
    latitude: 12.9717,
    longitude: 77.5947,
    category: "Famous tourist attractions",
    wikipediaUrl: "https://en.wikipedia.org/wiki/Example",
    sources: ["Wikidata", "Wikipedia"],
    sourceIds: { wikidata: "Q570116", wikipedia: "https://en.wikipedia.org/wiki/Example" },
    osmTags: { tourism: "attraction" },
    evidence: {
      wikidataClassification: true,
      wikidataTouristAttraction: true,
      wikipediaArticle: true,
    },
  }]);

  assert.equal(unverified.relevanceLabel, "Other nearby place");
  assert.equal(corroborated.relevanceLabel, "Major attraction");
});

test("rejects invalid city coordinates before sending source requests", async () => {
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    return makeResponse({});
  };
  await assert.rejects(
    discoverCityPlaces(makeCity({ latitude: 92 })),
    /valid geocoding coordinates/,
  );
  assert.equal(requestCount, 0);
});
