import { getDuplicateValues } from "./utils.js";
import { PLACE_SEARCH_RADIUS_KM } from "./config.js";
import {
  areSameCity,
  getAdministrativeFields,
  reverseGeocodeAdministrativeDetails,
  searchCities,
} from "./geocoding.js";
import {
  areSamePlace,
  getPlaceKey,
  searchCustomPlaces,
} from "./places.js";
import { discoverCityPlaces as discoverPlacesNearCity } from "./place-discovery.js";
import { fetchWeatherForLocations } from "./weather.js";
import {
  buildSavedSnapshotChartLocations,
  renderWeatherCharts,
} from "./charts.js";
import {
  createMapController,
  getMapLocationId,
} from "./map.js";
import {
  deleteTravelPlan,
  getTravelPlan,
  initializeDatabase,
  listTravelPlans,
  saveTravelPlan,
} from "./database.js";

const datesForm = document.querySelector("#datesForm");
const datesContainer = document.querySelector("#datesContainer");
const dateMessage = document.querySelector("#dateMessage");
const citySearchForm = document.querySelector("#citySearchForm");
const citySearch = document.querySelector("#citySearch");
const citySearchButton = document.querySelector("#citySearchBtn");
const citySearchStatus = document.querySelector("#citySearchStatus");
const cityResults = document.querySelector("#cityResults");
const retryAdminButton = document.querySelector("#retryAdminBtn");
const placesStatus = document.querySelector("#placesStatus");
const placesContainer = document.querySelector("#placesContainer");
const placeSortSelect = document.querySelector("#placeSortSelect");
const loadMorePlacesButton = document.querySelector("#loadMorePlacesBtn");
const retryPlacesButton = document.querySelector("#retryPlacesBtn");
const customPlaceSearchForm = document.querySelector("#customPlaceSearchForm");
const customLocation = document.querySelector("#customLocation");
const customPlaceSearchButton = document.querySelector("#addCustomLocationBtn");
const customPlaceHelp = document.querySelector("#customPlaceHelp");
const customPlaceStatus = document.querySelector("#customPlaceStatus");
const customPlaceResults = document.querySelector("#customPlaceResults");
const customPlacesSection = document.querySelector("#customPlacesSection");
const customPlacesList = document.querySelector("#customPlacesList");
const weatherStatus = document.querySelector("#weatherStatus");
const weatherDashboard = document.querySelector("#weatherDashboard");
const chartSourceSelect = document.querySelector("#chartSource");
const chartStatus = document.querySelector("#chartStatus");
const weatherCharts = document.querySelector("#weatherCharts");
const mapCityScope = document.querySelector("#mapCityScope");
const mapCategoryFilter = document.querySelector("#mapCategoryFilter");
const mapStatus = document.querySelector("#mapStatus");
const mapElement = document.querySelector("#weatherMap");
const mapSelectionStatus = document.querySelector("#mapSelectionStatus");
const mapLocationsList = document.querySelector("#mapLocationsList");
const previousMapLocationsButton = document.querySelector("#previousMapLocationsBtn");
const nextMapLocationsButton = document.querySelector("#nextMapLocationsBtn");
const mapLocationPageStatus = document.querySelector("#mapLocationPageStatus");
const loadMoreWeatherButton = document.querySelector("#loadMoreWeatherBtn");
const retryWeatherButton = document.querySelector("#retryWeatherBtn");
const addCityToPlanButton = document.querySelector("#addCityToPlanBtn");
const tripPlanCities = document.querySelector("#tripPlanCities");
const savePlanForm = document.querySelector("#savePlanForm");
const planNameInput = document.querySelector("#planName");
const savePlanButton = document.querySelector("#savePlanBtn");
const saveAsNewPlanButton = document.querySelector("#saveAsNewPlanBtn");
const planStatus = document.querySelector("#planStatus");
const retryDatabaseButton = document.querySelector("#retryDatabaseBtn");
const savedPlansStatus = document.querySelector("#savedPlansStatus");
const savedPlansList = document.querySelector("#savedPlansList");

const detailElements = {
  city: document.querySelector("#detailCity"),
  country: document.querySelector("#detailCountry"),
  state: document.querySelector("#detailState"),
  district: document.querySelector("#detailDistrict"),
  subdistrict: document.querySelector("#detailSubdistrict"),
  coordinates: document.querySelector("#detailCoordinates"),
};

let nextDateId = 2;
let hasSubmittedDates = false;
let selectedTravelDates = [];
let activeWeatherController = null;
let weatherBatchQueue = Promise.resolve();
let weatherRequestId = 0;
let weatherResults = [];
let visibleWeatherLocationCount = 12;
let weatherResultsByCity = new Map();
let savedPlansForCharts = [];
let discoveredPlacesByCity = new Map();
let selectedTripCities = new Map();
let editingPlanId = null;
let databaseReady = false;
let searchTimer = null;
let searchRequestId = 0;
let activeSearchController = null;
let isSearching = false;
let currentSuggestions = [];
let selectedCity = null;
let selectionRequestId = 0;
let administrativeLookupFailed = false;
let discoveredPlaces = [];
let placeRequestId = 0;
let activePlaceController = null;
let visiblePlaceCount = 12;
let activePlaceCategoryFilter = "";
let placeSearchArea = null;
let customSearchRequestId = 0;
let activeCustomSearchController = null;
let isSearchingCustomPlaces = false;
let customSearchCandidates = [];
let selectedCustomPlaces = new Map();
const customPlacesByCity = new Map();
const datesSubmitButton = datesForm.querySelector('button[type="submit"]');
const PLACE_RELEVANCE_GROUPS = [
  { label: "Major attractions", key: "Major attraction" },
  { label: "Notable places", key: "Notable place" },
  { label: "Additional nearby places", key: "Other nearby place" },
];
const PLACES_PER_PAGE = 12;
let mapController;

function createDateRow(index) {
  const row = document.createElement("div");
  const label = document.createElement("label");
  const input = document.createElement("input");
  const removeButton = document.createElement("button");
  const removeIcon = document.createElement("span");

  row.className = "date-row";
  label.className = "sr-only";
  label.htmlFor = `date-${index}`;
  label.textContent = `Travel date ${index}`;

  input.id = `date-${index}`;
  input.className = "date-input";
  input.type = "date";
  input.required = true;

  removeButton.className = "remove-date";
  removeButton.type = "button";
  removeButton.setAttribute("aria-label", `Remove travel date ${index}`);
  removeIcon.setAttribute("aria-hidden", "true");
  removeIcon.textContent = "×";
  removeButton.append(removeIcon);

  row.append(label, input, removeButton);
  return row;
}

function updateRemoveButtons() {
  const buttons = datesContainer.querySelectorAll(".remove-date");
  buttons.forEach((button) => {
    button.disabled = buttons.length === 1;
  });
}

function updateDateValidity() {
  const inputs = [...datesContainer.querySelectorAll(".date-input")];
  const duplicateDates = getDuplicateValues(inputs.map((input) => input.value));

  inputs.forEach((input) => {
    const duplicate = Boolean(input.value && duplicateDates.has(input.value));
    input.setCustomValidity(duplicate ? "Choose each travel date only once." : "");
    input.setAttribute(
      "aria-invalid",
      String(duplicate || (hasSubmittedDates && !input.validity.valid)),
    );
  });
}

function announceDateMessage(message, state = "") {
  dateMessage.textContent = message;
  if (state) {
    dateMessage.dataset.state = state;
  } else {
    delete dateMessage.dataset.state;
  }
}

function setCitySearchStatus(message, state = "") {
  citySearchStatus.replaceChildren();
  citySearchStatus.setAttribute("aria-busy", String(state === "loading"));
  if (state === "loading") {
    const spinner = document.createElement("span");
    spinner.className = "loading-spinner";
    spinner.setAttribute("aria-hidden", "true");
    citySearchStatus.append(spinner);
  }
  citySearchStatus.append(document.createTextNode(message));

  if (state) {
    citySearchStatus.dataset.state = state;
  } else {
    delete citySearchStatus.dataset.state;
  }
}

function setCityResultsMessage(message) {
  cityResults.replaceChildren();
  const paragraph = document.createElement("p");
  paragraph.className = "city-results-message";
  paragraph.textContent = message;
  cityResults.append(paragraph);
  cityResults.setAttribute("aria-busy", "false");
  citySearch.setAttribute("aria-expanded", "false");
}

function getCitySelectionKey(city) {
  return `${city.id ?? ""}|${city.latitude.toFixed(5)},${city.longitude.toFixed(5)}`;
}

function setPlacesStatus(message, state = "") {
  placesStatus.replaceChildren();
  placesStatus.setAttribute("aria-busy", String(state === "loading"));
  if (state === "loading") {
    const spinner = document.createElement("span");
    spinner.className = "loading-spinner";
    spinner.setAttribute("aria-hidden", "true");
    placesStatus.append(spinner);
  }
  placesStatus.append(document.createTextNode(message));

  if (state) {
    placesStatus.dataset.state = state;
  } else {
    delete placesStatus.dataset.state;
  }
}

