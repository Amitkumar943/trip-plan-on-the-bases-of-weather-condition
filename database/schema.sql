PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS travel_plans (
  id TEXT PRIMARY KEY,
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_cities (
  plan_id TEXT NOT NULL REFERENCES travel_plans(id) ON DELETE CASCADE,
  city_key TEXT NOT NULL,
  geocoding_id TEXT,
  name TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  subdistrict TEXT NOT NULL DEFAULT '',
  population INTEGER,
  latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (plan_id, city_key)
);

CREATE TABLE IF NOT EXISTS plan_dates (
  plan_id TEXT NOT NULL REFERENCES travel_plans(id) ON DELETE CASCADE,
  travel_date TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (plan_id, travel_date)
);

CREATE TABLE IF NOT EXISTS plan_locations (
  plan_id TEXT NOT NULL,
  city_key TEXT NOT NULL,
  location_key TEXT NOT NULL,
  location_type TEXT NOT NULL CHECK (location_type IN ('city', 'place', 'custom')),
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  osm_type TEXT NOT NULL DEFAULT '',
  osm_id TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  sources_json TEXT NOT NULL DEFAULT '[]',
  source_id TEXT NOT NULL DEFAULT '',
  source_ids_json TEXT NOT NULL DEFAULT '{}',
  description TEXT NOT NULL DEFAULT '',
  wikipedia_url TEXT NOT NULL DEFAULT '',
  wikidata_id TEXT NOT NULL DEFAULT '',
  osm_url TEXT NOT NULL DEFAULT '',
  osm_tags_json TEXT NOT NULL DEFAULT '{}',
  classification_evidence_json TEXT NOT NULL DEFAULT '[]',
  relevance_score INTEGER,
  relevance_label TEXT NOT NULL DEFAULT '',
  confidence TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT '',
  latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (plan_id, city_key, location_key),
  FOREIGN KEY (plan_id, city_key) REFERENCES plan_cities(plan_id, city_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS weather_snapshots (
  plan_id TEXT NOT NULL,
  city_key TEXT NOT NULL,
  location_key TEXT NOT NULL,
  travel_date TEXT NOT NULL,
  retrieved_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'Open-Meteo',
  status TEXT NOT NULL CHECK (status IN ('success', 'unavailable', 'error')),
  temperature_max REAL,
  temperature_min REAL,
  feels_like_max REAL,
  feels_like_min REAL,
  humidity_mean REAL,
  wind_speed_max REAL,
  precipitation_sum REAL,
  precipitation_probability_max REAL,
  weather_code INTEGER,
  condition TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  sunrise TEXT NOT NULL DEFAULT '',
  sunset TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (plan_id, city_key, location_key, travel_date),
  FOREIGN KEY (plan_id, city_key, location_key)
    REFERENCES plan_locations(plan_id, city_key, location_key) ON DELETE CASCADE,
  FOREIGN KEY (plan_id, travel_date)
    REFERENCES plan_dates(plan_id, travel_date) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_plan_cities_plan_order
  ON plan_cities(plan_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_plan_dates_plan_order
  ON plan_dates(plan_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_plan_locations_plan_city_order
  ON plan_locations(plan_id, city_key, sort_order);
CREATE INDEX IF NOT EXISTS idx_weather_snapshots_plan_date
  ON weather_snapshots(plan_id, travel_date);

PRAGMA user_version = 2;
