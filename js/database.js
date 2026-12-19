const SQL_JS_CDN = "https://cdn.jsdelivr.net/npm/sql.js@1.13.0/dist/";
const INDEXED_DB_NAME = "weatherbound-sqlite";
const INDEXED_DB_VERSION = 1;
const INDEXED_DB_STORE = "databases";
const INDEXED_DB_KEY = "main";

let databasePromise;
let sqliteDatabase;
let indexedDatabasePromise;
let persistenceQueue = Promise.resolve();

function createId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`;
}

function validateDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function validatePlan(plan) {
  const name = typeof plan?.name === "string" ? plan.name.trim() : "";
  if (!name || name.length > 120) {
    throw new Error("Plan name must be between 1 and 120 characters.");
  }
  if (!Array.isArray(plan.cities) || plan.cities.length === 0) {
    throw new Error("Add at least one city to the plan.");
  }
  if (!Array.isArray(plan.dates) || plan.dates.length === 0) {
    throw new Error("Add at least one travel date to the plan.");
  }
  if (plan.dates.some((date) => !validateDate(date))) {
    throw new Error("The plan contains an invalid travel date.");
  }
  if (new Set(plan.dates).size !== plan.dates.length) {
    throw new Error("Travel dates in a plan must be unique.");
  }

  plan.cities.forEach(({ city, places = [], customPlaces = [] }) => {
    if (
      !city
      || typeof city.name !== "string"
      || !city.name.trim()
      || !Number.isFinite(city.latitude)
      || !Number.isFinite(city.longitude)
      || city.latitude < -90
      || city.latitude > 90
      || city.longitude < -180
      || city.longitude > 180
    ) {
      throw new Error("Each plan city needs a name and valid coordinates.");
    }

    [...places, ...customPlaces].forEach((location) => {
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
        throw new Error("Each selected place needs a name and valid coordinates.");
      }
    });
  });
  return name;
}

function openIndexedDatabase() {
  if (indexedDatabasePromise) {
    return indexedDatabasePromise;
  }
  indexedDatabasePromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) {
      reject(new Error("IndexedDB is unavailable in this browser."));
      return;
    }
    const request = indexedDB.open(INDEXED_DB_NAME, INDEXED_DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(INDEXED_DB_STORE)) {
        request.result.createObjectStore(INDEXED_DB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(`Could not open browser storage: ${request.error?.message || "unknown error"}`));
    request.onblocked = () => reject(new Error("Browser storage upgrade is blocked by another open Weatherbound tab."));
  });
  return indexedDatabasePromise;
}

async function loadPersistedBytes() {
  const idb = await openIndexedDatabase();
  return new Promise((resolve, reject) => {
    const transaction = idb.transaction(INDEXED_DB_STORE, "readonly");
    const request = transaction.objectStore(INDEXED_DB_STORE).get(INDEXED_DB_KEY);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(new Error(`Could not read the saved database: ${request.error?.message || "unknown error"}`));
    transaction.onabort = () => reject(new Error(`Could not read the saved database: ${transaction.error?.message || "transaction aborted"}`));
  });
}

async function persistDatabaseBytes(bytes) {
  const idb = await openIndexedDatabase();
  await new Promise((resolve, reject) => {
    const transaction = idb.transaction(INDEXED_DB_STORE, "readwrite");
    transaction.objectStore(INDEXED_DB_STORE).put(bytes, INDEXED_DB_KEY);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(new Error(`Could not persist the database: ${transaction.error?.message || "unknown error"}`));
    transaction.onabort = () => reject(new Error(`Could not persist the database: ${transaction.error?.message || "transaction aborted"}`));
  });
}

function persistCurrentDatabase() {
  const snapshot = sqliteDatabase.export();
  const task = persistenceQueue
    .catch(() => undefined)
    .then(() => persistDatabaseBytes(snapshot));
  persistenceQueue = task;
  return task;
}

async function loadSqlJs() {
  if (typeof globalThis.initSqlJs === "function") {
    return globalThis.initSqlJs({
      locateFile: (filename) => `${SQL_JS_CDN}${filename}`,
    });
  }

  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${SQL_JS_CDN}sql-wasm.js`;
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Could not load the free SQL.js runtime from jsDelivr."));
    document.head.append(script);
  });

  if (typeof globalThis.initSqlJs !== "function") {
    throw new Error("SQL.js loaded without exposing its initializer.");
  }
  return globalThis.initSqlJs({
    locateFile: (filename) => `${SQL_JS_CDN}${filename}`,
  });
}