function setCustomPlaceStatus(message, state = "") {
  customPlaceStatus.replaceChildren();
  customPlaceStatus.setAttribute("aria-busy", String(state === "loading"));
  if (state === "loading") {
    const spinner = document.createElement("span");
    spinner.className = "loading-spinner";
    spinner.setAttribute("aria-hidden", "true");
    customPlaceStatus.append(spinner);
  }
  customPlaceStatus.append(document.createTextNode(message));

  if (state) {
    customPlaceStatus.dataset.state = state;
  } else {
    delete customPlaceStatus.dataset.state;
  }
}

function setWeatherStatus(message, state = "") {
  weatherStatus.replaceChildren();
  weatherStatus.setAttribute("aria-busy", String(state === "loading"));
  if (state === "loading") {
    const spinner = document.createElement("span");
    spinner.className = "loading-spinner";
    spinner.setAttribute("aria-hidden", "true");
    weatherStatus.append(spinner);
  }
  weatherStatus.append(document.createTextNode(message));

  if (state) {
    weatherStatus.dataset.state = state;
  } else {
    delete weatherStatus.dataset.state;
  }
}

function setPlanStatus(message, state = "") {
  planStatus.textContent = message;
  if (state) {
    planStatus.dataset.state = state;
  } else {
    delete planStatus.dataset.state;
  }
}

function setSavedPlansStatus(message, state = "") {
  savedPlansStatus.textContent = message;
  if (state) {
    savedPlansStatus.dataset.state = state;
  } else {
    delete savedPlansStatus.dataset.state;
  }
}

function updateChartSourceOptions(plans) {
  const selectedValue = chartSourceSelect.value || "live";
  chartSourceSelect.replaceChildren();
  const liveOption = document.createElement("option");
  liveOption.value = "live";
  liveOption.textContent = "Current live weather";
  chartSourceSelect.append(liveOption);

  plans.forEach((plan) => {
    const option = document.createElement("option");
    option.value = plan.id;
    option.textContent = `Saved snapshot · ${plan.name}`;
    chartSourceSelect.append(option);
  });
  chartSourceSelect.value = plans.some((plan) => plan.id === selectedValue)
    ? selectedValue
    : "live";
  renderCharts();
}

function getLiveChartLocations() {
  const cities = new Map(selectedTripCities);
  const selectedCityKey = selectedCity ? getCitySelectionKey(selectedCity) : null;
  if (selectedCity) {
    cities.set(selectedCityKey, selectedCity);
  }
  const locations = [];
  cities.forEach((city, key) => {
    const cityLocations = key === selectedCityKey
      ? weatherResults
      : weatherResultsByCity.get(key) || [];
    cityLocations.forEach((location) => {
      const forecasts = location.forecasts.filter((forecast) =>
        selectedTravelDates.includes(forecast.date),
      );
      if (forecasts.length) {
        locations.push({ ...location, forecasts });
      }
    });
  });
  return locations;
}

function renderCharts() {
  const selectedPlan = savedPlansForCharts.find(
    (plan) => plan.id === chartSourceSelect.value,
  );
  if (selectedPlan) {
    const snapshotData = buildSavedSnapshotChartLocations(selectedPlan);
    renderWeatherCharts({
      container: weatherCharts,
      status: chartStatus,
      locations: snapshotData.locations,
      dates: snapshotData.dates,
      sourceLabel: `Saved snapshots from “${selectedPlan.name}” (not refreshed live forecasts; see plan details for each retrieval time)`,
    });
    return;
  }

  renderWeatherCharts({
    container: weatherCharts,
    status: chartStatus,
    locations: getLiveChartLocations(),
    dates: selectedTravelDates,
    sourceLabel: "Current live weather from Open-Meteo",
  });
}

function getMapGroups() {
  const cities = new Map(selectedTripCities);
  if (selectedCity) {
    cities.set(getCitySelectionKey(selectedCity), selectedCity);
  }
  return [...cities.entries()].map(([key, city]) => {
    const isActiveCity = selectedCity
      && key === getCitySelectionKey(selectedCity);
    const cachedPlaces = discoveredPlacesByCity.get(key) || [];
    const places = isActiveCity && discoveredPlaces.length
      ? discoveredPlaces
      : cachedPlaces;
    const customPlaces = isActiveCity
      ? selectedCustomPlaces
      : customPlacesByCity.get(key) || new Map();
    const weather = isActiveCity
      ? weatherResults
      : weatherResultsByCity.get(key) || [];
    return {
      key,
      city: {
        ...city,
        cityKey: key,
        weatherId: `city:${key}`,
      },
      places: places.map((place) => ({
        ...place,
        kind: "place",
        id: `place:${getPlaceKey(place)}`,
        weatherId: `place:${getPlaceKey(place)}`,
      })),
      customPlaces: [...customPlaces.entries()].map(([placeKey, place]) => ({
        ...place,
        kind: "custom",
        id: `custom:${placeKey}`,
        weatherId: `custom:${placeKey}`,
      })),
      weather,
    };
  });
}

function updateMapControlOptions(groups) {
  const previousScope = mapCityScope.value;
  mapCityScope.replaceChildren();
  const scopeOptions = [];
  const activeCityKey = selectedCity ? getCitySelectionKey(selectedCity) : "";
  if (selectedCity) {
    scopeOptions.push({
      value: "selected",
      label: `Selected city · ${selectedCity.name}`,
    });
  }
  if (groups.length > 1) {
    scopeOptions.push({ value: "all", label: "All cities in this trip" });
  }
  groups.forEach((group) => {
    if (
      group.key !== "selected"
      && group.key !== "all"
      && group.key !== activeCityKey
    ) {
      scopeOptions.push({
        value: group.key,
        label: `${group.city.name}${group.city.country ? ` · ${group.city.country}` : ""}`,
      });
    }
  });
  scopeOptions.forEach(({ value, label }) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    mapCityScope.append(option);
  });
  const hasScope = scopeOptions.some(({ value }) => value === previousScope);
  mapCityScope.value = hasScope
    ? previousScope
    : selectedCity
      ? "selected"
      : scopeOptions[0]?.value || "";

  const previousCategory = mapCategoryFilter.value;
  const categories = [...new Set(groups.flatMap((group) => [
    ...(group.places || []).map((place) => place.category),
    ...(group.customPlaces || []).map((place) => place.category),
  ]).filter((category) => typeof category === "string" && category.trim()))].sort();
  mapCategoryFilter.replaceChildren();
  const allOption = document.createElement("option");
  allOption.value = "";
  allOption.textContent = "All categories";
  mapCategoryFilter.append(allOption);
  categories.forEach((category) => {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    mapCategoryFilter.append(option);
  });
  mapCategoryFilter.value = categories.includes(previousCategory) ? previousCategory : "";
  activePlaceCategoryFilter = mapCategoryFilter.value;
}

function refreshInteractiveMap() {
  if (!mapController) {
    return;
  }
  const groups = getMapGroups();
  const previousCategory = activePlaceCategoryFilter;
  updateMapControlOptions(groups);
  if (previousCategory !== activePlaceCategoryFilter) {
    renderDiscoveredPlaces();
    return;
  }
  const selectedScope = mapCityScope.value;
  const cityKey = selectedScope === "selected"
    ? selectedCity
      ? getCitySelectionKey(selectedCity)
      : "all"
    : selectedScope || "all";
  mapController.update(groups, {
    cityKey,
    category: mapCategoryFilter.value,
  });
}

function selectMapLocation(location) {
  document.querySelectorAll(".map-linked-card").forEach((card) => {
    const selected = card.dataset.mapLocationId === location.mapId;
    card.classList.toggle("map-highlighted", selected);
  });
  const weather = location.weather.filter((forecast) => forecast.status === "success");
  const weatherSummary = weather.length
    ? ` Weather for ${weather.map((forecast) => {
      const temperature = Number.isFinite(forecast.temperatureMax)
        ? `${forecast.temperatureMax.toFixed(1)}°C max`
        : "temperature not available";
      return `${forecast.date}: ${forecast.condition || "condition not available"}, ${temperature}`;
    }).join("; ")}.`
    : " Weather is not available for the selected dates.";
  mapSelectionStatus.textContent = `${location.name} selected.${weatherSummary}`;
}

function navigateToMapLocation(location) {
  const linkedCard = [...document.querySelectorAll(".map-linked-card")]
    .find((card) => card.dataset.mapLocationId === location.mapId);
  if (linkedCard) {
    linkedCard.scrollIntoView({ behavior: "smooth", block: "center" });
    linkedCard.querySelector(".place-map-focus")?.focus({ preventScroll: true });
    return;
  }
  const mapCard = [...mapLocationsList.querySelectorAll(".map-location-card")]
    .find((card) => card.dataset.mapLocationId === location.mapId);
  mapCard?.scrollIntoView({ behavior: "smooth", block: "center" });
  mapCard?.focus({ preventScroll: true });
}

function getPlanCities() {
  return [...selectedTripCities.values()];
}

