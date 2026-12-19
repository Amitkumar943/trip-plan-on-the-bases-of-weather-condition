import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  createMapController,
  filterMapLocations,
  getMapLocationId,
  isValidCoordinate,
  normalizeMapLocations,
} from "../js/map.js";

const originalDocument = globalThis.document;

afterEach(() => {
  globalThis.document = originalDocument;
});

function createMapGroups() {
  return [
    {
      key: "city-a",
      city: {
        id: "geo-a",
        cityKey: "city-a",
        name: "City A",
        country: "Country A",
        latitude: 10,
        longitude: 20,
        weatherId: "city:city-a",
      },
      places: [
        {
          id: "place:node/1",
          kind: "place",
          name: "City A Museum",
          category: "Museums",
          address: "Museum Road",
          latitude: 10.1,
          longitude: 20.1,
          osmType: "node",
          osmId: 1,
          weatherId: "place:node/1",
        },
        {
          id: "place:node/2",
          kind: "place",
          name: "Duplicate coordinate",
          category: "Museums",
          latitude: 10.1,
          longitude: 20.1,
          osmType: "node",
          osmId: 2,
          weatherId: "place:node/2",
        },
        {
          id: "place:node/3",
          kind: "place",
          name: "Invalid coordinate",
          category: "Historical",
          latitude: 91,
          longitude: 20,
        },
      ],
      customPlaces: [
        {
          id: "custom:way/4",
          kind: "custom",
          name: "Custom Garden",
          category: "Parks and gardens",
          latitude: 10.2,
          longitude: 20.2,
          osmType: "way",
          osmId: 4,
          weatherId: "custom:way/4",
        },
      ],
      weather: [
        {
          id: "city:city-a",
          forecasts: [{
            date: "2026-12-19",
            status: "success",
            condition: "Clear sky",
            temperatureMax: 28,
          }],
        },
        {
          id: "place:node/1",
          forecasts: [{
            date: "2026-12-19",
            status: "success",
            condition: "Partly cloudy",
            temperatureMax: 26,
          }],
        },
      ],
    },
    {
      key: "city-b",
      city: {
        id: "geo-b",
        cityKey: "city-b",
        name: "City B",
        country: "Country B",
        latitude: 40,
        longitude: 50,
        weatherId: "city:city-b",
      },
      places: [],
      customPlaces: [],
      weather: [],
    },
  ];
}

test("coordinates are validated at geographic boundaries", () => {
  assert.equal(isValidCoordinate(-90, -180), true);
  assert.equal(isValidCoordinate(90, 180), true);
  assert.equal(isValidCoordinate(90.01, 0), false);
  assert.equal(isValidCoordinate(0, -180.01), false);
  assert.equal(isValidCoordinate(Number.NaN, 0), false);
});

test("map normalization creates city, place and custom markers and removes duplicates", () => {
  const { locations, invalidCount, duplicateCount } = normalizeMapLocations(createMapGroups());

  assert.deepEqual(locations.map((location) => location.name), [
    "City A",
    "City A Museum",
    "Custom Garden",
    "City B",
  ]);
  assert.equal(locations[1].weather[0].temperatureMax, 26);
  assert.equal(locations[2].kind, "custom");
  assert.equal(invalidCount, 1);
  assert.equal(duplicateCount, 1);
  assert.equal(getMapLocationId(locations[1]), "osm:node:1");
});

test("category and city filters keep markers scoped and retain the city anchor", () => {
  const { locations } = normalizeMapLocations(createMapGroups());
  const museumView = filterMapLocations(locations, {
    cityKey: "city-a",
    category: "Museums",
  });
  assert.deepEqual(museumView.map((location) => location.name), ["City A", "City A Museum"]);

  const switchedCityView = filterMapLocations(locations, { cityKey: "city-b" });
  assert.deepEqual(switchedCityView.map((location) => location.name), ["City B"]);
});

class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.listeners = new Map();
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) {
    this.listeners.set(name, callback);
  }
  removeEventListener(name) { this.listeners.delete(name); }
  click() { this.listeners.get("click")?.({ target: this, currentTarget: this }); }
  focus() {}
  scrollIntoView() {}
}

function createFakeLeaflet() {
  const map = {
    zoom: 2,
    views: [],
    fitCalls: [],
    setView(coordinates, zoom) {
      this.views.push({ coordinates, zoom });
      this.zoom = zoom;
      return this;
    },
    getZoom() { return this.zoom; },
    fitBounds(bounds, options) { this.fitCalls.push({ bounds, options }); },
    invalidateSize() {},
    remove() {},
  };
  const layer = {
    markers: [],
    addTo() { return this; },
    clearLayers() { this.markers = []; },
  };
  const tile = {
    listeners: new Map(),
    addTo() { return this; },
    on(name, callback) { this.listeners.set(name, callback); },
    off() {},
  };
  const markers = [];
  return {
    markers,
    tile,
    map() { return map; },
    layerGroup() { return layer; },
    tileLayer() { return tile; },
    circleMarker(coordinates, style) {
      const marker = {
        coordinates,
        style,
        listeners: new Map(),
        addTo(target) { target.markers.push(this); return this; },
        bindPopup(content) { this.popup = content; return this; },
        on(name, callback) { this.listeners.set(name, callback); return this; },
        openPopup() { this.popupOpened = true; },
        getLatLng() { return { lat: coordinates[0], lng: coordinates[1] }; },
        fire(name) { this.listeners.get(name)?.(); },
      };
      markers.push(marker);
      return marker;
    },
    latLngBounds(coordinates) {
      return { coordinates, isValid: () => coordinates.length > 0 };
    },
  };
}

