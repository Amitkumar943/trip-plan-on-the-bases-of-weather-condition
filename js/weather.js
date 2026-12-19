const FORECAST_API_URL = "https://api.open-meteo.com/v1/forecast";
const ARCHIVE_API_URL = "https://archive-api.open-meteo.com/v1/archive";
const FORECAST_DAYS = 16;
const MAX_FORECAST_DAY_OFFSET = FORECAST_DAYS;
const FORECAST_PAST_DAYS = 9;
const ARCHIVE_START_DATE = "1940-01-01";
const MAX_LOCATIONS_PER_REQUEST = 20;
const MAX_CONCURRENT_REQUESTS = 2;
const MIN_REQUEST_GAP_MS = 1000;
const REQUEST_TIMEOUT_MS = 20000;
const FORECAST_CACHE_TTL_MS = 15 * 60 * 1000;
const ARCHIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 80;

const FORECAST_HOURLY_VARIABLES = [
  "temperature_2m",
  "relative_humidity_2m",
  "apparent_temperature",
  "precipitation_probability",
  "precipitation",
  "wind_speed_10m",
  "weather_code",
];
const ARCHIVE_HOURLY_VARIABLES = [
  "temperature_2m",
  "relative_humidity_2m",
  "apparent_temperature",
  "precipitation",
  "wind_speed_10m",
  "weather_code",
];
const DAILY_VARIABLES = [
  "weather_code",
  "temperature_2m_max",
  "temperature_2m_min",
  "apparent_temperature_max",
  "apparent_temperature_min",
  "precipitation_sum",
  "precipitation_probability_max",
  "wind_speed_10m_max",
  "sunrise",
  "sunset",
];
const ARCHIVE_DAILY_VARIABLES = DAILY_VARIABLES.filter(
  (variable) => variable !== "precipitation_probability_max",
);

const responseCache = new Map();
let requestStartQueue = Promise.resolve();
let lastRequestAt = 0;

function coordinateKey(location) {
  return `${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`;
}

function dateToDayNumber(date) {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);
}

function getTodayDate() {
  return new Date().toISOString().slice(0, 10);
}

function isValidDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
}

