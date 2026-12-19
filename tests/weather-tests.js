import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fetchWeatherForLocations } from "../js/weather.js";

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

function getDateOffset(offset) {
  return new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
}

function makeWeatherResponse(dates, { timezone = "Asia/Kolkata", offset = 0 } = {}) {
  const times = dates.flatMap((date) => (
    Array.from({ length: 24 }, (_, hour) => `${date}T${String(hour).padStart(2, "0")}:00`)
  ));
  const daily = {
    time: dates,
    weather_code: dates.map(() => 3),
    temperature_2m_max: dates.map(() => 31 + offset),
    temperature_2m_min: dates.map(() => 22 + offset),
    apparent_temperature_max: dates.map(() => 34 + offset),
    apparent_temperature_min: dates.map(() => 23 + offset),
    precipitation_sum: dates.map(() => 2.4),
    precipitation_probability_max: dates.map(() => 60),
    wind_speed_10m_max: dates.map(() => 16),
    sunrise: dates.map((date) => `${date}T06:00`),
    sunset: dates.map((date) => `${date}T18:30`),
  };
  const hourly = {
    time: times,
    temperature_2m: times.map(() => 26 + offset),
    relative_humidity_2m: times.map(() => 70),
    apparent_temperature: times.map(() => 28 + offset),
    precipitation_probability: times.map(() => 40),
    precipitation: times.map(() => 0.1),
    wind_speed_10m: times.map(() => 8),
    weather_code: times.map(() => 3),
  };
  return { daily, hourly, timezone };
}

test("forecast results are returned per location and date with local timezone", async () => {
  const today = getDateOffset(0);
  const tomorrow = getDateOffset(1);
  const locations = [
    { id: "city:blr", name: "Bengaluru", latitude: 12.9716, longitude: 77.5946 },
    { id: "city:london", name: "London", latitude: 51.5072, longitude: -0.1276 },
  ];
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(new URL(url));
    return makeResponse([
      makeWeatherResponse([today, tomorrow]),
      makeWeatherResponse([today, tomorrow], { timezone: "Europe/London", offset: 2 }),
    ]);
  };

  const results = await fetchWeatherForLocations(locations, [today, tomorrow], { force: true });

  assert.equal(requestedUrls.length, 1);
  assert.equal(requestedUrls[0].origin, "https://api.open-meteo.com");
  assert.equal(requestedUrls[0].searchParams.get("timezone"), "auto");
  assert.equal(requestedUrls[0].searchParams.get("latitude"), "12.9716,51.5072");
  assert.equal(results.length, 2);
  assert.equal(results[0].forecasts.length, 2);
  assert.equal(results[0].forecasts[0].temperatureMax, 31);
  assert.equal(results[0].forecasts[0].humidityMean, 70);
  assert.equal(results[0].forecasts[0].condition, "Overcast");
  assert.equal(results[1].forecasts[0].timezone, "Europe/London");
  assert.ok(Number.isFinite(Date.parse(results[0].forecasts[0].retrievedAt)));
  assert.equal(results[0].forecasts[0].source, "Open-Meteo");
});

test("same coordinates are requested once while preserving separate location results", async () => {
  const today = getDateOffset(0);
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    return makeResponse(makeWeatherResponse([today]));
  };

  const results = await fetchWeatherForLocations([
    { id: "place:one", name: "Place One", latitude: 12.97, longitude: 77.59 },
    { id: "custom:two", name: "Place Two", latitude: 12.97, longitude: 77.59 },
  ], [today], { force: true });

  assert.equal(requestCount, 1);
  assert.equal(results.length, 2);
  assert.equal(results[0].forecasts[0].temperatureMax, results[1].forecasts[0].temperatureMax);
});

test("historical dates use the archive API and omit unsupported precipitation probability", async () => {
  const historicalDate = getDateOffset(-10);
  let requestedUrl;
  globalThis.fetch = async (url) => {
    requestedUrl = new URL(url);
    const response = makeWeatherResponse([historicalDate]);
    delete response.daily.precipitation_probability_max;
    delete response.hourly.precipitation_probability;
    return makeResponse(response);
  };

  const [location] = await fetchWeatherForLocations([
    { id: "city:mysuru", name: "Mysuru", latitude: 12.2958, longitude: 76.6394 },
  ], [historicalDate], { force: true });

  assert.equal(requestedUrl.origin, "https://archive-api.open-meteo.com");
  assert.equal(requestedUrl.searchParams.get("start_date"), historicalDate);
  assert.equal(requestedUrl.searchParams.get("daily").includes("precipitation_probability_max"), false);
  assert.equal(location.forecasts[0].status, "success");
  assert.equal(location.forecasts[0].precipitationProbabilityMax, null);
  assert.equal(location.forecasts[0].humidityMean, 70);
});

