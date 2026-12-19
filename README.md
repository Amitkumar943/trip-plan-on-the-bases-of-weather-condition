# Weatherbound

A city-first, multi-date weather planner. The current implementation includes
the responsive planning interface, real city geocoding with administrative
details, automatic OpenStreetMap place discovery, and real multi-date weather
for the selected city and loaded places, plus local saved multi-city travel
plans, responsive weather comparison charts, and an interactive Leaflet map.

## City search and administrative details

- City suggestions use the free Open-Meteo Geocoding API, backed by GeoNames.
- After a user selects a city, one reverse-geocoding request to OpenStreetMap
  Nominatim supplements administrative details. Nominatim is not used for
  autocomplete. Missing fields are displayed as “Not available”.
- District values prefer OSM `state_district` / `district` tags and otherwise
  use the GeoNames second-level administrative area. Sub-district values are
  only shown when OSM provides an explicit sub-district/taluk-style field;
  administrative naming varies by country.
- Search queries and successful administrative lookups are cached in memory.
  Search is debounced; reverse lookups are spaced at least one second apart.
- Open-Meteo / GeoNames and OpenStreetMap attribution is shown in the page
  footer. The browser sends the app origin as the Nominatim HTTP Referer.

The public Nominatim server has strict capacity limits and usage rules. This
implementation only requests a reverse lookup after an explicit city selection
and does not perform background or bulk lookups. A higher-traffic deployment
should use a switchable proxy or another suitable provider and must continue to
follow the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/).

## Weather by date and location

- Selecting valid travel dates and a city loads real weather for the city
  coordinates, the first page of discovered places, and any optional custom
  locations. Use “Load weather for more places” to request weather for later
  place pages; this keeps the default request volume bounded without using
  placeholder results.
- Dates in the Forecast API's 16-day horizon (including today) and its recent
  past window use the free Open-Meteo Forecast API. Older dates use the free
  Open-Meteo Historical Weather API, which provides data from 1940 onward.
  Historical coverage can be incomplete, especially for recent dates; unavailable
  dates and unavailable fields are identified rather than filled with estimates.
- Daily maximum/minimum temperatures, apparent-temperature ranges, weather
  codes, precipitation, wind, and sunrise/sunset are read from API daily fields.
  Humidity is the mean of returned hourly relative-humidity observations.
  Precipitation probability is displayed only when supplied (typically
  forecasts); historical responses may not include it.
- Each request uses `timezone=auto` so dates, hourly aggregation, sunrise,
  sunset, and the displayed timezone correspond to each location. Results for
  a city, discovered place, and custom location are kept as separate cards even
  when coordinates are shared.
- Coordinates are deduplicated and sent in batches of at most 20. Requests are
  rate-spaced, limited to two concurrent calls, and successful responses are
  cached in memory (15 minutes for forecasts and 24 hours for archive data).
  Retrying bypasses the cache. Refreshing the page clears this response cache;
  saved-plan weather snapshots persist separately in the local database.
- HTTP errors, malformed or non-JSON responses, timeouts, missing data, and
  unsupported date ranges have explicit status messages. Failed requests can
  be retried. Changing dates or city cancels/ignores stale requests.

## Saved travel plans and database

- The app uses SQLite in the browser through the free SQL.js runtime. SQL.js
  and its WebAssembly file are loaded from jsDelivr; no application data is
  sent to the CDN. SQLite exports are persisted in the browser's IndexedDB,
  restored on refresh, and remain local to the current browser profile.
- `database/schema.sql` defines future-ready `users` (no authentication or
  credentials are implemented), travel plans, selected cities, dates,
  per-city selected/discovered/custom locations, and weather snapshots.
  Foreign-key relationships and coordinate/date constraints keep records
  associated with the right plan.
- Add each desired city to a trip explicitly, choose one or more travel dates,
  then save a named plan. “Load / edit” restores its cities, dates, places, and
  custom locations into the planner; saving updates the plan, while “Save as
  new” creates a separate copy. Plans can be deleted from this browser.
- Saved weather is a snapshot of results retrieved when the plan was saved,
  including the API retrieval timestamp and source. Saved snapshots are shown
  in each plan’s expandable details. The weather dashboard remains a separate
  view of current API results and labels their retrieval time; loading a plan
  may refresh the current view without silently rewriting the saved snapshot.
- A plan can include multiple cities, multiple dates, automatically discovered
  places, and optional custom locations. Weather is saved only for location/date
  results successfully retrieved from Open-Meteo, with the original retrieval
  timestamp. Unavailable/error dates and locations not yet loaded do not create
  weather snapshots. Place discovery remains paginated and weather loading is
  bounded to the visible pages.
- Database initialization, validation, SQL transaction, and IndexedDB errors
  are surfaced in the interface. Clearing site data or using another browser
  profile removes or separates local plans. Authentication and cross-device
  syncing require a future backend and are not part of this phase.