function readCache(key, now = Date.now()) {
  const entry = responseCache.get(key);
  if (!entry || entry.expiresAt <= now) {
    responseCache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache(key, value, ttl) {
  responseCache.delete(key);
  responseCache.set(key, { value, expiresAt: Date.now() + ttl });
  while (responseCache.size > CACHE_LIMIT) {
    responseCache.delete(responseCache.keys().next().value);
  }
}

async function waitForRequestStart(signal) {
  const scheduledRequest = requestStartQueue.then(async () => {
    const remainingDelay = Math.max(0, MIN_REQUEST_GAP_MS - (Date.now() - lastRequestAt));
    if (remainingDelay) {
      await new Promise((resolve) => setTimeout(resolve, remainingDelay));
    }
    if (signal?.aborted) {
      throw new DOMException("The weather request was cancelled.", "AbortError");
    }
    lastRequestAt = Date.now();
  });
  requestStartQueue = scheduledRequest.catch(() => undefined);
  await scheduledRequest;
}

async function fetchWeatherJson(url, { signal, force = false, historical = false } = {}) {
  const cacheKey = url.toString();
  if (!force) {
    const cachedResponse = readCache(cacheKey);
    if (cachedResponse) {
      return cachedResponse;
    }
  }

  await waitForRequestStart(signal);
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  signal?.addEventListener("abort", forwardAbort, { once: true });
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    const contentType = response.headers.get("content-type") || "";
    if (!/^application\/(?:json|[\w.-]+\+json)(?:\s*;|$)/i.test(contentType)) {
      throw new Error(
        `Open-Meteo returned an unexpected content type${contentType ? ` (${contentType})` : ""} (HTTP ${response.status}).`,
      );
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`Open-Meteo returned invalid JSON (HTTP ${response.status}).`);
    }

    if (!response.ok || data?.error) {
      const reason = typeof data?.reason === "string" ? `: ${data.reason}` : "";
      throw new Error(`Open-Meteo request failed (HTTP ${response.status})${reason}.`);
    }

    const responses = Array.isArray(data) ? data : [data];
    const expectedResponseCount = url.searchParams.get("latitude").split(",").length;
    if (
      responses.length === 0
      || responses.length !== expectedResponseCount
      || responses.some((item) => (
        !item
        || typeof item !== "object"
        || item.error
        || (!Array.isArray(item.daily?.time) && !Array.isArray(item.hourly?.time))
      ))
    ) {
      throw new Error("Open-Meteo returned an unexpected weather response.");
    }

    const result = { responses, retrievedAt: new Date().toISOString() };
    writeCache(
      cacheKey,
      result,
      historical ? ARCHIVE_CACHE_TTL_MS : FORECAST_CACHE_TTL_MS,
    );
    return result;
  } catch (error) {
    if (timedOut) {
      throw new Error("Open-Meteo weather request timed out. Please retry.");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", forwardAbort);
  }
}

function buildCoordinateBatches(locations) {
  const uniqueLocations = new Map();
  locations.forEach((location) => {
    const key = coordinateKey(location);
    if (!uniqueLocations.has(key)) {
      uniqueLocations.set(key, { key, latitude: location.latitude, longitude: location.longitude });
    }
  });

  const allLocations = [...uniqueLocations.values()];
  const batches = [];
  for (let index = 0; index < allLocations.length; index += MAX_LOCATIONS_PER_REQUEST) {
    batches.push(allLocations.slice(index, index + MAX_LOCATIONS_PER_REQUEST));
  }
  return { allLocations, batches };
}

function buildApiUrl(baseUrl, locations, hourlyVariables, dailyVariables, startDate, endDate) {
  const url = new URL(baseUrl);
  url.searchParams.set("latitude", locations.map((location) => String(location.latitude)).join(","));
  url.searchParams.set("longitude", locations.map((location) => String(location.longitude)).join(","));
  url.searchParams.set("hourly", hourlyVariables.join(","));
  url.searchParams.set("daily", dailyVariables.join(","));
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("temperature_unit", "celsius");
  url.searchParams.set("wind_speed_unit", "kmh");
  url.searchParams.set("precipitation_unit", "mm");

  if (startDate && endDate) {
    url.searchParams.set("start_date", startDate);
    url.searchParams.set("end_date", endDate);
  } else {
    url.searchParams.set("past_days", String(FORECAST_PAST_DAYS));
    url.searchParams.set("forecast_days", String(FORECAST_DAYS));
  }
  return url;
}

function groupConsecutiveDates(dates) {
  const sortedDates = [...new Set(dates)].sort();
  const groups = [];
  sortedDates.forEach((date) => {
    const currentGroup = groups[groups.length - 1];
    if (currentGroup && dateToDayNumber(date) === dateToDayNumber(currentGroup.endDate) + 1) {
      currentGroup.endDate = date;
      currentGroup.dates.push(date);
    } else {
      groups.push({ startDate: date, endDate: date, dates: [date] });
    }
  });
  return groups;
}

function readNumber(values, index) {
  const value = Array.isArray(values) ? values[index] : null;
  return Number.isFinite(value) ? value : null;
}

function maximum(values) {
  const numbers = values.filter(Number.isFinite);
  return numbers.length ? Math.max(...numbers) : null;
}

function minimum(values) {
  const numbers = values.filter(Number.isFinite);
  return numbers.length ? Math.min(...numbers) : null;
}

function average(values) {
  const numbers = values.filter(Number.isFinite);
  return numbers.length
    ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length
    : null;
}

function sum(values) {
  const numbers = values.filter(Number.isFinite);
  return numbers.length
    ? numbers.reduce((total, value) => total + value, 0)
    : null;
}

function mostCommonWeatherCode(values) {
  const counts = new Map();
  values.filter(Number.isFinite).forEach((value) => {
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  return [...counts.entries()].sort((first, second) => second[1] - first[1])[0]?.[0] ?? null;
}

function getWeatherCondition(code) {
  const conditions = {
    0: ["Clear sky", "☀"],
    1: ["Mainly clear", "🌤"],
    2: ["Partly cloudy", "⛅"],
    3: ["Overcast", "☁"],
    45: ["Fog", "🌫"],
    48: ["Depositing rime fog", "🌫"],
    51: ["Light drizzle", "🌦"],
    53: ["Moderate drizzle", "🌦"],
    55: ["Dense drizzle", "🌧"],
    56: ["Light freezing drizzle", "🌧"],
    57: ["Dense freezing drizzle", "🌧"],
    61: ["Slight rain", "🌦"],
    63: ["Moderate rain", "🌧"],
    65: ["Heavy rain", "🌧"],
    66: ["Light freezing rain", "🌧"],
    67: ["Heavy freezing rain", "🌧"],
    71: ["Slight snow", "🌨"],
    73: ["Moderate snow", "🌨"],
    75: ["Heavy snow", "❄"],
    77: ["Snow grains", "🌨"],
    80: ["Slight rain showers", "🌦"],
    81: ["Moderate rain showers", "🌧"],
    82: ["Violent rain showers", "🌧"],
    85: ["Slight snow showers", "🌨"],
    86: ["Heavy snow showers", "❄"],
    95: ["Thunderstorm", "⛈"],
    96: ["Thunderstorm with slight hail", "⛈"],
    99: ["Thunderstorm with heavy hail", "⛈"],
  };
  return conditions[code] ?? ["Condition not available", "☁"];
}

function formatClockTime(value) {
  if (typeof value !== "string" || !value) {
    return null;
  }
  const separator = value.indexOf("T");
  return separator >= 0 ? value.slice(separator + 1, separator + 6) : value.slice(0, 5);
}

function getHourlyIndicesForDate(hourly, date) {
  if (!Array.isArray(hourly?.time)) {
    return [];
  }
  const indices = [];
  hourly.time.forEach((time, index) => {
    if (typeof time === "string" && time.slice(0, 10) === date) {
      indices.push(index);
    }
  });
  return indices;
}

function extractDayWeather(response, date, retrievedAt) {
  const daily = response.daily;
  const dailyIndex = Array.isArray(daily?.time) ? daily.time.indexOf(date) : -1;
  const hourly = response.hourly;
  const hourlyIndices = getHourlyIndicesForDate(hourly, date);
  if (dailyIndex < 0 && hourlyIndices.length === 0) {
    return null;
  }

  const hourlyValues = (key) => hourlyIndices
    .map((index) => readNumber(hourly?.[key], index))
    .filter(Number.isFinite);
  const dailyValue = (key) => readNumber(daily?.[key], dailyIndex);
  const hourlyTemperature = hourlyValues("temperature_2m");
  const hourlyFeelsLike = hourlyValues("apparent_temperature");
  const hourlyPrecipitation = hourlyValues("precipitation");
  const hourlyWind = hourlyValues("wind_speed_10m");
  const hourlyRainProbability = hourlyValues("precipitation_probability");
  const weatherCode = dailyValue("weather_code")
    ?? mostCommonWeatherCode(hourlyValues("weather_code"));
  const [condition, icon] = getWeatherCondition(weatherCode);

  return {
    status: "success",
    temperatureMax: dailyValue("temperature_2m_max") ?? maximum(hourlyTemperature),
    temperatureMin: dailyValue("temperature_2m_min") ?? minimum(hourlyTemperature),
    feelsLikeMax: dailyValue("apparent_temperature_max") ?? maximum(hourlyFeelsLike),
    feelsLikeMin: dailyValue("apparent_temperature_min") ?? minimum(hourlyFeelsLike),
    humidityMean: average(hourlyValues("relative_humidity_2m")),
    windSpeedMax: dailyValue("wind_speed_10m_max") ?? maximum(hourlyWind),
    precipitationSum: dailyValue("precipitation_sum") ?? sum(hourlyPrecipitation),
    precipitationProbabilityMax:
      dailyValue("precipitation_probability_max") ?? maximum(hourlyRainProbability),
    weatherCode,
    condition,
    icon,
    sunrise: dailyIndex >= 0 ? formatClockTime(daily?.sunrise?.[dailyIndex]) : null,
    sunset: dailyIndex >= 0 ? formatClockTime(daily?.sunset?.[dailyIndex]) : null,
    timezone: typeof response.timezone === "string" ? response.timezone : null,
    retrievedAt,
    source: "Open-Meteo",
  };
}

function getUnavailableMessage(date, dayOffset) {
  if (date < ARCHIVE_START_DATE) {
    return "Historical weather data is available from 1940 onward.";
  }
  if (dayOffset > MAX_FORECAST_DAY_OFFSET) {
    return `The forecast covers up to ${FORECAST_DAYS} days including today.`;
  }
  if (dayOffset >= -FORECAST_PAST_DAYS && dayOffset < 0) {
    return "Weather data for this recent date is not available yet.";
  }
  if (dayOffset < -FORECAST_PAST_DAYS) {
    return "Historical weather data is not available for this date.";
  }
  return "This date is outside the currently available forecast horizon.";
}

function createResultKey(locationKey, date) {
  return `${locationKey}|${date}`;
}

async function runTasks(tasks, signal, onProgress) {
  let nextTaskIndex = 0;
  let completedTasks = 0;
  const workerCount = Math.min(MAX_CONCURRENT_REQUESTS, tasks.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextTaskIndex < tasks.length) {
      if (signal?.aborted) {
        throw new DOMException("The weather request was cancelled.", "AbortError");
      }
      const task = tasks[nextTaskIndex];
      nextTaskIndex += 1;
      await task();
      completedTasks += 1;
      onProgress?.({ completed: completedTasks, total: tasks.length });
    }
  });
  await Promise.all(workers);
}

export async function fetchWeatherForLocations(
  locations,
  selectedDates,
  { signal, force = false, onProgress } = {},
) {
  if (!Array.isArray(locations) || locations.length === 0) {
    throw new Error("Select at least one valid location before requesting weather.");
  }
  if (!Array.isArray(selectedDates) || selectedDates.length === 0) {
    throw new Error("Select at least one valid travel date before requesting weather.");
  }
  if (selectedDates.some((date) => !isValidDate(date))) {
    throw new Error("One or more selected travel dates are invalid.");
  }

  locations.forEach((location) => {
    if (
      !location
      || typeof location.name !== "string"
      || !location.name.trim()
      || !Number.isFinite(location.latitude)
      || !Number.isFinite(location.longitude)
      || location.latitude < -90
      || location.latitude > 90
      || location.longitude < -180
      || location.longitude > 180
    ) {
      throw new Error("A weather location is missing a valid name or geographic coordinate.");
    }
  });

  const dates = [...new Set(selectedDates)];
  const today = getTodayDate();
  const todayDayNumber = dateToDayNumber(today);
  const dayOffsets = new Map(dates.map((date) => [date, dateToDayNumber(date) - todayDayNumber]));
  const { batches } = buildCoordinateBatches(locations);
  const weatherByLocationAndDate = new Map();
  const errorByLocationAndDate = new Map();
  const forecastDates = dates.filter((date) => {
    const dayOffset = dayOffsets.get(date);
    return dayOffset >= -FORECAST_PAST_DAYS && dayOffset <= MAX_FORECAST_DAY_OFFSET;
  });
  const archiveDates = dates.filter((date) => {
    const dayOffset = dayOffsets.get(date);
    return dayOffset < -FORECAST_PAST_DAYS && date >= ARCHIVE_START_DATE;
  });
  const archiveGroups = groupConsecutiveDates(archiveDates);
  const tasks = [];

  if (forecastDates.length > 0) {
    batches.forEach((batch) => {
      tasks.push(async () => {
        try {
          const url = buildApiUrl(
            FORECAST_API_URL,
            batch,
            FORECAST_HOURLY_VARIABLES,
            DAILY_VARIABLES,
          );
          const { responses, retrievedAt } = await fetchWeatherJson(url, { signal, force });
          batch.forEach((location, index) => {
            const response = responses[index];
            forecastDates.forEach((date) => {
              const key = createResultKey(location.key, date);
              const weather = response ? extractDayWeather(response, date, retrievedAt) : null;
              if (weather) {
                weatherByLocationAndDate.set(key, weather);
              }
            });
          });
        } catch (error) {
          if (signal?.aborted || error.name === "AbortError") {
            throw error;
          }
          batch.forEach((location) => {
            forecastDates.forEach((date) => {
              errorByLocationAndDate.set(
                createResultKey(location.key, date),
                error.message,
              );
            });
          });
        }
      });
    });
  }

  archiveGroups.forEach((group) => {
    batches.forEach((batch) => {
      tasks.push(async () => {
        try {
          const url = buildApiUrl(
            ARCHIVE_API_URL,
            batch,
            ARCHIVE_HOURLY_VARIABLES,
            ARCHIVE_DAILY_VARIABLES,
            group.startDate,
            group.endDate,
          );
          const { responses, retrievedAt } = await fetchWeatherJson(url, {
            signal,
            force,
            historical: true,
          });
          batch.forEach((location, index) => {
            const response = responses[index];
            group.dates.forEach((date) => {
              const key = createResultKey(location.key, date);
              const weather = response ? extractDayWeather(response, date, retrievedAt) : null;
              if (weather) {
                weatherByLocationAndDate.set(key, weather);
              }
            });
          });
        } catch (error) {
          if (signal?.aborted || error.name === "AbortError") {
            throw error;
          }
          batch.forEach((location) => {
            group.dates.forEach((date) => {
              errorByLocationAndDate.set(
                createResultKey(location.key, date),
                error.message,
              );
            });
          });
        }
      });
    });
  });

  await runTasks(tasks, signal, onProgress);

  return locations.map((location) => {
    const locationKey = coordinateKey(location);
    return {
      id: location.id ?? locationKey,
      name: location.name,
      kind: location.kind || "place",
      category: location.category || "",
      forecasts: dates.map((date) => {
        const key = createResultKey(locationKey, date);
        const weather = weatherByLocationAndDate.get(key);
        if (weather) {
          return { date, ...weather };
        }

        const error = errorByLocationAndDate.get(key);
        if (error) {
          return { date, status: "error", message: error };
        }
        return {
          date,
          status: "unavailable",
          message: getUnavailableMessage(date, dayOffsets.get(date)),
        };
      }),
    };
  });
}