function renderTripPlanCities() {
  tripPlanCities.replaceChildren();
  const cities = getPlanCities();
  if (!cities.length) {
    const empty = document.createElement("p");
    empty.className = "plan-empty-note";
    empty.textContent = "No cities added to this trip yet. Select a city above and add it here.";
    tripPlanCities.append(empty);
  } else {
    cities.forEach((city) => {
      const chip = document.createElement("div");
      const label = document.createElement("span");
      const removeButton = document.createElement("button");
      const key = getCitySelectionKey(city);
      chip.className = "trip-city-chip";
      label.textContent = [city.name, city.admin1, city.country].filter(Boolean).join(", ");
      removeButton.type = "button";
      removeButton.className = "remove-trip-city";
      removeButton.dataset.cityKey = key;
      removeButton.setAttribute("aria-label", `Remove ${city.name} from this trip`);
      removeButton.textContent = "Remove";
      chip.append(label, removeButton);
      tripPlanCities.append(chip);
    });
  }

  addCityToPlanButton.disabled = !selectedCity
    || selectedTripCities.has(getCitySelectionKey(selectedCity));
  savePlanButton.disabled = !databaseReady || cities.length === 0;
  saveAsNewPlanButton.disabled = !databaseReady
    || cities.length === 0
    || !editingPlanId;
}

