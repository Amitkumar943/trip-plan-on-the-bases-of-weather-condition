const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
const COORDINATE_PRECISION = 5;
const LOCATION_LIST_PAGE_SIZE = 50;

function isValidCoordinate(latitude, longitude) {
  return Number.isFinite(latitude)
    && Number.isFinite(longitude)
    && latitude >= -90
    && latitude <= 90
    && longitude >= -180
    && longitude <= 180;
}

function coordinateKey(location) {
  return `${location.latitude.toFixed(COORDINATE_PRECISION)},${location.longitude.toFixed(COORDINATE_PRECISION)}`;
}

export function getMapLocationId(location) {
  if (location.kind === "city") {
    return `city:${location.cityKey || coordinateKey(location)}`;
  }
  if (
    typeof location.osmType === "string"
    && location.osmType
    && location.osmId !== null
    && location.osmId !== undefined
  ) {
    return `osm:${location.osmType}:${location.osmId}`;
  }
  return `${location.kind || "place"}:${coordinateKey(location)}`;
}

function getForecasts(group, location) {
  const weatherId = location.weatherId || location.id;
  const record = (group.weather || []).find((item) => item.id === weatherId);
  return Array.isArray(record?.forecasts) ? record.forecasts : [];
}

export function normalizeMapLocations(groups) {
  if (!Array.isArray(groups)) {
    throw new TypeError("Map location groups must be an array.");
  }

  const locations = [];
  const seenCityCoordinates = new Set();
  const seenOsmIds = new Set();
  const seenPlaceCoordinates = new Set();
  let invalidCount = 0;
  let duplicateCount = 0;

  groups.forEach((group) => {
    const city = group?.city;
    if (
      !city
      || typeof city.name !== "string"
      || !city.name.trim()
      || !isValidCoordinate(city.latitude, city.longitude)
    ) {
      invalidCount += 1;
      return;
    }

    const cityLocation = {
      ...city,
      kind: "city",
      cityKey: String(group.key || city.cityKey || ""),
      name: city.name.trim(),
      category: "City",
      address: [city.state || city.admin1, city.country].filter(Boolean).join(", "),
      mapId: getMapLocationId({
        kind: "city",
        cityKey: group.key || city.cityKey,
        latitude: city.latitude,
        longitude: city.longitude,
      }),
      weather: getForecasts(group, city),
    };
    const cityCoordinates = coordinateKey(cityLocation);
    if (seenCityCoordinates.has(cityCoordinates)) {
      duplicateCount += 1;
    } else {
      seenCityCoordinates.add(cityCoordinates);
      locations.push(cityLocation);
    }

    [...(group.places || []), ...(group.customPlaces || [])].forEach((rawLocation) => {
      const location = rawLocation.kind
        ? rawLocation
        : { ...rawLocation, kind: group.places?.includes(rawLocation) ? "place" : "custom" };
      if (
        typeof location.name !== "string"
        || !location.name.trim()
        || !isValidCoordinate(location.latitude, location.longitude)
      ) {
        invalidCount += 1;
        return;
      }

      const normalized = {
        ...location,
        kind: location.kind === "custom" ? "custom" : "place",
        cityKey: cityLocation.cityKey,
        cityName: cityLocation.name,
        name: location.name.trim(),
        category: typeof location.category === "string" && location.category.trim()
          ? location.category.trim()
          : "Not available",
        address: typeof location.address === "string" && location.address.trim()
          ? location.address.trim()
          : "",
        mapId: getMapLocationId(location),
        weather: getForecasts(group, location),
      };

      const osmKey = normalized.osmType && normalized.osmId !== null && normalized.osmId !== undefined
        ? `${normalized.osmType}:${normalized.osmId}`
        : "";
      const locationCoordinates = coordinateKey(normalized);
      if (
        (osmKey && seenOsmIds.has(osmKey))
        || seenPlaceCoordinates.has(locationCoordinates)
      ) {
        duplicateCount += 1;
        return;
      }
      if (osmKey) {
        seenOsmIds.add(osmKey);
      }
      seenPlaceCoordinates.add(locationCoordinates);
      locations.push(normalized);
    });
  });

  return { locations, invalidCount, duplicateCount };
}