export async function initializeDatabase() {
  if (databasePromise) {
    return databasePromise;
  }
  databasePromise = (async () => {
    const [SQL, persistedBytes, schemaResponse] = await Promise.all([
      loadSqlJs(),
      loadPersistedBytes(),
      fetch(new URL("../database/schema.sql", import.meta.url)),
    ]);
    if (!schemaResponse.ok) {
      throw new Error(`Could not load the database schema (HTTP ${schemaResponse.status}).`);
    }
    const schema = await schemaResponse.text();
    sqliteDatabase = persistedBytes
      ? new SQL.Database(new Uint8Array(persistedBytes))
      : new SQL.Database();
    sqliteDatabase.run("PRAGMA foreign_keys = ON");
    sqliteDatabase.run(schema);
    const migrated = ensurePlaceMetadataColumns();
    if (!persistedBytes || migrated) {
      await persistCurrentDatabase();
    }
    return true;
  })().catch((error) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

async function ensureDatabaseReady() {
  if (!sqliteDatabase) {
    await initializeDatabase();
  }
}

function queryRows(sql, parameters = []) {
  const statement = sqliteDatabase.prepare(sql);
  try {
    statement.bind(parameters);
    const rows = [];
    while (statement.step()) {
      rows.push(statement.getAsObject());
    }
    return rows;
  } finally {
    statement.free();
  }
}

function runStatement(sql, parameters = []) {
  sqliteDatabase.run(sql, parameters);
}

function ensurePlaceMetadataColumns() {
  const existingColumns = new Set(
    queryRows("PRAGMA table_info(plan_locations)").map((column) => column.name),
  );
  const columns = [
    ["population", "INTEGER"],
    ["source", "TEXT NOT NULL DEFAULT ''"],
    ["sources_json", "TEXT NOT NULL DEFAULT '[]'"],
    ["source_id", "TEXT NOT NULL DEFAULT ''"],
    ["source_ids_json", "TEXT NOT NULL DEFAULT '{}'"],
    ["description", "TEXT NOT NULL DEFAULT ''"],
    ["wikipedia_url", "TEXT NOT NULL DEFAULT ''"],
    ["wikidata_id", "TEXT NOT NULL DEFAULT ''"],
    ["osm_url", "TEXT NOT NULL DEFAULT ''"],
    ["osm_tags_json", "TEXT NOT NULL DEFAULT '{}'"],
    ["classification_evidence_json", "TEXT NOT NULL DEFAULT '[]'"],
    ["relevance_score", "INTEGER"],
    ["relevance_label", "TEXT NOT NULL DEFAULT ''"],
    ["confidence", "TEXT NOT NULL DEFAULT ''"],
    ["scope", "TEXT NOT NULL DEFAULT ''"],
  ];
  let changed = false;
  columns.forEach(([name, definition]) => {
    if (!existingColumns.has(name)) {
      sqliteDatabase.run(`ALTER TABLE plan_locations ADD COLUMN ${name} ${definition}`);
      changed = true;
    }
  });
  sqliteDatabase.run("PRAGMA user_version = 2");
  return changed;
}

function serializeMetadata(value, fallback) {
  return JSON.stringify(value === undefined || value === null ? fallback : value);
}

function parseMetadata(value, fallback, fieldName) {
  try {
    return JSON.parse(value || JSON.stringify(fallback));
  } catch {
    throw new Error(`Saved place metadata is invalid (${fieldName}).`);
  }
}

function cityKey(city) {
  return String(city.id ?? `${city.latitude.toFixed(5)},${city.longitude.toFixed(5)}`);
}

function locationKey(location, fallback) {
  if (location.id) {
    return String(location.id);
  }
  if (location.osmType && location.osmId) {
    return `${location.osmType}:${location.osmId}`;
  }
  return `${fallback}:${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`;
}

function insertCity(planId, cityEntry, order) {
  const city = cityEntry.city;
  const key = cityKey(city);
  runStatement(
    `INSERT INTO plan_cities
      (plan_id, city_key, geocoding_id, name, country, country_code, state, district,
       subdistrict, population, latitude, longitude, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      planId,
      key,
      city.id === null || city.id === undefined ? null : String(city.id),
      city.name.trim(),
      city.country || "",
      city.countryCode || "",
      city.state || city.admin1 || "",
      city.district || city.admin2 || "",
      city.subdistrict || "",
      Number.isFinite(city.population) ? Math.round(city.population) : null,
      city.latitude,
      city.longitude,
      order,
    ],
  );
  return key;
}

function insertPlanLocation(planId, cityKeyValue, location, type, order) {
  const key = locationKey(location, type);
  runStatement(
    `INSERT INTO plan_locations
      (plan_id, city_key, location_key, location_type, name, category, address,
       osm_type, osm_id, source, sources_json, source_id, source_ids_json, description,
       wikipedia_url, wikidata_id, osm_url, osm_tags_json, classification_evidence_json,
       relevance_score, relevance_label, confidence, scope, latitude, longitude, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      planId,
      cityKeyValue,
      key,
      type,
      location.name.trim(),
      location.category || "",
      location.address || "",
      location.osmType || "",
      location.osmId === undefined || location.osmId === null ? "" : String(location.osmId),
      location.source || "",
      serializeMetadata(location.sources, []),
      location.sourceId || "",
      serializeMetadata(location.sourceIds, {}),
      location.description || "",
      location.wikipediaUrl || "",
      location.wikidataId || "",
      location.osmUrl || "",
      serializeMetadata(location.osmTags, {}),
      serializeMetadata(location.classificationEvidence, []),
      Number.isFinite(location.relevanceScore) ? location.relevanceScore : null,
      location.relevanceLabel || "",
      location.confidence || "",
      location.scope || "",
      location.latitude,
      location.longitude,
      order,
    ],
  );
  return key;
}

function insertWeatherSnapshot(planId, cityKeyValue, locationKeyValue, date, forecast) {
  if (forecast.status !== "success") {
    return;
  }
  if (
    typeof forecast.retrievedAt !== "string"
    || !Number.isFinite(Date.parse(forecast.retrievedAt))
  ) {
    throw new Error(`Weather for ${date} has no valid API retrieval timestamp.`);
  }
  runStatement(
    `INSERT INTO weather_snapshots
      (plan_id, city_key, location_key, travel_date, retrieved_at, source, status,
       temperature_max, temperature_min, feels_like_max, feels_like_min, humidity_mean,
       wind_speed_max, precipitation_sum, precipitation_probability_max, weather_code,
       condition, icon, sunrise, sunset, timezone, message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      planId,
      cityKeyValue,
      locationKeyValue,
      date,
      forecast.retrievedAt,
      forecast.source || "Open-Meteo",
      forecast.status,
      forecast.temperatureMax ?? null,
      forecast.temperatureMin ?? null,
      forecast.feelsLikeMax ?? null,
      forecast.feelsLikeMin ?? null,
      forecast.humidityMean ?? null,
      forecast.windSpeedMax ?? null,
      forecast.precipitationSum ?? null,
      forecast.precipitationProbabilityMax ?? null,
      forecast.weatherCode ?? null,
      forecast.condition || "",
      forecast.icon || "",
      forecast.sunrise || "",
      forecast.sunset || "",
      forecast.timezone || "",
      forecast.message || "",
    ],
  );
}

export async function saveTravelPlan(plan) {
  await ensureDatabaseReady();
  const name = validatePlan(plan);
  const id = plan.id || createId();
  const now = new Date().toISOString();
  const currentPlan = queryRows("SELECT id, created_at FROM travel_plans WHERE id = ?", [id])[0];
  const createdAt = currentPlan?.created_at || now;

  sqliteDatabase.run("BEGIN TRANSACTION");
  try {
    runStatement(
      `INSERT INTO travel_plans (id, name, created_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
      [id, name, createdAt, now],
    );
    runStatement("DELETE FROM weather_snapshots WHERE plan_id = ?", [id]);
    runStatement("DELETE FROM plan_locations WHERE plan_id = ?", [id]);
    runStatement("DELETE FROM plan_cities WHERE plan_id = ?", [id]);
    runStatement("DELETE FROM plan_dates WHERE plan_id = ?", [id]);

    const dateSet = new Set(plan.dates);
    plan.dates.forEach((date, index) => {
      runStatement(
        "INSERT INTO plan_dates (plan_id, travel_date, sort_order) VALUES (?, ?, ?)",
        [id, date, index],
      );
    });

    plan.cities.forEach((cityEntry, cityOrder) => {
      const currentCityKey = insertCity(id, cityEntry, cityOrder);
      const cityLocationKey = insertPlanLocation(
        id,
        currentCityKey,
        { ...cityEntry.city, kind: "city" },
        "city",
        0,
      );
      const selectedLocations = [
        ...(cityEntry.places || []).map((place) => ({ place, type: "place" })),
        ...(cityEntry.customPlaces || []).map((place) => ({ place, type: "custom" })),
      ];
      const locationKeyById = new Map([[`city:${currentCityKey}`, cityLocationKey]]);
      const citySelectionKey = `${cityEntry.city.id ?? ""}|${cityEntry.city.latitude.toFixed(5)},${cityEntry.city.longitude.toFixed(5)}`;
      locationKeyById.set(`city:${citySelectionKey}`, cityLocationKey);

      selectedLocations.forEach(({ place, type }, index) => {
        const key = insertPlanLocation(id, currentCityKey, place, type, index + 1);
        locationKeyById.set(String(place.id || ""), key);
        locationKeyById.set(locationKey(place, type), key);
      });

      (cityEntry.weather || []).forEach((weatherLocation) => {
        const key = locationKeyById.get(String(weatherLocation.id || ""))
          || locationKeyById.get(locationKey(weatherLocation, weatherLocation.kind || "place"));
        if (!key) {
          return;
        }
        (weatherLocation.forecasts || []).forEach((forecast) => {
          if (dateSet.has(forecast.date)) {
            insertWeatherSnapshot(id, currentCityKey, key, forecast.date, forecast);
          }
        });
      });
    });
    sqliteDatabase.run("COMMIT");
  } catch (error) {
    sqliteDatabase.run("ROLLBACK");
    throw new Error(`Could not save travel plan: ${error.message}`);
  }

  try {
    await persistCurrentDatabase();
  } catch (error) {
    throw new Error(`Plan changes were made in memory but browser storage failed: ${error.message}`);
  }
  return { id, name, createdAt, updatedAt: now };
}

export async function listTravelPlans() {
  await ensureDatabaseReady();
  const plans = queryRows(
    `SELECT p.id, p.name, p.created_at AS createdAt, p.updated_at AS updatedAt,
            (SELECT COUNT(*) FROM plan_cities c WHERE c.plan_id = p.id) AS cityCount,
            (SELECT COUNT(*) FROM plan_dates d WHERE d.plan_id = p.id) AS dateCount
     FROM travel_plans p
     ORDER BY p.updated_at DESC, p.name COLLATE NOCASE`,
  );
  return plans.map((plan) => ({
    ...plan,
    cityCount: Number(plan.cityCount),
    dateCount: Number(plan.dateCount),
  }));
}

export async function getTravelPlan(id) {
  await ensureDatabaseReady();
  const planRow = queryRows(
    "SELECT id, name, created_at AS createdAt, updated_at AS updatedAt FROM travel_plans WHERE id = ?",
    [id],
  )[0];
  if (!planRow) {
    return null;
  }

  const cities = queryRows(
    "SELECT * FROM plan_cities WHERE plan_id = ? ORDER BY sort_order",
    [id],
  );
  const dates = queryRows(
    "SELECT travel_date AS date FROM plan_dates WHERE plan_id = ? ORDER BY sort_order",
    [id],
  ).map((row) => row.date);
  const locations = queryRows(
    "SELECT * FROM plan_locations WHERE plan_id = ? ORDER BY city_key, sort_order",
    [id],
  );
  const weatherSnapshots = queryRows(
    `SELECT * FROM weather_snapshots
     WHERE plan_id = ? ORDER BY travel_date, city_key, location_key`,
    [id],
  );

  return {
    ...planRow,
    dates,
    cities: cities.map((city) => ({
      id: city.geocoding_id,
      key: city.city_key,
      name: city.name,
      country: city.country,
      countryCode: city.country_code,
      admin1: city.state,
      admin2: city.district,
      state: city.state,
      district: city.district,
      subdistrict: city.subdistrict,
      population: Number.isFinite(city.population) ? Number(city.population) : null,
      latitude: Number(city.latitude),
      longitude: Number(city.longitude),
      locations: locations
        .filter((location) => location.city_key === city.city_key)
        .map((location) => ({
          id: location.location_key,
          kind: location.location_type,
          name: location.name,
          category: location.category,
          address: location.address,
          osmType: location.osm_type,
          osmId: /^\d+$/.test(location.osm_id) ? Number(location.osm_id) : location.osm_id,
          source: location.source,
          sources: parseMetadata(location.sources_json, [], "sources"),
          sourceId: location.source_id,
          sourceIds: parseMetadata(location.source_ids_json, {}, "source identifiers"),
          description: location.description,
          wikipediaUrl: location.wikipedia_url,
          wikidataId: location.wikidata_id,
          wikidataUrl: location.wikidata_id
            ? `https://www.wikidata.org/wiki/${location.wikidata_id}`
            : "",
          osmUrl: location.osm_url,
          osmTags: parseMetadata(location.osm_tags_json, {}, "OpenStreetMap tags"),
          classificationEvidence: parseMetadata(
            location.classification_evidence_json,
            [],
            "classification evidence",
          ),
          relevanceScore: location.relevance_score === null
            ? null
            : Number(location.relevance_score),
          relevanceLabel: location.relevance_label,
          confidence: location.confidence,
          confidenceLabel: location.confidence ? `${location.confidence} confidence` : "",
          scope: location.scope,
          latitude: Number(location.latitude),
          longitude: Number(location.longitude),
          weather: weatherSnapshots
            .filter((snapshot) => snapshot.city_key === city.city_key
              && snapshot.location_key === location.location_key)
            .map((snapshot) => ({
              date: snapshot.travel_date,
              retrievedAt: snapshot.retrieved_at,
              source: snapshot.source,
              status: snapshot.status,
              temperatureMax: snapshot.temperature_max === null ? null : Number(snapshot.temperature_max),
              temperatureMin: snapshot.temperature_min === null ? null : Number(snapshot.temperature_min),
              feelsLikeMax: snapshot.feels_like_max === null ? null : Number(snapshot.feels_like_max),
              feelsLikeMin: snapshot.feels_like_min === null ? null : Number(snapshot.feels_like_min),
              humidityMean: snapshot.humidity_mean === null ? null : Number(snapshot.humidity_mean),
              windSpeedMax: snapshot.wind_speed_max === null ? null : Number(snapshot.wind_speed_max),
              precipitationSum: snapshot.precipitation_sum === null ? null : Number(snapshot.precipitation_sum),
              precipitationProbabilityMax: snapshot.precipitation_probability_max === null
                ? null
                : Number(snapshot.precipitation_probability_max),
              weatherCode: snapshot.weather_code === null ? null : Number(snapshot.weather_code),
              condition: snapshot.condition,
              icon: snapshot.icon,
              sunrise: snapshot.sunrise,
              sunset: snapshot.sunset,
              timezone: snapshot.timezone,
              message: snapshot.message,
            })),
        })),
    })),
  };
}

export async function deleteTravelPlan(id) {
  await ensureDatabaseReady();
  const exists = queryRows("SELECT id FROM travel_plans WHERE id = ?", [id]).length > 0;
  if (!exists) {
    return false;
  }
  sqliteDatabase.run("BEGIN TRANSACTION");
  try {
    runStatement("DELETE FROM weather_snapshots WHERE plan_id = ?", [id]);
    runStatement("DELETE FROM plan_locations WHERE plan_id = ?", [id]);
    runStatement("DELETE FROM plan_dates WHERE plan_id = ?", [id]);
    runStatement("DELETE FROM plan_cities WHERE plan_id = ?", [id]);
    runStatement("DELETE FROM travel_plans WHERE id = ?", [id]);
    sqliteDatabase.run("COMMIT");
  } catch (error) {
    sqliteDatabase.run("ROLLBACK");
    throw new Error(`Could not delete travel plan: ${error.message}`);
  }
  try {
    await persistCurrentDatabase();
  } catch (error) {
    throw new Error(`Plan was deleted in memory but browser storage failed: ${error.message}`);
  }
  return true;
}