test("map controller synchronizes markers, location cards, city switching and popup actions", () => {
  globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };
  const leaflet = createFakeLeaflet();
  const statusElement = new FakeElement();
  const locationsElement = new FakeElement();
  const selected = [];
  const navigated = [];
  const map = createMapController({
    mapElement: new FakeElement("map"),
    statusElement,
    locationsElement,
    leaflet,
    onMarkerSelect: (location) => selected.push(location.name),
    onNavigate: (location) => navigated.push(location.name),
  });
  const groups = createMapGroups();

  map.update(groups, { cityKey: "city-a" });
  assert.equal(locationsElement.children.length, 3);
  assert.equal(leaflet.markers.filter((marker) => marker.coordinates[0] === 40).length, 0);

  const museumMarker = leaflet.markers.find((marker) => marker.coordinates[0] === 10.1);
  museumMarker.fire("click");
  assert.deepEqual(selected, ["City A Museum"]);
  const museumCard = locationsElement.children.find(
    (card) => card.dataset.mapLocationId === "osm:node:1",
  );
  assert.equal(museumCard.attributes["aria-pressed"], "true");
  museumCard.click();
  assert.equal(museumMarker.popupOpened, true);

  const navigationButton = museumMarker.popup.children.find(
    (child) => child.className === "map-popup-navigation",
  );
  navigationButton.click();
  assert.deepEqual(navigated, ["City A Museum"]);

  map.update(groups, { cityKey: "city-b" });
  assert.equal(locationsElement.children.length, 1);
  assert.equal(locationsElement.children[0].dataset.mapLocationId, "city:city-b");
  assert.equal(statusElement.dataset.state, "success");
  map.destroy();
});

test("map controller reports tile errors while keeping valid locations usable", () => {
  globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };
  const leaflet = createFakeLeaflet();
  const statusElement = new FakeElement();
  const map = createMapController({
    mapElement: new FakeElement("map"),
    statusElement,
    locationsElement: new FakeElement(),
    leaflet,
  });
  map.update([createMapGroups()[1]], { cityKey: "city-b" });
  leaflet.tile.listeners.get("tileerror")();
  assert.equal(statusElement.dataset.state, "error");
  assert.match(statusElement.textContent, /map tiles could not be loaded/i);
  map.destroy();
});

test("map location cards paginate and marker selection reveals its matching card", () => {
  globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };
  const leaflet = createFakeLeaflet();
  const statusElement = new FakeElement();
  const locationsElement = new FakeElement();
  const previousPageButton = new FakeElement("button");
  const nextPageButton = new FakeElement("button");
  const pageStatusElement = new FakeElement("p");
  const city = createMapGroups()[0];
  city.places = Array.from({ length: 60 }, (_, index) => ({
    id: `place:node/${index + 10}`,
    kind: "place",
    name: `Museum ${index + 1}`,
    category: "Museums",
    latitude: 10.1 + (index * 0.001),
    longitude: 20.1 + (index * 0.001),
    osmType: "node",
    osmId: index + 10,
  }));
  city.customPlaces = [];
  const map = createMapController({
    mapElement: new FakeElement("map"),
    statusElement,
    locationsElement,
    previousPageButton,
    nextPageButton,
    pageStatusElement,
    leaflet,
  });

  map.update([city], { cityKey: "city-a" });
  assert.equal(locationsElement.children.length, 50);
  assert.equal(pageStatusElement.textContent, "Showing locations 1-50 of 61.");
  assert.equal(previousPageButton.hidden, true);
  assert.equal(nextPageButton.hidden, false);

  const lastMarker = leaflet.markers.find((marker) => marker.coordinates[0] > 10.158);
  lastMarker.fire("click");
  assert.equal(pageStatusElement.textContent, "Showing locations 51-61 of 61.");
  const selectedCard = locationsElement.children.find(
    (card) => card.dataset.mapLocationId === "osm:node:69",
  );
  assert.ok(selectedCard);
  assert.equal(selectedCard.attributes["aria-pressed"], "true");

  previousPageButton.click();
  assert.equal(locationsElement.children.length, 50);
  assert.equal(pageStatusElement.textContent, "Showing locations 1-50 of 61.");
  nextPageButton.click();
  assert.equal(locationsElement.children.length, 11);
  assert.equal(pageStatusElement.textContent, "Showing locations 51-61 of 61.");
  assert.equal(previousPageButton.hidden, false);
  assert.equal(nextPageButton.hidden, true);
  map.destroy();
});