export function filterMapLocations(locations, { cityKey = "selected", category = "" } = {}) {
  if (!Array.isArray(locations)) {
    throw new TypeError("Map locations must be an array.");
  }
  return locations.filter((location) => (
    (cityKey === "all" || cityKey === "selected" || location.cityKey === cityKey)
    && (!category || location.kind === "city" || location.category === category)
  ));
}

function setStatus(element, message, state = "") {
  if (!element) {
    return;
  }
  element.textContent = message;
  if (state) {
    element.dataset.state = state;
  } else {
    delete element.dataset.state;
  }
}

function formatNumber(value, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits) : "Not available";
}

function createTextElement(tag, className, value) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  element.textContent = value;
  return element;
}

function formatWeather(forecasts) {
  const successful = forecasts.filter((forecast) => forecast.status === "success");
  if (!successful.length) {
    return "Not available for the selected dates.";
  }
  return successful.map((forecast) => {
    const temperature = Number.isFinite(forecast.temperatureMax)
      ? `${formatNumber(forecast.temperatureMax)}°C max`
      : "temperature not available";
    const details = [
      forecast.condition || "",
      temperature,
      Number.isFinite(forecast.humidityMean) ? `${formatNumber(forecast.humidityMean, 0)}% humidity` : "",
      Number.isFinite(forecast.windSpeedMax) ? `${formatNumber(forecast.windSpeedMax)} km/h wind` : "",
      Number.isFinite(forecast.precipitationSum) ? `${formatNumber(forecast.precipitationSum)} mm precipitation` : "",
    ].filter(Boolean);
    return `${forecast.date}: ${details.join(", ")}`;
  }).join("; ");
}

function createLocationDetails(location, { includeNavigation = false, onNavigate } = {}) {
  const details = document.createElement("div");
  details.className = "map-location-details";
  details.append(
    createTextElement("strong", "map-location-name", location.name),
    createTextElement(
      "span",
      "map-location-category",
      location.kind === "city"
        ? "City centre"
        : `${location.kind === "custom" ? "Custom location" : "Place"} · ${location.category || "Not available"}`,
    ),
    createTextElement("span", "", `Address: ${location.address || "Not available"}`),
    createTextElement(
      "span",
      "",
      `Coordinates: ${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`,
    ),
  );
  if (Number.isFinite(location.distanceKm)) {
    details.append(createTextElement("span", "", `Distance from city centre: ${location.distanceKm.toFixed(1)} km`));
  }
  details.append(createTextElement("span", "map-weather-summary", `Weather: ${formatWeather(location.weather)}`));

  if (includeNavigation) {
    const button = createTextElement("button", "map-popup-navigation", "View place details");
    button.type = "button";
    button.addEventListener("click", () => onNavigate?.(location));
    details.append(button);
  }
  return details;
}

function markerStyle(kind) {
  if (kind === "city") {
    return { radius: 10, color: "#fff", weight: 3, fillColor: "#2675c5", fillOpacity: 1 };
  }
  if (kind === "custom") {
    return { radius: 8, color: "#fff", weight: 2, fillColor: "#24865d", fillOpacity: 0.96 };
  }
  return { radius: 7, color: "#fff", weight: 2, fillColor: "#765fc1", fillOpacity: 0.96 };
}

function renderLocationList(container, locations, selectedId, onSelect) {
  container.replaceChildren();
  locations.forEach((location) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "map-location-card";
    card.dataset.mapLocationId = location.mapId;
    card.setAttribute("aria-pressed", String(location.mapId === selectedId));
    card.append(createLocationDetails(location));
    card.addEventListener("click", () => onSelect(location.mapId));
    container.append(card);
  });
}

