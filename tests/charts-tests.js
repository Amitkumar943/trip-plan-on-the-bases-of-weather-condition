import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSavedSnapshotChartLocations,
  buildWeatherChartModels,
} from "../js/charts.js";

test("chart models compare actual location measurements across selected dates", () => {
  const locations = [
    {
      name: "Bengaluru",
      forecasts: [
        {
          date: "2026-12-19",
          status: "success",
          temperatureMax: 28,
          temperatureMin: 19,
          precipitationSum: 1.2,
          humidityMean: 68,
          windSpeedMax: 12,
        },
        {
          date: "2026-12-20",
          status: "success",
          temperatureMax: 29,
          temperatureMin: 20,
          precipitationSum: 0,
          humidityMean: 65,
          windSpeedMax: 14,
        },
      ],
    },
    {
      name: "London",
      forecasts: [
        {
          date: "2026-12-19",
          status: "success",
          temperatureMax: 9,
          temperatureMin: 4,
          precipitationSum: 3.4,
          humidityMean: 82,
          windSpeedMax: 21,
        },
      ],
    },
  ];

  const models = buildWeatherChartModels(locations, ["2026-12-19", "2026-12-20"]);
  const temperature = models.find((model) => model.key === "temperature");
  const rainfall = models.find((model) => model.key === "precipitation");

  assert.deepEqual(temperature.labels, ["2026-12-19", "2026-12-20"]);
  assert.deepEqual(temperature.datasets[0].data, [28, 29]);
  assert.deepEqual(temperature.datasets[1].data, [19, 20]);
  assert.deepEqual(rainfall.datasets.find((dataset) => dataset.label === "London").data, [3.4, null]);
  assert.equal(models.find((model) => model.key === "humidity").unit, "%");
  assert.equal(models.find((model) => model.key === "wind").unit, "km/h");
});

test("missing variables remain null and datasets with no real values are omitted", () => {
  const models = buildWeatherChartModels([
    {
      name: "Mysuru",
      forecasts: [
        {
          date: "2026-12-19",
          status: "success",
          temperatureMax: 27,
          temperatureMin: null,
          precipitationSum: null,
          humidityMean: null,
          windSpeedMax: null,
        },
        { date: "2026-12-20", status: "unavailable" },
      ],
    },
  ], ["2026-12-19", "2026-12-20"]);

  const temperature = models.find((model) => model.key === "temperature");
  assert.deepEqual(temperature.datasets.map((dataset) => dataset.label), ["Mysuru · maximum"]);
  assert.deepEqual(temperature.datasets[0].data, [27, null]);
  assert.equal(models.find((model) => model.key === "precipitation").datasets.length, 0);
  assert.equal(models.find((model) => model.key === "humidity").datasets.length, 0);
  assert.equal(models.find((model) => model.key === "wind").datasets.length, 0);
});

test("unsuccessful forecasts do not produce chart models", () => {
  assert.deepEqual(buildWeatherChartModels([
    {
      name: "Ballari",
      forecasts: [
        { date: "2026-12-19", status: "error", message: "Unavailable" },
        { date: "2026-12-20", status: "unavailable" },
      ],
    },
  ], ["2026-12-19", "2026-12-20"]), []);
});

test("saved weather snapshots are projected separately with their plan dates", () => {
  const retrievedAt = "2026-12-18T10:00:00.000Z";
  const snapshotData = buildSavedSnapshotChartLocations({
    dates: ["2026-12-19"],
    cities: [{
      key: "city:blr",
      name: "Bengaluru",
      locations: [
        {
          id: "city:blr",
          kind: "city",
          name: "Bengaluru",
          weather: [{
            date: "2026-12-19",
            status: "success",
            retrievedAt,
            temperatureMax: 28,
          }],
        },
        {
          id: "place:1",
          kind: "place",
          name: "Lalbagh",
          weather: [{
            date: "2026-12-19",
            status: "success",
            retrievedAt,
            temperatureMax: 27,
          }],
        },
      ],
    }],
  });

  assert.deepEqual(snapshotData.dates, ["2026-12-19"]);
  assert.equal(snapshotData.locations[0].name, "Bengaluru");
  assert.equal(snapshotData.locations[1].name, "Bengaluru · Lalbagh");
  assert.equal(snapshotData.locations[1].forecasts[0].retrievedAt, retrievedAt);
  assert.equal(snapshotData.locations[1].forecasts[0].snapshot, true);
});

test("chart renderer exposes an honest empty state when weather is absent", async () => {
  const { renderWeatherCharts } = await import("../js/charts.js");
  const container = {
    children: [],
    replaceChildren() { this.children = []; },
    append(...items) { this.children.push(...items); },
  };
  const status = { dataset: {}, textContent: "" };

  renderWeatherCharts({
    container,
    status,
    locations: [{ name: "Delhi", forecasts: [{ date: "2026-12-19", status: "error" }] }],
    dates: ["2026-12-19"],
    sourceLabel: "Current live weather",
  });

  assert.equal(container.children.length, 0);
  assert.equal(status.dataset.state, "empty");
  assert.match(status.textContent, /No successful weather records/);
});

test("chart renderer makes charts only for metrics with actual values", async () => {
  const { renderWeatherCharts } = await import("../js/charts.js");
  const originalDocument = globalThis.document;
  const originalChart = globalThis.Chart;
  class Element {
    constructor(tagName) {
      this.tagName = tagName;
      this.children = [];
      this.dataset = {};
    }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    setAttribute() {}
  }
  class Chart {
    static instances = [];
    constructor(element, config) {
      this.element = element;
      this.config = config;
      Chart.instances.push(this);
    }
    destroy() {}
  }
  const container = new Element("div");
  const status = new Element("div");
  globalThis.document = { createElement: (tagName) => new Element(tagName) };
  globalThis.Chart = Chart;

  try {
    renderWeatherCharts({
      container,
      status,
      locations: [{
        name: "Bengaluru",
        forecasts: [{
          date: "2026-12-19",
          status: "success",
          temperatureMax: 28,
          temperatureMin: null,
          precipitationSum: null,
          humidityMean: 68,
          windSpeedMax: null,
        }],
      }],
      dates: ["2026-12-19"],
      sourceLabel: "Saved snapshot · example plan",
    });

    assert.equal(status.dataset.state, "success");
    assert.equal(container.children.length, 4);
    assert.equal(Chart.instances.length, 2);
    assert.deepEqual(Chart.instances[0].config.data.labels, ["Dec 19, 2026"]);
    assert.equal(Chart.instances[0].config.data.datasets[0].data[0], 28);
    assert.match(container.children[1].children[2].textContent, /No daily precipitation data/);
    assert.match(status.textContent, /Saved snapshot/);
  } finally {
    globalThis.document = originalDocument;
    globalThis.Chart = originalChart;
  }
});