- Responsive Chart.js visualizations compare daily maximum/minimum
  temperatures, precipitation, humidity, and maximum wind across selected
  dates and locations that have weather data. Choose current live results or
  a saved plan; saved snapshots are clearly labeled and are never presented as
  refreshed forecasts. Missing measurements remain blank, and a metric with
  no values displays an explicit empty state. Live comparisons include
  selected trip cities whose weather has already been loaded, plus loaded
  places and custom locations for the active city.

## Interactive map

- The Leaflet map uses the selected city's geocoding coordinates, discovered
  OpenStreetMap places, selected custom locations, and saved plan coordinates.
  The map view selector switches between the active city, another trip city,
  or all cities in the current plan; categories can be filtered without
  removing the city-centre marker.
- City markers, discovered-place markers, and custom-location markers use
  different colors. Coordinates are range-checked and duplicate OSM IDs and
  duplicate place coordinates are removed before marker creation. Missing or
  invalid coordinates are omitted with a status message; no fallback
  locations are invented.
- Marker popups show available category, address, coordinates, distance, and
  real retrieved weather. The map's location cards and the existing discovery
  and custom-location cards can focus the matching marker; marker selection
  highlights the matching card. Saved plans use their stored coordinates and
  weather snapshots; no database schema change was needed.
- The map location-card list is paginated in groups of 50 for large city result
  sets. Selecting a marker automatically opens the page containing its card.
- Tiles are loaded on demand from the standard OpenStreetMap tile service
  (`tile.openstreetmap.org`), with visible © OpenStreetMap contributor
  attribution in Leaflet. The app does not prefetch or bulk-download tiles.
  Users and deployments must follow the
  [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/);
  the public tile service is best-effort and may limit excessive traffic.
- Map sizing follows its responsive container and observes container size
  changes. Tile failures and Leaflet-loading failures are reported while the
  location list remains backed only by actual planner data.

## Place discovery

- Selecting a city triggers an OpenStreetMap Overpass query using the actual
  latitude and longitude returned by Open-Meteo Geocoding. The search works
  for cities worldwide; it does not contain city-specific coordinates or place
  lists.
- Discovery covers named tourist attractions, historic sites and forts, parks
  and gardens, museums and galleries, religious places, natural features such
  as lakes and waterfalls, and selected public landmarks. Query tags are
  limited to visitor-relevant OSM features rather than ordinary buildings.
- The query uses a calculated bounding box to find candidates efficiently,
  then filters each returned point by its great-circle distance from the
  selected city centre. Only points within the configured
  `PLACE_SEARCH_RADIUS_KM` in `js/config.js` are displayed (8 km by default).
  This is not the city's administrative boundary; nearby areas may be
  included.
- Results are grouped by category, sorted by distance, and shown in pages.
  Place names, coordinates, available OSM address tags, and distance are taken
  from the returned map data. No sample places are generated.
- The optional custom-location feature searches OpenStreetMap by name only
  when the user submits a query. It does not use autocomplete. Matching OSM
  records can be added to or removed from the current city plan.
- Requests first use a region-appropriate [Dresel Systems Overpass instance](https://ovp.dresel.systems/):
  Europe, North America, Central America, South America, Asia, Africa, or
  Oceania. Region selection uses the geocoding result's country code, with
  coordinate-based routing when that code is unavailable and geographic
  handling for Russia and Turkey. The provider publishes regional databases,
  CORS access without a key, a four-parallel-query-per-IP-and-region limit,
  and asks users to avoid repeated or bulk requests.
- [Private.coffee](https://overpass.private.coffee/) and
  [VK Maps](https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances)
  are tried sequentially as global-data fallbacks only when the regional
  instance fails. Requests are serialized, spaced, timed out, and never sent
  concurrently to fallback instances.
- Successful place and custom-search results are cached in memory (six hours
  and fifteen minutes respectively). Requests are serialized and spaced by at
  least two seconds. Refreshing the page clears these caches.
- Public instances can be busy, rate-limited, or temporarily unavailable. The
  UI reports failures from each configured instance and offers a manual retry;
  users should avoid repeated retries. Results reflect available OpenStreetMap
  data and are not a complete list of famous places.
- Requests validate the HTTP status, JSON content type, response structure,
  and Overpass `remark` field. HTML error pages and incomplete/error responses
  are shown as errors, not treated as empty results.
- The FOSSGIS-operated `overpass-api.de` service is intentionally not used as
  this application's endpoint: its published policy discourages using it as a
  backend for websites and apps.
- Place data is © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
  and is subject to the [OpenStreetMap ODbL](https://www.openstreetmap.org/copyright)
  and the respective Overpass instance usage terms.

## Run locally

From the project directory, start Python's built-in static web server:

```powershell
py -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000) in a browser. Use `Ctrl+C`
in PowerShell to stop the server. Serving over HTTP is needed for JavaScript
ES modules; opening `index.html` directly as a file may block module loading.

Run the focused weather, chart, and map tests with Node.js 20 or newer:

```powershell
node --experimental-default-type=module --test .\tests\weather-tests.js .\tests\charts-tests.js .\tests\map-tests.js
```