export function createMapController({
  mapElement,
  statusElement,
  locationsElement,
  previousPageButton,
  nextPageButton,
  pageStatusElement,
  leaflet = globalThis.L,
  onMarkerSelect,
  onNavigate,
}) {
  let map;
  let markerLayer;
  let tileLayer;
  let resizeObserver;
  let selectedLocationId = "";
  let visibleLocations = [];
  let locationListStartIndex = 0;
  let lastCityFilter = "";
  let lastCategoryFilter = "";
  const markersById = new Map();
  let tileFailureCount = 0;

  function reportMapState(invalidCount = 0, duplicateCount = 0) {
    if (tileFailureCount > 0) {
      setStatus(statusElement, "Some map tiles could not be loaded. Check your connection; available markers remain usable.", "error");
      return;
    }
    if (visibleLocations.length === 0) {
      const skipped = invalidCount
        ? ` ${invalidCount} location(s) with missing or invalid coordinates were omitted.`
        : "";
      setStatus(statusElement, `No valid map coordinates are available for this view.${skipped}`, "empty");
      return;
    }
    const placeCount = visibleLocations.filter((location) => location.kind !== "city").length;
    const cityCount = visibleLocations.filter((location) => location.kind === "city").length;
    const omitted = invalidCount ? ` ${invalidCount} invalid location(s) omitted.` : "";
    const duplicates = duplicateCount ? ` ${duplicateCount} duplicate marker(s) removed.` : "";
    setStatus(
      statusElement,
      `Showing ${cityCount} ${cityCount === 1 ? "city" : "cities"} and ${placeCount} ${placeCount === 1 ? "place" : "places"}.${omitted}${duplicates}`,
      invalidCount ? "warning" : "success",
    );
  }

  function selectLocation(location) {
    selectedLocationId = location.mapId;
    const locationIndex = visibleLocations.findIndex((item) => item.mapId === location.mapId);
    if (
      locationIndex >= 0
      && (
        locationIndex < locationListStartIndex
        || locationIndex >= locationListStartIndex + LOCATION_LIST_PAGE_SIZE
      )
    ) {
      locationListStartIndex = Math.floor(locationIndex / LOCATION_LIST_PAGE_SIZE)
        * LOCATION_LIST_PAGE_SIZE;
    }
    if (locationsElement) {
      renderLocationPage();
    }
    onMarkerSelect?.(location);
  }

  function focus(locationId) {
    const marker = markersById.get(locationId);
    const location = visibleLocations.find((item) => item.mapId === locationId);
    if (!marker || !location) {
      return false;
    }
    selectedLocationId = locationId;
    const zoom = Math.max(map.getZoom(), location.kind === "city" ? 12 : 14);
    map.setView(marker.getLatLng(), zoom);
    marker.openPopup();
    selectLocation(location);
    return true;
  }

  function initialize() {
    if (!leaflet || typeof leaflet.map !== "function") {
      setStatus(statusElement, "The map library could not be loaded. Check your connection and reload the page.", "error");
      return false;
    }
    try {
      map = leaflet.map(mapElement, { scrollWheelZoom: false });
      markerLayer = leaflet.layerGroup().addTo(map);
      tileLayer = leaflet.tileLayer(TILE_URL, {
        maxZoom: 19,
        attribution: TILE_ATTRIBUTION,
      }).addTo(map);
      tileLayer.on("tileerror", () => {
        tileFailureCount += 1;
        reportMapState();
      });
      if (typeof ResizeObserver === "function") {
        resizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false }));
        resizeObserver.observe(mapElement);
      } else {
        globalThis.addEventListener?.("resize", () => map.invalidateSize({ pan: false }));
      }
      return true;
    } catch (error) {
      setStatus(statusElement, `Could not initialize the map: ${error.message}`, "error");
      return false;
    }
  }

  if (!initialize()) {
    return {
      update() {},
      focus() { return false; },
      destroy() { resizeObserver?.disconnect(); map?.remove(); },
    };
  }

  function renderLocationPage() {
    const pageEnd = Math.min(
      locationListStartIndex + LOCATION_LIST_PAGE_SIZE,
      visibleLocations.length,
    );
    if (locationsElement) {
      renderLocationList(
        locationsElement,
        visibleLocations.slice(locationListStartIndex, pageEnd),
        selectedLocationId,
        focus,
      );
    }
    if (previousPageButton) {
      previousPageButton.hidden = locationListStartIndex === 0;
    }
    if (nextPageButton) {
      nextPageButton.hidden = pageEnd >= visibleLocations.length;
    }
    if (pageStatusElement) {
      const firstLocation = visibleLocations.length ? locationListStartIndex + 1 : 0;
      pageStatusElement.textContent = visibleLocations.length
        ? `Showing locations ${firstLocation}-${pageEnd} of ${visibleLocations.length}.`
        : "";
    }
  }

  function changeLocationPage(direction) {
    const maxStartIndex = Math.floor(
      Math.max(0, visibleLocations.length - 1) / LOCATION_LIST_PAGE_SIZE,
    ) * LOCATION_LIST_PAGE_SIZE;
    locationListStartIndex = Math.max(
      0,
      Math.min(maxStartIndex, locationListStartIndex + direction * LOCATION_LIST_PAGE_SIZE),
    );
    renderLocationPage();
  }

  const showPreviousPage = () => changeLocationPage(-1);
  const showNextPage = () => changeLocationPage(1);
  previousPageButton?.addEventListener("click", showPreviousPage);
  nextPageButton?.addEventListener("click", showNextPage);

  function update(groups, filters = {}) {
    const scopedGroups = filters.cityKey && !["all", "selected"].includes(filters.cityKey)
      ? groups.filter((group) => group.key === filters.cityKey)
      : groups;
    const normalized = normalizeMapLocations(scopedGroups);
    visibleLocations = filterMapLocations(normalized.locations, filters);
    const cityFilter = filters.cityKey || "";
    const categoryFilter = filters.category || "";
    if (cityFilter !== lastCityFilter || categoryFilter !== lastCategoryFilter) {
      locationListStartIndex = 0;
      lastCityFilter = cityFilter;
      lastCategoryFilter = categoryFilter;
    }
    const maxStartIndex = Math.floor(
      Math.max(0, visibleLocations.length - 1) / LOCATION_LIST_PAGE_SIZE,
    ) * LOCATION_LIST_PAGE_SIZE;
    locationListStartIndex = Math.min(locationListStartIndex, maxStartIndex);
    if (!visibleLocations.some((location) => location.mapId === selectedLocationId)) {
      selectedLocationId = "";
    }
    markersById.clear();
    markerLayer.clearLayers();
    visibleLocations.forEach((location) => {
      const marker = leaflet.circleMarker(
        [location.latitude, location.longitude],
        markerStyle(location.kind),
      );
      marker.bindPopup(createLocationDetails(location, { includeNavigation: true, onNavigate }));
      marker.on("click", () => selectLocation(location));
      marker.addTo(markerLayer);
      markersById.set(location.mapId, marker);
    });
    renderLocationPage();

    const coordinates = visibleLocations.map((location) => [location.latitude, location.longitude]);
    if (coordinates.length === 1) {
      const location = visibleLocations[0];
      map.setView(coordinates[0], location.kind === "city" ? 12 : 14);
    } else if (coordinates.length > 1) {
      const bounds = leaflet.latLngBounds(coordinates);
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
      }
    }
    reportMapState(normalized.invalidCount, normalized.duplicateCount);
    return visibleLocations;
  }

  return {
    update,
    focus,
    destroy() {
      resizeObserver?.disconnect();
      tileLayer?.off?.("tileerror");
      previousPageButton?.removeEventListener?.("click", showPreviousPage);
      nextPageButton?.removeEventListener?.("click", showNextPage);
      map.remove();
      markersById.clear();
    },
  };
}

export { isValidCoordinate };