function formatSavedAt(value) {
  if (!value) {
    return "retrieval time not recorded";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "retrieval time not recorded" : date.toLocaleString();
}

function getLocationWeatherRetrievedAt(location) {
  const dates = location.forecasts
    .map((forecast) => forecast.retrievedAt)
    .filter(Boolean)
    .sort();
  const date = dates[dates.length - 1];
  return date ? `Open-Meteo data retrieved ${formatSavedAt(date)}` : "No retrieved weather data";
}

function renderSavedPlan(plan) {
  const article = document.createElement("article");
  const header = document.createElement("div");
  const title = document.createElement("h3");
  const metadata = document.createElement("p");
  const actions = document.createElement("div");
  const loadButton = document.createElement("button");
  const deleteButton = document.createElement("button");
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  const snapshotList = document.createElement("div");
  article.className = "saved-plan-card";
  header.className = "saved-plan-heading";
  title.textContent = plan.name;
  metadata.className = "saved-plan-meta";
  metadata.textContent = `${plan.cities.length} ${plan.cities.length === 1 ? "city" : "cities"} · ${plan.dates.length} ${plan.dates.length === 1 ? "date" : "dates"} · Updated ${formatSavedAt(plan.updatedAt)}`;
  actions.className = "saved-plan-actions";
  loadButton.type = "button";
  loadButton.className = "secondary-button";
  loadButton.dataset.planAction = "load";
  loadButton.dataset.planId = plan.id;
  loadButton.textContent = "Load / edit";
  deleteButton.type = "button";
  deleteButton.className = "secondary-button delete-plan-button";
  deleteButton.dataset.planAction = "delete";
  deleteButton.dataset.planId = plan.id;
  deleteButton.textContent = "Delete";
  details.className = "saved-snapshot-details";
  summary.textContent = `Saved weather snapshots (${plan.snapshotCount})`;
  snapshotList.className = "saved-snapshot-list";

  const citiesList = document.createElement("ul");
  citiesList.className = "saved-plan-city-list";
  plan.cities.forEach((city) => {
    const item = document.createElement("li");
    const locations = city.locations.length;
    item.textContent = `${city.name} — ${locations} saved ${locations === 1 ? "location" : "locations"}`;
    citiesList.append(item);
  });
  plan.cities.forEach((city) => {
    city.locations.forEach((location) => {
      location.weather.forEach((snapshot) => {
        const row = document.createElement("p");
        const temp = Number.isFinite(snapshot.temperatureMax)
          ? `${snapshot.temperatureMax.toFixed(1)}° / ${Number.isFinite(snapshot.temperatureMin) ? `${snapshot.temperatureMin.toFixed(1)}°` : "Not available"}`
          : snapshot.message || "Weather unavailable";
        row.className = "saved-snapshot-row";
        row.textContent = `${city.name} · ${location.name} · ${formatWeatherDate(snapshot.date)}: ${temp} — Saved snapshot from ${formatSavedAt(snapshot.retrievedAt)}.`;
        snapshotList.append(row);
      });
    });
  });
  if (plan.snapshotCount === 0) {
    const empty = document.createElement("p");
    empty.className = "plan-empty-note";
    empty.textContent = "No weather snapshot had been retrieved when this plan was saved. Load the plan and refresh forecasts to capture one.";
    snapshotList.append(empty);
  }
  actions.append(loadButton, deleteButton);
  header.append(title, actions);
  details.append(summary, snapshotList);
  snapshotList.append(citiesList);
  article.append(header, metadata, details);
  savedPlansList.append(article);
}

async function refreshSavedPlans() {
  if (!databaseReady) {
    return;
  }
  setSavedPlansStatus("Loading saved plans…", "loading");
  try {
    const summaries = await listTravelPlans();
    const plans = await Promise.all(summaries.map((summary) => getTravelPlan(summary.id)));
    const validPlans = plans.filter(Boolean).map((plan) => ({
      ...plan,
      snapshotCount: plan.cities.reduce(
        (count, city) => count + city.locations.reduce(
          (locationCount, location) => locationCount + location.weather.length,
          0,
        ),
        0,
      ),
    }));
    savedPlansList.replaceChildren();
    validPlans.forEach(renderSavedPlan);
    savedPlansForCharts = validPlans;
    updateChartSourceOptions(validPlans);
    setSavedPlansStatus(
      validPlans.length
        ? `${validPlans.length} saved ${validPlans.length === 1 ? "plan" : "plans"} stored in this browser.`
        : "No saved plans yet. Build a trip and save it here.",
      validPlans.length ? "success" : "empty",
    );
  } catch (error) {
    setSavedPlansStatus(`Could not load saved plans: ${error.message}`, "error");
  }
}

function getCurrentCityWithAdminData(city) {
  return {
    ...city,
    state: detailElements.city.textContent === city.name
      && detailElements.state.textContent !== "Not available"
      ? detailElements.state.textContent
      : city.state || city.admin1 || "",
    district: detailElements.city.textContent === city.name
      && detailElements.district.textContent !== "Not available"
      ? detailElements.district.textContent
      : city.district || city.admin2 || "",
    subdistrict: detailElements.city.textContent === city.name
      && detailElements.subdistrict.textContent !== "Not available"
      ? detailElements.subdistrict.textContent
      : city.subdistrict || "",
  };
}

function getCurrentTravelDates() {
  const inputs = [...datesContainer.querySelectorAll(".date-input")];
  const values = inputs.map((input) => input.value);
  const duplicates = getDuplicateValues(values);
  if (!values.length || values.some((date) => !date)) {
    throw new Error("Enter every travel date before saving this plan.");
  }
  if (duplicates.size) {
    throw new Error("Travel dates in a plan must be unique.");
  }
  if (inputs.some((input) => !input.validity.valid)) {
    throw new Error("Correct the invalid travel dates before saving this plan.");
  }
  return values;
}

function getPlanPayload(name, id = editingPlanId) {
  const dates = getCurrentTravelDates();
  const cities = getPlanCities().map((city) => {
    const key = getCitySelectionKey(city);
    const places = discoveredPlacesByCity.get(key)
      || (key === getCitySelectionKey(selectedCity) ? discoveredPlaces : []);
    const customPlaces = customPlacesByCity.get(key) || new Map();
    const weather = weatherResultsByCity.get(key)
      || (key === getCitySelectionKey(selectedCity) ? weatherResults : []);
    return {
      city: city,
      places: places.map((place) => ({
        ...place,
        id: `place:${getPlaceKey(place)}`,
      })),
      customPlaces: [...customPlaces.entries()].map(([placeKey, place]) => ({
        ...place,
        id: `custom:${placeKey}`,
      })),
      weather,
    };
  });
  return { id, name, dates, cities };
}

async function submitTravelPlan({ asNew = false } = {}) {
  if (!databaseReady) {
    setPlanStatus("Browser database is not ready. Retry after initialization completes.", "error");
    return;
  }
  try {
    const dates = getCurrentTravelDates();
    selectedTravelDates = dates;
    const plan = getPlanPayload(planNameInput.value, asNew ? null : editingPlanId);
    const savedPlan = await saveTravelPlan(plan);
    editingPlanId = savedPlan.id;
    planNameInput.value = savedPlan.name;
    announceDateMessage("Travel plan dates saved.", "success");
    setPlanStatus(
      `“${savedPlan.name}” saved in this browser. Weather records are labeled snapshots with their retrieval times.`,
      "success",
    );
    renderTripPlanCities();
    await refreshSavedPlans();
  } catch (error) {
    const message = error.message.startsWith("Could not save travel plan:")
      ? error.message
      : `Could not save travel plan: ${error.message}`;
    setPlanStatus(message, "error");
  }
}

function setDateInputs(dates) {
  const normalizedDates = [...dates];
  if (!normalizedDates.length) {
    normalizedDates.push("");
  }
  datesContainer.replaceChildren();
  normalizedDates.forEach((date) => {
    const row = createDateRow(nextDateId++);
    row.querySelector(".date-input").value = date;
    datesContainer.append(row);
  });
  updateRemoveButtons();
  hasSubmittedDates = true;
  updateDateValidity();
  selectedTravelDates = normalizedDates.filter(Boolean);
}

async function loadSavedTravelPlan(id) {
  try {
    const plan = await getTravelPlan(id);
    if (!plan) {
      setPlanStatus("That saved plan no longer exists.", "error");
      await refreshSavedPlans();
      return;
    }

    editingPlanId = plan.id;
    planNameInput.value = plan.name;
    selectedTripCities.clear();
    plan.cities.forEach((city) => {
      selectedTripCities.set(getCitySelectionKey(city), city);
      const places = city.locations.filter((location) => location.kind === "place");
      const customPlaces = city.locations.filter((location) => location.kind === "custom");
      discoveredPlacesByCity.set(getCitySelectionKey(city), places);
      customPlacesByCity.set(
        getCitySelectionKey(city),
        new Map(customPlaces.map((location) => [getPlaceKey(location), location])),
      );
      weatherResultsByCity.set(
        getCitySelectionKey(city),
        city.locations
          .filter((location) => location.weather.length)
          .map((location) => ({
            id: location.kind === "city"
              ? `city:${getCitySelectionKey(city)}`
              : `${location.kind}:${getPlaceKey(location)}`,
            name: location.name,
            kind: location.kind,
            category: location.category,
            forecasts: location.weather.map((snapshot) => ({
              ...snapshot,
              status: snapshot.status,
              snapshot: true,
            })),
          })),
      );
    });
    setDateInputs(plan.dates);
    renderTripPlanCities();
    setPlanStatus(
      `Loaded “${plan.name}” for editing. The saved weather details below remain snapshots; loading the planner can retrieve current live weather.`,
      "success",
    );

    const firstCity = plan.cities[0];
    if (firstCity && !areSameCity(selectedCity, firstCity)) {
      await selectCity(firstCity);
    } else if (firstCity) {
      selectedCity = firstCity;
      discoveredPlaces = discoveredPlacesByCity.get(getCitySelectionKey(firstCity)) || [];
      selectedCustomPlaces = customPlacesByCity.get(getCitySelectionKey(firstCity)) || new Map();
      renderSelectedCity(firstCity);
      renderTripPlanCities();
      updateCustomPlaceControls();
      renderSelectedCustomPlaces();
      void discoverCityPlaces(firstCity);
      void loadWeatherForCurrentTrip();
      refreshInteractiveMap();
    }
    announceDateMessage("Saved plan loaded. Live forecasts are being refreshed separately from its saved snapshots.", "success");
  } catch (error) {
    setPlanStatus(`Could not load saved plan: ${error.message}`, "error");
  }
}

async function initializePlanStorage() {
  retryDatabaseButton.hidden = true;
  setPlanStatus("Initializing SQL.js and browser storage…", "loading");
  setSavedPlansStatus("Opening the local database…", "loading");
  try {
    await initializeDatabase();
    databaseReady = true;
    setPlanStatus("Database ready. Plans are private to this browser unless you export or share them.", "success");
    setSavedPlansStatus("Database ready. Loading plans saved in this browser…", "loading");
    renderTripPlanCities();
    await refreshSavedPlans();
  } catch (error) {
    databaseReady = false;
    setPlanStatus(`Database initialization failed: ${error.message}`, "error");
    setSavedPlansStatus(`Saved plans are unavailable: ${error.message}`, "error");
    retryDatabaseButton.hidden = false;
    renderTripPlanCities();
  }
}

function appendPlaceMetadata(card, label, value) {
  const line = document.createElement("p");
  line.className = "place-card-meta";
  line.textContent = `${label}: ${value || "Not available"}`;
  card.append(line);
}

function appendPlaceLink(card, label, url) {
  if (typeof url !== "string" || !url) {
    return;
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return;
  }
  if (parsedUrl.protocol !== "https:") {
    return;
  }
  const link = document.createElement("a");
  link.className = "place-card-link";
  link.href = parsedUrl.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = label;
  card.append(link);
}

function createPlaceCard(place, { kind = "place", mapLinked = true } = {}) {
  const card = document.createElement("article");
  const heading = document.createElement("div");
  const name = document.createElement("h4");
  const category = document.createElement("span");

  card.className = "place-card";
  heading.className = "place-card-heading";
  name.className = "place-card-name";
  name.textContent = place.name;
  if (mapLinked) {
    card.classList.add("map-linked-card");
    card.dataset.mapLocationId = getMapLocationId({ ...place, kind });
  }
  category.className = "place-category-label";
  category.textContent = place.category;
  heading.append(name, category);
  card.append(heading);

  appendPlaceMetadata(card, "Address", place.address);
  appendPlaceMetadata(
    card,
    "Coordinates",
    `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`,
  );
  if (Number.isFinite(place.distanceKm)) {
    appendPlaceMetadata(card, "Distance from city centre", `${place.distanceKm.toFixed(1)} km`);
  }
  if (kind !== "custom") {
    appendPlaceMetadata(card, "Relevance", `${place.relevanceLabel} · ${place.confidenceLabel} · ${place.relevanceScore}/100`);
    appendPlaceMetadata(
      card,
      "Search area",
      place.scope === "city_boundary"
        ? `Within ${placeSearchArea?.boundaryName || "the matched city administrative boundary"}`
        : "City vicinity; administrative boundary was not confirmed",
    );
    appendPlaceMetadata(
      card,
      "Sources",
      Array.isArray(place.sources) && place.sources.length
        ? place.sources.join(", ")
        : place.source,
    );
    appendPlaceMetadata(
      card,
      "Source identifiers",
      Object.entries(place.sourceIds || {})
        .map(([source, id]) => `${source}: ${id}`)
        .join(" · "),
    );
    if (place.osmType && place.osmId !== undefined && place.osmId !== null) {
      const tags = Object.entries(place.osmTags || {})
        .filter(([key]) => [
          "tourism",
          "historic",
          "leisure",
          "amenity",
          "natural",
          "waterway",
          "water",
          "man_made",
          "wikidata",
          "wikipedia",
        ].includes(key))
        .map(([key, value]) => `${key}=${value}`);
      appendPlaceMetadata(
        card,
        "OpenStreetMap object",
        `${place.osmType}/${place.osmId}${tags.length ? ` · ${tags.join(", ")}` : ""}`,
      );
    }
    if (place.classificationEvidence?.length) {
      appendPlaceMetadata(
        card,
        "Classification evidence",
        place.classificationEvidence.join("; "),
      );
    }
    if (typeof place.description === "string" && place.description.trim()) {
      const description = document.createElement("p");
      description.className = "place-card-description";
      description.textContent = place.description;
      card.append(description);
    }
  }

  if (kind !== "custom" && place.wikipediaUrl) {
    appendPlaceLink(card, "Wikipedia article", place.wikipediaUrl);
  }
  if (kind !== "custom" && place.wikidataUrl) {
    appendPlaceLink(card, "Wikidata item", place.wikidataUrl);
  }
  if (place.osmUrl) {
    appendPlaceLink(card, "View on OpenStreetMap", place.osmUrl);
  }
  if (
    place.sources?.includes("OpenStreetMap")
    || place.source === "OpenStreetMap"
  ) {
    appendPlaceMetadata(card, "Data attribution", "© OpenStreetMap contributors");
    appendPlaceLink(card, "OpenStreetMap copyright and attribution", "https://www.openstreetmap.org/copyright");
  }

  if (mapLinked) {
    const mapButton = document.createElement("button");
    mapButton.className = "secondary-button place-map-focus";
    mapButton.type = "button";
    mapButton.dataset.mapLocationId = card.dataset.mapLocationId;
    mapButton.textContent = "Show on map";
    mapButton.setAttribute("aria-label", `Show ${place.name} on the map`);
    card.append(mapButton);
  }

  return card;
}

function formatWeatherDate(date) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${date}T12:00:00Z`));
}

function formatWeatherValue(value, digits = 0) {
  return Number.isFinite(value) ? value.toFixed(digits) : "Not available";
}

function formatWeatherRange(maximum, minimum, unit) {
  if (!Number.isFinite(maximum) && !Number.isFinite(minimum)) {
    return "Not available";
  }
  const high = Number.isFinite(maximum) ? maximum.toFixed(1) : "Not available";
  const low = Number.isFinite(minimum) ? minimum.toFixed(1) : "Not available";
  return `${high} / ${low} ${unit} (max / min)`;
}

function formatWeatherMetric(value, unit, digits = 0) {
  return Number.isFinite(value) ? `${value.toFixed(digits)} ${unit}` : "Not available";
}

function appendWeatherMetric(list, label, value) {
  const item = document.createElement("div");
  const term = document.createElement("dt");
  const description = document.createElement("dd");
  item.className = "weather-metric";
  term.textContent = label;
  description.textContent = value;
  item.append(term, description);
  list.append(item);
}

function createWeatherDateCard(forecast) {
  const card = document.createElement("article");
  const heading = document.createElement("h4");
  card.className = "weather-day-card";
  card.dataset.state = forecast.status;
  heading.className = "weather-date-heading";
  heading.textContent = formatWeatherDate(forecast.date);
  card.append(heading);

  if (forecast.status !== "success") {
    const message = document.createElement("p");
    message.className = "weather-unavailable-message";
    message.textContent = forecast.message || "Weather data is not available for this date.";
    card.append(message);
    return card;
  }

  const condition = document.createElement("div");
  const icon = document.createElement("span");
  const description = document.createElement("p");
  const metrics = document.createElement("dl");
  condition.className = "weather-condition";
  icon.className = "weather-condition-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = forecast.icon || "☁";
  description.textContent = forecast.condition || "Condition not available";
  condition.append(icon, description);
  metrics.className = "weather-metrics";

  appendWeatherMetric(
    metrics,
    "Temperature",
    formatWeatherRange(forecast.temperatureMax, forecast.temperatureMin, "°C"),
  );
  appendWeatherMetric(
    metrics,
    "Feels like",
    formatWeatherRange(forecast.feelsLikeMax, forecast.feelsLikeMin, "°C"),
  );
  appendWeatherMetric(metrics, "Average humidity", formatWeatherMetric(forecast.humidityMean, "%"));
  appendWeatherMetric(metrics, "Maximum wind", formatWeatherMetric(forecast.windSpeedMax, "km/h", 1));
  appendWeatherMetric(metrics, "Precipitation", formatWeatherMetric(forecast.precipitationSum, "mm", 1));
  appendWeatherMetric(
    metrics,
    "Precipitation probability",
    Number.isFinite(forecast.precipitationProbabilityMax)
      ? `${formatWeatherValue(forecast.precipitationProbabilityMax)}%`
      : "Not available",
  );
  appendWeatherMetric(metrics, "Sunrise", forecast.sunrise || "Not available");
  appendWeatherMetric(metrics, "Sunset", forecast.sunset || "Not available");
  card.append(condition, metrics);

  if (forecast.timezone) {
    const timezone = document.createElement("p");
    timezone.className = "weather-timezone";
    timezone.textContent = `Local time: ${forecast.timezone}`;
    card.append(timezone);
  }
  return card;
}

function renderWeatherDashboard() {
  weatherDashboard.replaceChildren();
  const visibleLocations = weatherResults;

  visibleLocations.forEach((location) => {
    const section = document.createElement("section");
    const heading = document.createElement("div");
    const name = document.createElement("h3");
    const kind = document.createElement("span");
    const dates = document.createElement("div");
    section.className = "weather-location";
    heading.className = "weather-location-heading";
    name.textContent = location.name;
    kind.className = "weather-location-kind";
    if (location.kind === "city") {
      kind.textContent = "Selected city";
    } else if (location.kind === "custom") {
      kind.textContent = location.category
        ? `Custom location · ${location.category}`
        : "Custom location";
    } else {
      kind.textContent = location.category || "Discovered place";
    }
    const freshness = document.createElement("span");
    freshness.className = "weather-data-freshness";
    freshness.textContent = getLocationWeatherRetrievedAt(location);
    dates.className = "weather-date-grid";
    location.forecasts.forEach((forecast) => dates.append(createWeatherDateCard(forecast)));
    heading.append(name, kind, freshness);
    section.append(heading, dates);
    weatherDashboard.append(section);
  });

  loadMoreWeatherButton.hidden = !selectedCity
    || selectedTravelDates.length === 0
    || visibleWeatherLocationCount >= discoveredPlaces.length;
}

function renderDiscoveredPlaces() {
  placesContainer.replaceChildren();
  const filteredPlaces = (activePlaceCategoryFilter
    ? discoveredPlaces.filter((place) => place.category === activePlaceCategoryFilter)
    : discoveredPlaces).slice();
  if (placeSortSelect.value === "distance") {
    filteredPlaces.sort((first, second) => (
      first.distanceKm - second.distanceKm
      || second.relevanceScore - first.relevanceScore
      || first.name.localeCompare(second.name)
    ));
  } else {
    filteredPlaces.sort((first, second) => (
      second.relevanceScore - first.relevanceScore
      || first.distanceKm - second.distanceKm
      || first.name.localeCompare(second.name)
    ));
  }
  const visiblePlaces = filteredPlaces.slice(0, visiblePlaceCount);
  PLACE_RELEVANCE_GROUPS.forEach((group) => {
    const places = visiblePlaces.filter((place) => place.relevanceLabel === group.key);
    if (places.length === 0) {
      return;
    }

    const section = document.createElement("section");
    const heading = document.createElement("div");
    const title = document.createElement("h3");
    const count = document.createElement("span");
    const cards = document.createElement("div");

    section.className = "place-category";
    heading.className = "place-category-heading";
    title.textContent = group.label;
    count.className = "place-category-count";
    count.textContent = `${places.length} shown`;
    cards.className = "place-card-grid";
    places.forEach((place) => cards.append(createPlaceCard(place)));
    heading.append(title, count);
    section.append(heading, cards);
    placesContainer.append(section);
  });

  loadMorePlacesButton.hidden = visiblePlaceCount >= filteredPlaces.length;
  refreshInteractiveMap();
}

async function discoverCityPlaces(city) {
  activePlaceController?.abort();
  const requestId = ++placeRequestId;
  const controller = new AbortController();
  activePlaceController = controller;
  discoveredPlaces = [];
  placeSearchArea = null;
  visiblePlaceCount = PLACES_PER_PAGE;
  placesContainer.replaceChildren();
  retryPlacesButton.hidden = true;
  loadMorePlacesButton.hidden = true;
  setPlacesStatus(
    `Searching Wikidata, Wikipedia and OpenStreetMap near ${city.name} using its selected coordinates…`,
    "loading",
  );

  try {
    const result = await discoverPlacesNearCity(city, { signal: controller.signal });
    if (requestId !== placeRequestId) {
      return [];
    }

    discoveredPlaces = result.places;
    placeSearchArea = result.searchArea;
    discoveredPlacesByCity.set(getCitySelectionKey(city), result.places);
    renderDiscoveredPlaces();
    const availableSources = Object.entries(result.sourceStatuses)
      .filter(([, source]) => source.status === "available")
      .map(([name, source]) => `${name === "Wikipedia" ? "Wikipedia geosearch" : name} (${source.count})`);
    const failedSources = Object.entries(result.sourceStatuses)
      .filter(([, source]) => source.status === "unavailable")
      .map(([, source]) => source.error);
    const sourceRadii = result.searchArea.sourceRadii;
    const openStreetMapArea = sourceRadii.openstreetmap === null
      ? "the matched boundary"
      : `up to ${sourceRadii.openstreetmap} km`;
    const radiusSummary = [
      `Wikidata up to ${sourceRadii.wikidata} km`,
      `OpenStreetMap ${openStreetMapArea}`,
      `Wikipedia up to ${sourceRadii.wikipedia} km`,
    ].join(", ");
    const boundaryDescription = result.searchArea.scope === "city_boundary"
      ? `OpenStreetMap used the matched ${result.searchArea.boundaryName} administrative boundary; Wikidata searched up to ${sourceRadii.wikidata} km and Wikipedia up to ${sourceRadii.wikipedia} km`
      : `using source-specific population-scaled radii (${radiusSummary})`;
    const sourceDescription = `Sources: ${availableSources.join(", ") || "none available"}.`;
    const boundaryWarning = result.searchArea.boundaryWarning
      ? " Boundary lookup was unavailable; radius fallback was used."
      : "";
    if (result.places.length === 0) {
      const failures = failedSources.length
        ? ` Some sources failed: ${failedSources.join(" ")}`
        : "";
      setPlacesStatus(
        `No qualifying place records were returned near ${city.name} ${boundaryDescription}. Coverage varies by source; this does not mean the area has no attractions. ${sourceDescription}${failures}${boundaryWarning}`,
        failedSources.length ? "error" : "empty",
      );
    } else {
      setPlacesStatus(
        `Found ${result.places.length} source-backed places near ${city.name} ${boundaryDescription}. Evidence rank is not a popularity rating. ${sourceDescription}${failedSources.length ? ` Some sources failed: ${failedSources.join(" ")}` : ""}${boundaryWarning}`,
        failedSources.length || boundaryWarning ? "warning" : "success",
      );
    }
    renderCustomPlaceResults();
    loadDiscoveredPlaceWeather(city);
    return result.places;
  } catch (error) {
    if (requestId !== placeRequestId || error.name === "AbortError") {
      return [];
    }

    setPlacesStatus(`All configured place sources failed: ${error.message}`, "error");
    retryPlacesButton.hidden = false;
    return [];
  } finally {
    if (requestId === placeRequestId) {
      activePlaceController = null;
    }
  }
}

function getWeatherLocations(places = discoveredPlaces.slice(0, visibleWeatherLocationCount)) {
  if (!selectedCity) {
    return [];
  }
  const locations = [{
    id: `city:${getCitySelectionKey(selectedCity)}`,
    name: selectedCity.name,
    kind: "city",
    latitude: selectedCity.latitude,
    longitude: selectedCity.longitude,
  }];

  places.forEach((place) => {
    locations.push({
      id: `place:${getPlaceKey(place)}`,
      name: place.name,
      kind: "place",
      category: place.category,
      latitude: place.latitude,
      longitude: place.longitude,
    });
  });

  selectedCustomPlaces.forEach((place, key) => {
    locations.push({
      id: `custom:${key}`,
      name: place.name,
      kind: "custom",
      category: place.category,
      latitude: place.latitude,
      longitude: place.longitude,
    });
  });
  return locations;
}

function updateWeatherStatusFromResults() {
  const total = weatherResults.length * selectedTravelDates.length;
  const counts = weatherResults.reduce((result, location) => {
    location.forecasts.forEach((forecast) => {
      result[forecast.status] = (result[forecast.status] || 0) + 1;
    });
    return result;
  }, {});
  const successCount = counts.success || 0;
  const unavailableCount = counts.unavailable || 0;
  const errorCount = counts.error || 0;
  retryWeatherButton.hidden = errorCount === 0;

  if (errorCount > 0) {
    setWeatherStatus(
      `Loaded ${successCount} of ${total} location/date forecasts. ${errorCount} location/date result(s) failed; retry to try them again.`,
      "error",
    );
  } else if (successCount === 0 && unavailableCount > 0) {
    setWeatherStatus(
      `No weather data is available for the selected dates. ${weatherResults.length} locations were checked.`,
      "empty",
    );
  } else if (unavailableCount > 0) {
    setWeatherStatus(
      `Loaded ${successCount} of ${total} location/date forecasts. ${unavailableCount} date result(s) are outside the available data range.`,
      "success",
    );
  } else {
    setWeatherStatus(
      `Loaded ${successCount} weather forecast(s) for ${weatherResults.length} location(s).`,
      "success",
    );
  }
  return errorCount;
}

function queueWeatherBatch(locations, options = {}) {
  const cityKey = selectedCity ? getCitySelectionKey(selectedCity) : "";
  const datesKey = selectedTravelDates.join("|");
  const scheduledRequest = weatherBatchQueue.catch(() => undefined).then(() => {
    if (
      !selectedCity
      || !selectedTravelDates.length
      || cityKey !== getCitySelectionKey(selectedCity)
      || datesKey !== selectedTravelDates.join("|")
    ) {
      return;
    }
    return loadWeatherBatch(locations, options);
  });
  weatherBatchQueue = scheduledRequest.catch(() => undefined);
  return scheduledRequest;
}

async function loadWeatherBatch(locations, { force = false, append = false } = {}) {
  if (!selectedCity || selectedTravelDates.length === 0 || locations.length === 0) {
    return;
  }

  activeWeatherController?.abort();
  const requestId = ++weatherRequestId;
  const cityKey = getCitySelectionKey(selectedCity);
  const dates = [...selectedTravelDates];
  const controller = new AbortController();
  activeWeatherController = controller;
  retryWeatherButton.hidden = true;
  if (!append) {
    weatherResults = [];
    weatherDashboard.replaceChildren();
    visibleWeatherLocationCount = Math.max(visibleWeatherLocationCount, 0);
  }
  loadMoreWeatherButton.hidden = true;
  datesSubmitButton.disabled = true;
  setWeatherStatus(
    `Loading weather for ${locations.length} location(s) and ${dates.length} selected date(s)…`,
    "loading",
  );

  try {
    const results = await fetchWeatherForLocations(locations, dates, {
      signal: controller.signal,
      force,
      onProgress: ({ completed, total }) => {
        if (requestId === weatherRequestId) {
          setWeatherStatus(
            `Loading weather for ${locations.length} location(s)… (${completed} of ${total} API request(s))`,
            "loading",
          );
        }
      },
    });
    if (
      requestId !== weatherRequestId
      || cityKey !== getCitySelectionKey(selectedCity)
      || dates.join("|") !== selectedTravelDates.join("|")
    ) {
      return;
    }

    if (append) {
      const currentIds = new Set(weatherResults.map((location) => location.id));
      weatherResults.push(...results.filter((location) => !currentIds.has(location.id)));
    } else {
      weatherResults = results;
    }
    weatherResultsByCity.set(cityKey, [...weatherResults]);
    renderWeatherDashboard();
    refreshInteractiveMap();
    renderCharts();
    const errorCount = updateWeatherStatusFromResults();
    announceDateMessage(
      errorCount > 0
        ? `${errorCount} location/date result(s) failed. Use Retry weather requests to try again.`
        : "Weather results are up to date for the selected travel dates.",
      errorCount > 0 ? "error" : "success",
    );
  } catch (error) {
    if (requestId !== weatherRequestId || error.name === "AbortError") {
      return;
    }
    if (append) {
      renderWeatherDashboard();
    }
    renderCharts();
    retryWeatherButton.hidden = false;
    setWeatherStatus(`Weather request failed: ${error.message}`, "error");
    announceDateMessage(`Weather request failed: ${error.message}`, "error");
  } finally {
    if (requestId === weatherRequestId) {
      activeWeatherController = null;
      datesSubmitButton.disabled = false;
    }
  }
}

function loadWeatherForCurrentTrip({ force = false } = {}) {
  if (!selectedCity || selectedTravelDates.length === 0) {
    return;
  }

  return queueWeatherBatch(getWeatherLocations(), { force });
}

function loadDiscoveredPlaceWeather(city) {
  if (
    !selectedCity
    || selectedTravelDates.length === 0
    || getCitySelectionKey(city) !== getCitySelectionKey(selectedCity)
  ) {
    return;
  }
  const placeLocations = getWeatherLocations()
    .filter((location) => location.kind === "place");
  if (placeLocations.length > 0) {
    void queueWeatherBatch(placeLocations, { append: true });
  }
}

function updateCustomPlaceControls() {
  const hasCity = Boolean(selectedCity);
  customLocation.disabled = !hasCity || isSearchingCustomPlaces;
  customPlaceSearchButton.disabled = !hasCity
    || isSearchingCustomPlaces
    || customLocation.value.trim().length < 3;
  customPlaceHelp.textContent = hasCity
    ? `Search OpenStreetMap for a named place within ${PLACE_SEARCH_RADIUS_KM} km of ${selectedCity.name}. Searches run only when submitted.`
    : "Choose a city to enable a name search against OpenStreetMap. Searches run only when submitted.";
}

function isPlaceAlreadyInPlan(place) {
  return discoveredPlaces.some((existing) => areSamePlace(existing, place))
    || [...selectedCustomPlaces.values()].some((existing) => areSamePlace(existing, place));
}

function renderCustomPlaceResults() {
  customPlaceResults.replaceChildren();
  if (customSearchCandidates.length > 0) {
    const heading = document.createElement("h3");
    heading.textContent = "Matching OpenStreetMap places";
    customPlaceResults.append(heading);
  }

  customSearchCandidates.forEach((place, index) => {
    const row = document.createElement("div");
    const addButton = document.createElement("button");
    const alreadyAdded = isPlaceAlreadyInPlan(place);

    row.className = "custom-place-result";
    row.append(createPlaceCard(place, { kind: "custom", mapLinked: false }));
    addButton.className = "secondary-button custom-place-add";
    addButton.type = "button";
    addButton.dataset.placeIndex = String(index);
    addButton.disabled = alreadyAdded;
    addButton.textContent = alreadyAdded ? "Already in the plan" : "Add location";
    addButton.setAttribute(
      "aria-label",
      alreadyAdded ? `${place.name} is already in the plan` : `Add ${place.name}`,
    );
    row.append(addButton);
    customPlaceResults.append(row);
  });
}

function renderSelectedCustomPlaces() {
  customPlacesList.replaceChildren();
  selectedCustomPlaces.forEach((place, key) => {
    const row = document.createElement("div");
    const removeButton = document.createElement("button");

    row.className = "custom-place-result";
    row.append(createPlaceCard(place, { kind: "custom" }));
    removeButton.className = "secondary-button remove-custom-place";
    removeButton.type = "button";
    removeButton.dataset.placeKey = key;
    removeButton.textContent = "Remove";
    removeButton.setAttribute("aria-label", `Remove ${place.name}`);
    row.append(removeButton);
    customPlacesList.append(row);
  });
  customPlacesSection.hidden = selectedCustomPlaces.size === 0;
  renderCustomPlaceResults();
  refreshInteractiveMap();
}

async function runCustomPlaceSearch(query) {
  if (!selectedCity) {
    setCustomPlaceStatus("Select a city before searching for custom locations.", "error");
    return;
  }

  const normalizedQuery = query.trim();
  if (normalizedQuery.length < 3) {
    customLocation.setCustomValidity("Enter at least three characters.");
    customLocation.reportValidity();
    return;
  }

  activeCustomSearchController?.abort();
  const requestId = ++customSearchRequestId;
  const controller = new AbortController();
  activeCustomSearchController = controller;
  isSearchingCustomPlaces = true;
  customSearchCandidates = [];
  renderCustomPlaceResults();
  updateCustomPlaceControls();
  setCustomPlaceStatus("Searching OpenStreetMap for matching named places…", "loading");

  try {
    const places = await searchCustomPlaces(normalizedQuery, selectedCity, {
      signal: controller.signal,
    });
    if (requestId !== customSearchRequestId) {
      return;
    }

    customSearchCandidates = places;
    renderCustomPlaceResults();
    if (places.length === 0) {
      setCustomPlaceStatus(
        "No matching named places were returned. Try another name; results depend on OpenStreetMap coverage.",
        "empty",
      );
    } else {
      setCustomPlaceStatus(
        `Found ${places.length} matching named ${places.length === 1 ? "place" : "places"}. Review the details before adding.`,
        "success",
      );
    }
  } catch (error) {
    if (requestId !== customSearchRequestId || error.name === "AbortError") {
      return;
    }

    const message = error.message.replace(/\.$/, "");
    setCustomPlaceStatus(`Custom-place search failed: ${message}. You can retry the search.`, "error");
  } finally {
    if (requestId === customSearchRequestId) {
      isSearchingCustomPlaces = false;
      activeCustomSearchController = null;
      updateCustomPlaceControls();
    }
  }
}

function updateCitySearchButton() {
  citySearchButton.disabled = citySearch.value.trim().length < 2 || isSearching;
}

function renderCitySuggestions(cities) {
  currentSuggestions = cities;
  cityResults.replaceChildren();

  const list = document.createElement("ul");
  list.className = "city-suggestion-list";
  list.setAttribute("aria-label", "City search suggestions");

  cities.forEach((city, index) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    const name = document.createElement("span");
    const detail = document.createElement("span");
    const administrativeLabels = [city.admin1, city.country].filter(Boolean);
    const populationLabel = city.population
      ? `Population ${new Intl.NumberFormat().format(city.population)}`
      : "";

    button.type = "button";
    button.className = "city-suggestion";
    button.dataset.cityIndex = String(index);
    button.setAttribute("aria-pressed", String(areSameCity(selectedCity, city)));
    button.setAttribute(
      "aria-label",
      `Select ${[city.name, ...administrativeLabels].join(", ")}`,
    );

    name.className = "city-suggestion-name";
    name.textContent = city.name;
    detail.className = "city-suggestion-detail";
    detail.textContent = [
      ...administrativeLabels,
      populationLabel,
    ].filter(Boolean).join(" · ") || "Administrative details not provided";

    button.append(name, detail);
    item.append(button);
    list.append(item);
  });

  cityResults.append(list);
  cityResults.setAttribute("aria-busy", "false");
  citySearch.setAttribute("aria-expanded", "true");
}

function renderSelectedCity(city, address = {}) {
  const administrativeFields = getAdministrativeFields(city, address);
  const valueOrUnavailable = (value) => value || "Not available";

  detailElements.city.textContent = valueOrUnavailable(city.name);
  detailElements.country.textContent = valueOrUnavailable(city.country);
  detailElements.state.textContent = valueOrUnavailable(administrativeFields.state);
  detailElements.district.textContent = valueOrUnavailable(administrativeFields.district);
  detailElements.subdistrict.textContent = valueOrUnavailable(administrativeFields.subdistrict);
  detailElements.coordinates.textContent = `${city.latitude.toFixed(5)}, ${city.longitude.toFixed(5)}`;
}

async function loadAdministrativeDetails(city, requestId, { force = false } = {}) {
  retryAdminButton.hidden = true;
  retryAdminButton.disabled = true;
  administrativeLookupFailed = false;
  renderSelectedCity(city);
  setCitySearchStatus(
    `Selected ${city.name}. Looking up additional administrative information…`,
    "loading",
  );

  try {
    const address = await reverseGeocodeAdministrativeDetails(city, { force });
    if (requestId !== selectionRequestId) {
      return;
    }

    renderSelectedCity(city, address);
    setCitySearchStatus(
      `${city.name} selected. Any administrative details not provided by the sources are shown as “Not available”.`,
      "success",
    );
  } catch (error) {
    if (requestId !== selectionRequestId) {
      return;
    }

    administrativeLookupFailed = true;
    renderSelectedCity(city);
    setCitySearchStatus(
      `${city.name} selected, but the OpenStreetMap administrative lookup failed: ${error.message}. Available geocoding details are retained; missing fields show “Not available”.`,
      "error",
    );
    retryAdminButton.hidden = false;
    retryAdminButton.disabled = false;
  }
}

async function selectCity(city) {
  if (areSameCity(selectedCity, city)) {
    if (administrativeLookupFailed) {
      await loadAdministrativeDetails(selectedCity, selectionRequestId, { force: true });
    } else {
      setCitySearchStatus(`${city.name} is already selected.`);
    }
    return;
  }

  if (selectedCity) {
    const previousCityKey = getCitySelectionKey(selectedCity);
    customPlacesByCity.set(previousCityKey, selectedCustomPlaces);
    discoveredPlacesByCity.set(previousCityKey, discoveredPlaces);
    weatherResultsByCity.set(previousCityKey, [...weatherResults]);
  }

  if (mapCityScope.value !== "all") {
    mapCityScope.value = "selected";
  }
  activePlaceController?.abort();
  activeWeatherController?.abort();
  weatherRequestId += 1;
  activeWeatherController = null;
  weatherResults = [];
  weatherDashboard.replaceChildren();
  refreshInteractiveMap();
  renderCharts();
  visibleWeatherLocationCount = 12;
  loadMoreWeatherButton.hidden = true;
  retryWeatherButton.hidden = true;
  datesSubmitButton.disabled = false;
  activeCustomSearchController?.abort();
  customSearchRequestId += 1;
  activeCustomSearchController = null;
  isSearchingCustomPlaces = false;
  customSearchCandidates = [];
  customPlaceResults.replaceChildren();
  setCustomPlaceStatus("Custom locations are optional. Search again for this city if needed.");

  selectedCity = city;
  selectedCustomPlaces = customPlacesByCity.get(getCitySelectionKey(city)) ?? new Map();
  selectionRequestId += 1;
  renderCitySuggestions(currentSuggestions);
  updateCustomPlaceControls();
  renderSelectedCustomPlaces();
  void discoverCityPlaces(city);
  refreshInteractiveMap();
  if (selectedTravelDates.length > 0) {
    setWeatherStatus(`Preparing weather for ${city.name} and its discovered places…`, "loading");
    void loadWeatherForCurrentTrip();
  } else {
    setWeatherStatus("Select travel dates to load weather for this city.");
  }
  await loadAdministrativeDetails(city, selectionRequestId);
  if (selectedTripCities.has(getCitySelectionKey(city))) {
    selectedTripCities.set(getCitySelectionKey(city), {
      ...city,
      state: detailElements.state.textContent === "Not available" ? "" : detailElements.state.textContent,
      district: detailElements.district.textContent === "Not available" ? "" : detailElements.district.textContent,
      subdistrict: detailElements.subdistrict.textContent === "Not available" ? "" : detailElements.subdistrict.textContent,
    });
    renderTripPlanCities();
  }
  renderTripPlanCities();
}

function invalidateWeatherForDateEdit() {
  selectedTravelDates = [];
  visibleWeatherLocationCount = 12;
  weatherRequestId += 1;
  activeWeatherController?.abort();
  activeWeatherController = null;
  weatherResults = [];
  weatherDashboard.replaceChildren();
  refreshInteractiveMap();
  renderCharts();
  loadMoreWeatherButton.hidden = true;
  retryWeatherButton.hidden = true;
  datesSubmitButton.disabled = false;
  setWeatherStatus("Travel dates changed. Review the dates to load updated weather.");
}

async function runCitySearch(query) {
  const trimmedQuery = query.trim();
  if (trimmedQuery.length < 2) {
    setCitySearchStatus("Enter at least two characters to search.");
    setCityResultsMessage("City search needs at least two characters.");
    return;
  }

  clearTimeout(searchTimer);
  activeSearchController?.abort();
  const requestId = ++searchRequestId;
  const controller = new AbortController();
  activeSearchController = controller;
  isSearching = true;
  updateCitySearchButton();
  setCitySearchStatus("Searching Open-Meteo city data…", "loading");
  setCityResultsMessage("Loading city suggestions…");
  cityResults.setAttribute("aria-busy", "true");

  try {
    const cities = await searchCities(trimmedQuery, controller.signal);
    if (requestId !== searchRequestId) {
      return;
    }

    if (cities.length === 0) {
      currentSuggestions = [];
      setCitySearchStatus("No matching cities found. Try a more specific name.", "empty");
      renderCitySuggestions([]);
      setCityResultsMessage("No matching cities were returned by Open-Meteo.");
      return;
    }

    renderCitySuggestions(cities);
    setCitySearchStatus(
      `Found ${cities.length} possible ${cities.length === 1 ? "city" : "cities"}. Select the correct match.`,
      "success",
    );
  } catch (error) {
    if (requestId !== searchRequestId || error.name === "AbortError") {
      return;
    }

    currentSuggestions = [];
    renderCitySuggestions([]);
    setCitySearchStatus(`City search failed: ${error.message}`, "error");
    setCityResultsMessage("Search failed. Check your connection and try again.");
  } finally {
    if (requestId === searchRequestId) {
      isSearching = false;
      activeSearchController = null;
      updateCitySearchButton();
    }
  }
}

function handleCitySearchInput() {
  citySearch.setCustomValidity("");
  clearTimeout(searchTimer);
  activeSearchController?.abort();
  activeSearchController = null;
  searchRequestId += 1;
  isSearching = false;
  currentSuggestions = [];
  updateCitySearchButton();

  const query = citySearch.value.trim();
  if (query.length < 2) {
    setCitySearchStatus("Enter at least two characters to search.");
    setCityResultsMessage("City search needs at least two characters.");
    return;
  }

  setCitySearchStatus("Searching will start after you finish typing…", "loading");
  setCityResultsMessage("Waiting for your search…");
  searchTimer = setTimeout(() => {
    runCitySearch(query);
  }, 350);
}

addCityToPlanButton.addEventListener("click", () => {
  if (!selectedCity) {
    setPlanStatus("Select a city before adding it to the trip.", "error");
    return;
  }
  const city = getCurrentCityWithAdminData(selectedCity);
  const key = getCitySelectionKey(city);
  if (selectedTripCities.has(key)) {
    setPlanStatus(`${city.name} is already in this trip.`, "error");
    return;
  }
  selectedTripCities.set(key, city);
  discoveredPlacesByCity.set(key, discoveredPlaces);
  customPlacesByCity.set(key, selectedCustomPlaces);
  weatherResultsByCity.set(key, [...weatherResults]);
  renderTripPlanCities();
  refreshInteractiveMap();
  setPlanStatus(`${city.name} added. You can select and add more cities before saving.`, "success");
});

tripPlanCities.addEventListener("click", (event) => {
  const removeButton = event.target.closest(".remove-trip-city");
  if (!removeButton) {
    return;
  }
  const city = selectedTripCities.get(removeButton.dataset.cityKey);
  selectedTripCities.delete(removeButton.dataset.cityKey);
  renderTripPlanCities();
  refreshInteractiveMap();
  setPlanStatus(`${city?.name || "City"} removed from this trip.`, "success");
});

savePlanForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void submitTravelPlan();
});

saveAsNewPlanButton.addEventListener("click", () => {
  void submitTravelPlan({ asNew: true });
});

retryDatabaseButton.addEventListener("click", () => {
  void initializePlanStorage();
});

savedPlansList.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-plan-action]");
  if (!button) {
    return;
  }
  const { planAction, planId } = button.dataset;
  if (planAction === "load") {
    await loadSavedTravelPlan(planId);
    return;
  }
  if (planAction === "delete") {
    button.disabled = true;
    try {
      const deleted = await deleteTravelPlan(planId);
      if (!deleted) {
        setPlanStatus("That plan had already been deleted.", "error");
      } else {
        if (editingPlanId === planId) {
          editingPlanId = null;
        }
        setPlanStatus("Saved plan deleted from this browser.", "success");
      }
      renderTripPlanCities();
      await refreshSavedPlans();
    } catch (error) {
      button.disabled = false;
      setPlanStatus(`Could not delete saved plan: ${error.message}`, "error");
    }
  }
});

document.querySelector("#addDateBtn").addEventListener("click", () => {
  const row = createDateRow(nextDateId++);
  datesContainer.append(row);
  updateRemoveButtons();
  updateDateValidity();
  row.querySelector("input").focus();
  announceDateMessage("");
  invalidateWeatherForDateEdit();
});

datesContainer.addEventListener("input", (event) => {
  if (event.target.matches(".date-input")) {
    updateDateValidity();
    announceDateMessage("Review the updated dates and submit to load weather.");
    invalidateWeatherForDateEdit();
  }
});

datesContainer.addEventListener("change", (event) => {
  if (event.target.matches(".date-input")) {
    updateDateValidity();
    announceDateMessage("Review the updated dates and submit to load weather.");
    invalidateWeatherForDateEdit();
  }
});

datesContainer.addEventListener("click", (event) => {
  const removeButton = event.target.closest(".remove-date");
  if (!removeButton || removeButton.disabled) {
    return;
  }

  const row = removeButton.closest(".date-row");
  const focusTarget = row.previousElementSibling?.querySelector("input")
    ?? row.nextElementSibling?.querySelector("input");
  row.remove();
  updateRemoveButtons();
  updateDateValidity();
  focusTarget?.focus();
  announceDateMessage("Review the updated dates and submit to load weather.");
  invalidateWeatherForDateEdit();
});

datesForm.addEventListener("submit", (event) => {
  event.preventDefault();
  hasSubmittedDates = true;
  updateDateValidity();

  if (!datesForm.reportValidity()) {
    const inputs = [...datesContainer.querySelectorAll(".date-input")];
    const hasDuplicate = getDuplicateValues(inputs.map((input) => input.value)).size > 0;
    const message = hasDuplicate
      ? "Choose each travel date only once."
      : "Complete all required travel dates before continuing.";
    announceDateMessage(message, "error");
    return;
  }

  selectedTravelDates = [...datesContainer.querySelectorAll(".date-input")]
    .map((input) => input.value);
  if (!selectedCity) {
    announceDateMessage("Travel dates are valid. Select a city to load weather.", "success");
    setWeatherStatus("Select a city to load weather for your travel dates.");
    return;
  }

  announceDateMessage("Travel dates are valid. Loading real weather forecasts…", "loading");
  void loadWeatherForCurrentTrip();
});

citySearch.addEventListener("input", handleCitySearchInput);

citySearch.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") {
    const firstSuggestion = cityResults.querySelector(".city-suggestion");
    if (firstSuggestion) {
      event.preventDefault();
      firstSuggestion.focus();
    }
  }
});

citySearchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (citySearch.value.trim().length < 2) {
    citySearch.setCustomValidity("Enter at least two characters to search.");
    citySearch.reportValidity();
    return;
  }

  citySearch.setCustomValidity("");
  runCitySearch(citySearch.value);
});

cityResults.addEventListener("click", (event) => {
  const suggestion = event.target.closest(".city-suggestion");
  if (!suggestion) {
    return;
  }

  const city = currentSuggestions[Number(suggestion.dataset.cityIndex)];
  if (city) {
    selectCity(city);
  }
});

retryAdminButton.addEventListener("click", () => {
  if (selectedCity) {
    loadAdministrativeDetails(selectedCity, selectionRequestId, { force: true });
  }
});

loadMorePlacesButton.addEventListener("click", () => {
  visiblePlaceCount += PLACES_PER_PAGE;
  renderDiscoveredPlaces();
});

placeSortSelect.addEventListener("change", () => {
  visiblePlaceCount = PLACES_PER_PAGE;
  renderDiscoveredPlaces();
});

retryPlacesButton.addEventListener("click", () => {
  if (selectedCity) {
    void discoverCityPlaces(selectedCity);
  }
});

loadMoreWeatherButton.addEventListener("click", () => {
  const firstNewPlaceIndex = visibleWeatherLocationCount;
  visibleWeatherLocationCount += 12;
  const newPlaces = discoveredPlaces.slice(firstNewPlaceIndex, visibleWeatherLocationCount);
  const newWeatherLocations = getWeatherLocations(newPlaces)
    .filter((location) => location.kind === "place");
  if (newWeatherLocations.length > 0) {
    void queueWeatherBatch(newWeatherLocations, { append: true });
  } else {
    renderWeatherDashboard();
  }
});

chartSourceSelect.addEventListener("change", renderCharts);

function focusMapLocation(locationId) {
  if (mapController.focus(locationId)) {
    return;
  }
  mapCityScope.value = "selected";
  refreshInteractiveMap();
  mapController.focus(locationId);
}

mapCityScope.addEventListener("change", refreshInteractiveMap);
mapCategoryFilter.addEventListener("change", () => {
  activePlaceCategoryFilter = mapCategoryFilter.value;
  visiblePlaceCount = PLACES_PER_PAGE;
  renderDiscoveredPlaces();
});

function handlePlaceMapFocus(event) {
  const button = event.target.closest(".place-map-focus");
  if (button) {
    focusMapLocation(button.dataset.mapLocationId);
  }
}

placesContainer.addEventListener("click", handlePlaceMapFocus);
customPlacesList.addEventListener("click", handlePlaceMapFocus);

retryWeatherButton.addEventListener("click", () => {
  void loadWeatherForCurrentTrip({ force: true });
});

function addSelectedCustomPlace(place) {
  selectedCustomPlaces.set(getPlaceKey(place), place);
  if (selectedCity) {
    customPlacesByCity.set(getCitySelectionKey(selectedCity), selectedCustomPlaces);
  }
  renderSelectedCustomPlaces();
  setCustomPlaceStatus(`${place.name} added to your custom locations.`, "success");
  if (selectedTravelDates.length > 0) {
    void loadWeatherForCurrentTrip();
  }
}

customLocation.addEventListener("input", () => {
  customLocation.setCustomValidity("");
  customSearchCandidates = [];
  customPlaceResults.replaceChildren();
  setCustomPlaceStatus(
    customLocation.value.trim()
      ? "Submit the search to look for matching OpenStreetMap places."
      : "Custom locations are optional. Search only if you want to add one.",
  );
  updateCustomPlaceControls();
});

customPlaceSearchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void runCustomPlaceSearch(customLocation.value);
});

customPlaceResults.addEventListener("click", (event) => {
  const addButton = event.target.closest(".custom-place-add");
  if (!addButton || addButton.disabled || !selectedCity) {
    return;
  }

  const place = customSearchCandidates[Number(addButton.dataset.placeIndex)];
  if (!place || isPlaceAlreadyInPlan(place)) {
    return;
  }

  addSelectedCustomPlace(place);
});

customPlacesList.addEventListener("click", (event) => {
  const removeButton = event.target.closest(".remove-custom-place");
  if (!removeButton) {
    return;
  }

  selectedCustomPlaces.delete(removeButton.dataset.placeKey);
  if (selectedCity) {
    customPlacesByCity.set(getCitySelectionKey(selectedCity), selectedCustomPlaces);
  }
  renderSelectedCustomPlaces();
  setCustomPlaceStatus("Custom location removed from your plan.", "success");
  if (selectedTravelDates.length > 0) {
    void loadWeatherForCurrentTrip();
  }
});

updateDateValidity();
updateCitySearchButton();
updateCustomPlaceControls();
renderTripPlanCities();
setCityResultsMessage("Enter a city name to search.");
mapController = createMapController({
  mapElement,
  statusElement: mapStatus,
  locationsElement: mapLocationsList,
  previousPageButton: previousMapLocationsButton,
  nextPageButton: nextMapLocationsButton,
  pageStatusElement: mapLocationPageStatus,
  onMarkerSelect: selectMapLocation,
  onNavigate: navigateToMapLocation,
});
refreshInteractiveMap();
void initializePlanStorage();
