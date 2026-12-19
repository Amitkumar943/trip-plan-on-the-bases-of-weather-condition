const CHART_DEFINITIONS = [
  {
    key: "temperature",
    title: "Daily maximum and minimum temperature",
    type: "line",
    unit: "°C",
    series: [
      { key: "temperatureMax", label: "Maximum" },
      { key: "temperatureMin", label: "Minimum", dash: [5, 4] },
    ],
  },
  {
    key: "precipitation",
    title: "Daily precipitation",
    type: "bar",
    unit: "mm",
    series: [{ key: "precipitationSum", label: "Precipitation" }],
  },
  {
    key: "humidity",
    title: "Average humidity",
    type: "line",
    unit: "%",
    series: [{ key: "humidityMean", label: "Humidity" }],
  },
  {
    key: "wind",
    title: "Maximum wind speed",
    type: "line",
    unit: "km/h",
    series: [{ key: "windSpeedMax", label: "Wind speed" }],
  },
];

const COLORS = [
  "#3478b8",
  "#e27b58",
  "#42a28a",
  "#8b70c2",
  "#d1a13d",
  "#4d9baa",
  "#cc6688",
  "#75879a",
  "#6e9a43",
  "#b07142",
  "#6573c3",
  "#4b8c68",
];

let chartInstances = [];

function getColor(index) {
  if (index < COLORS.length) {
    return COLORS[index];
  }
  return `hsl(${(index * 137.508) % 360} 48% 48%)`;
}

function getForecastForDate(location, date) {
  return location.forecasts?.find((forecast) => forecast.date === date) ?? null;
}

function buildDatasets(definition, locations, dates) {
  const datasets = [];
  locations.forEach((location, locationIndex) => {
    definition.series.forEach((series) => {
      const values = dates.map((date) => {
        const forecast = getForecastForDate(location, date);
        const value = forecast?.status === "success" ? forecast[series.key] : null;
        return Number.isFinite(value) ? value : null;
      });
      if (!values.some(Number.isFinite)) {
        return;
      }

      const color = getColor(locationIndex);
      datasets.push({
        label: definition.series.length > 1
          ? `${location.name} · ${series.label.toLowerCase()}`
          : location.name,
        data: values,
        borderColor: color,
        backgroundColor: definition.type === "bar" ? `${color}bb` : color,
        borderDash: series.dash || [],
        borderWidth: 2,
        pointRadius: 2,
        pointHoverRadius: 5,
        tension: 0.25,
        spanGaps: false,
        ...(definition.type === "bar" ? { maxBarThickness: 30 } : {}),
      });
    });
  });
  return datasets;
}

export function buildWeatherChartModels(locations, dates) {
  if (!Array.isArray(locations) || !Array.isArray(dates)) {
    throw new TypeError("Weather chart locations and dates must be arrays.");
  }
  const successfulRecords = locations.some((location) =>
    dates.some((date) => getForecastForDate(location, date)?.status === "success"),
  );
  if (!successfulRecords) {
    return [];
  }

  return CHART_DEFINITIONS.map((definition) => ({
    ...definition,
    labels: [...dates],
    datasets: buildDatasets(definition, locations, dates),
  }));
}

export function buildSavedSnapshotChartLocations(plan) {
  if (!plan || !Array.isArray(plan.cities)) {
    throw new TypeError("A saved travel plan is required to chart weather snapshots.");
  }
  return {
    dates: [...plan.dates],
    locations: plan.cities.flatMap((city) => city.locations.map((location) => ({
      id: `${city.key}:${location.id}`,
      name: location.kind === "city" ? city.name : `${city.name} · ${location.name}`,
      kind: location.kind,
      category: location.category,
      forecasts: location.weather.map((snapshot) => ({
        ...snapshot,
        snapshot: true,
      })),
    }))),
  };
}

function createEmptyState(message) {
  const empty = document.createElement("p");
  empty.className = "chart-empty";
  empty.textContent = message;
  return empty;
}

function createChartCard(model, sourceLabel) {
  const card = document.createElement("article");
  const heading = document.createElement("h3");
  const source = document.createElement("p");
  card.className = "chart-card";
  heading.className = "chart-card-title";
  heading.textContent = model.title;
  source.className = "chart-source-caption";
  source.textContent = sourceLabel;
  card.append(heading, source);

  if (model.datasets.length === 0) {
    card.append(createEmptyState(`No ${model.title.toLowerCase()} data is available for these locations and dates.`));
    return card;
  }

  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `${model.title}, values in ${model.unit}`);
  card.append(canvas);
  return { card, canvas };
}

function createChartOptions(model) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: {
        position: "bottom",
        labels: { boxWidth: 10, boxHeight: 10, padding: 12, usePointStyle: true },
      },
      tooltip: {
        callbacks: {
          label(context) {
            const value = context.parsed.y;
            return `${context.dataset.label}: ${Number.isFinite(value) ? value.toFixed(1) : "Not available"} ${model.unit}`;
          },
        },
      },
    },
    scales: {
      x: {
        title: { display: true, text: "Selected travel date" },
        grid: { display: false },
      },
      y: {
        beginAtZero: model.key !== "temperature",
        title: { display: true, text: model.unit },
        ticks: {
          callback(value) {
            return `${value} ${model.unit}`;
          },
        },
      },
    },
  };
}

function formatDateLabel(date) {
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(parsed.getTime())
    ? date
    : new Intl.DateTimeFormat(undefined, {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(parsed);
}

export function renderWeatherCharts({
  container,
  status,
  locations,
  dates,
  sourceLabel,
}) {
  chartInstances.forEach((chart) => chart.destroy());
  chartInstances = [];
  container.replaceChildren();

  const successfulCount = (locations || []).reduce(
    (count, location) => count + (location.forecasts || []).filter(
      (forecast) => dates?.includes(forecast.date) && forecast.status === "success",
    ).length,
    0,
  );
  if (!successfulCount) {
    status.textContent = "No successful weather records are available for this chart selection. Charts appear when real weather data has loaded.";
    status.dataset.state = "empty";
    return;
  }

  const ChartConstructor = globalThis.Chart;
  if (typeof ChartConstructor !== "function") {
    status.textContent = "The chart library could not be loaded. Check your connection and reload the page to try again.";
    status.dataset.state = "error";
    return;
  }

  const models = buildWeatherChartModels(locations, dates);
  if (!models.length) {
    status.textContent = "No weather records are available for the selected dates.";
    status.dataset.state = "empty";
    return;
  }

  status.textContent = `${sourceLabel}. Missing measurements are left blank; no values are estimated.`;
  status.dataset.state = "success";
  const chartElements = [];
  models.forEach((model) => {
    const result = createChartCard(model, sourceLabel);
    if (result.canvas) {
      container.append(result.card);
      chartElements.push({ ...result, model });
    } else {
      container.append(result);
    }
  });

  try {
    chartElements.forEach(({ canvas, model }) => {
      const chart = new ChartConstructor(canvas, {
        type: model.type,
        data: {
          labels: model.labels.map(formatDateLabel),
          datasets: model.datasets,
        },
        options: createChartOptions(model),
      });
      chartInstances.push(chart);
    });
  } catch (error) {
    chartInstances.forEach((chart) => chart.destroy());
    chartInstances = [];
    container.replaceChildren();
    status.textContent = `Charts could not be rendered: ${error.message}`;
    status.dataset.state = "error";
  }
}