test("dates outside the data range are clearly unavailable without an API request", async () => {
  const farFuture = getDateOffset(17);
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    return makeResponse({});
  };

  const [location] = await fetchWeatherForLocations([
    { id: "city:ballari", name: "Ballari", latitude: 15.1394, longitude: 76.9214 },
  ], [farFuture, "1939-12-31"]);

  assert.equal(requestCount, 0);
  assert.equal(location.forecasts[0].status, "unavailable");
  assert.match(location.forecasts[0].message, /16 days including today/);
  assert.equal(location.forecasts[1].status, "unavailable");
  assert.match(location.forecasts[1].message, /1940 onward/);
});

test("missing archive records are described as historical data gaps", async () => {
  const missingHistoricalDate = getDateOffset(-20);
  const availableDate = getDateOffset(-15);
  globalThis.fetch = async () => makeResponse(makeWeatherResponse([availableDate]));

  const [location] = await fetchWeatherForLocations([
    { id: "city:historic-gap", name: "Historic Gap", latitude: -25.12345, longitude: 133.54321 },
  ], [missingHistoricalDate], { force: true });

  assert.equal(location.forecasts[0].status, "unavailable");
  assert.match(location.forecasts[0].message, /Historical weather data is not available/);
});

test("invalid service responses become explicit per-location errors", async () => {
  const today = getDateOffset(0);
  globalThis.fetch = async () => new Response("<html>Unavailable</html>", {
    status: 503,
    headers: { "content-type": "text/html" },
  });

  const [location] = await fetchWeatherForLocations([
    { id: "city:delhi", name: "Delhi", latitude: 28.6139, longitude: 77.209 },
  ], [today], { force: true });

  assert.equal(location.forecasts[0].status, "error");
  assert.match(location.forecasts[0].message, /unexpected content type/);
  assert.match(location.forecasts[0].message, /503/);
});

test("malformed JSON and missing response series are reported as errors", async () => {
  const today = getDateOffset(0);
  let responseBody = "{not valid json";
  globalThis.fetch = async () => new Response(responseBody, {
    headers: { "content-type": "application/json" },
  });
  const location = {
    id: "city:invalid",
    name: "Invalid Response City",
    latitude: 8.12345,
    longitude: 102.54321,
  };

  const [invalidJsonResult] = await fetchWeatherForLocations([location], [today], { force: true });
  assert.equal(invalidJsonResult.forecasts[0].status, "error");
  assert.match(invalidJsonResult.forecasts[0].message, /invalid JSON/);

  responseBody = "{}";
  const [emptyResult] = await fetchWeatherForLocations([location], [today], { force: true });
  assert.equal(emptyResult.forecasts[0].status, "error");
  assert.match(emptyResult.forecasts[0].message, /unexpected weather response/);
});

test("large coordinate sets are split into bounded API batches", async () => {
  const today = getDateOffset(0);
  const requestUrls = [];
  globalThis.fetch = async (url) => {
    const requestUrl = new URL(url);
    requestUrls.push(requestUrl);
    const locationsCount = requestUrl.searchParams.get("latitude").split(",").length;
    return makeResponse(Array.from(
      { length: locationsCount },
      () => makeWeatherResponse([today]),
    ));
  };
  const locations = Array.from({ length: 21 }, (_, index) => ({
    id: `place:${index}`,
    name: `Place ${index}`,
    latitude: -40 + index * 0.1,
    longitude: 120 + index * 0.1,
  }));

  const results = await fetchWeatherForLocations(locations, [today], { force: true });

  assert.equal(results.length, 21);
  assert.equal(requestUrls.length, 2);
  assert.deepEqual(
    requestUrls.map((url) => url.searchParams.get("latitude").split(",").length).sort(),
    [1, 20],
  );
});

test("identical successful requests are served from the in-memory cache", async () => {
  const today = getDateOffset(0);
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    return makeResponse(makeWeatherResponse([today]));
  };
  const locations = [
    { id: "city:cache", name: "Cacheville", latitude: -30.12345, longitude: 130.67891 },
  ];

  await fetchWeatherForLocations(locations, [today]);
  await fetchWeatherForLocations(locations, [today]);

  assert.equal(requestCount, 1);
});
