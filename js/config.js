export const PLACE_SEARCH_RADIUS_KM = 8;
export const MAX_PLACE_SEARCH_RADIUS_KM = 20;
export const MAX_WIKIDATA_SEARCH_RADIUS_KM = 15;
export const MAX_OVERPASS_SEARCH_RADIUS_KM = 12;
export const WIKIPEDIA_SEARCH_RADIUS_KM = 10;

export function getFallbackPlaceSearchRadiusKm(city) {
  const population = Number.isFinite(city?.population) ? city.population : 0;
  if (population >= 5_000_000) {
    return Math.min(20, MAX_PLACE_SEARCH_RADIUS_KM);
  }
  if (population >= 1_000_000) {
    return Math.min(15, MAX_PLACE_SEARCH_RADIUS_KM);
  }
  if (population >= 250_000) {
    return Math.min(12, MAX_PLACE_SEARCH_RADIUS_KM);
  }
  if (population >= 50_000) {
    return Math.min(10, MAX_PLACE_SEARCH_RADIUS_KM);
  }
  return Math.min(PLACE_SEARCH_RADIUS_KM, MAX_PLACE_SEARCH_RADIUS_KM);
}

export function getOverpassSearchRadiusKm(city) {
  return Math.min(getFallbackPlaceSearchRadiusKm(city), MAX_OVERPASS_SEARCH_RADIUS_KM);
}

export function getWikidataSearchRadiusKm(city) {
  return Math.min(getFallbackPlaceSearchRadiusKm(city), MAX_WIKIDATA_SEARCH_RADIUS_KM);
}

export const OVERPASS_ENDPOINTS_BY_REGION = {
  europe: {
    name: "Dresel Systems Europe",
    url: "https://ovp.dresel.systems/api/interpreter",
  },
  northAmerica: {
    name: "Dresel Systems North America",
    url: "https://ovp.dresel.systems/api-na/interpreter",
  },
  centralAmerica: {
    name: "Dresel Systems Central America",
    url: "https://ovp.dresel.systems/api-ca/interpreter",
  },
  southAmerica: {
    name: "Dresel Systems South America",
    url: "https://ovp.dresel.systems/api-sa/interpreter",
  },
  asia: {
    name: "Dresel Systems Asia",
    url: "https://ovp.dresel.systems/api-as/interpreter",
  },
  africa: {
    name: "Dresel Systems Africa",
    url: "https://ovp.dresel.systems/api-af/interpreter",
  },
  oceania: {
    name: "Dresel Systems Oceania",
    url: "https://ovp.dresel.systems/api-oc/interpreter",
  },
};

export const OVERPASS_FALLBACK_ENDPOINTS = [
  {
    name: "Private.coffee",
    url: "https://overpass.private.coffee/api/interpreter",
  },
  {
    name: "VK Maps",
    url: "https://maps.vk.com/osm/tools/overpass/api/interpreter",
  },
];

const COUNTRY_CODES_BY_REGION = {
  europe: new Set(
    "AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SJ SK SM UA VA XK".split(" "),
  ),
  northAmerica: new Set("BM CA GL PM US UM".split(" ")),
  centralAmerica: new Set(
    "AG AI AW BB BL BQ BS BZ CR CU CW DM DO GD GP GT HN HT JM KN KY LC MF MQ MS MX NI PA PR SX TC TT VC VG VI".split(" "),
  ),
  southAmerica: new Set("AR BO BR CL CO EC FK GF GS GY PE PY SR UY VE".split(" ")),
  asia: new Set(
    "AE AF AM AZ BD BH BN BT CN GE HK ID IL IN IO IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE".split(" "),
  ),
  africa: new Set(
    "AO BF BI BJ BV BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RE RW SC SD SL SN SO SS ST SZ TD TF TG TN TZ UG YT ZA ZM ZW".split(" "),
  ),
  oceania: new Set(
    "AS AU CC CK CX FJ FM GU HM KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV VU WF WS".split(" "),
  ),
};

function getRegionFromCoordinates(latitude, longitude) {
  if (latitude >= 34 && latitude <= 72 && longitude >= -25 && longitude < 45) {
    return "europe";
  }
  if (latitude >= -35 && latitude <= 37 && longitude >= -18 && longitude <= 52) {
    return "africa";
  }
  if (latitude >= -56 && latitude < 15 && longitude >= -82 && longitude <= -34) {
    return "southAmerica";
  }
  if (latitude >= 6 && latitude <= 35 && longitude >= -120 && longitude <= -50) {
    return "centralAmerica";
  }
  if (latitude >= 6 && latitude <= 84 && longitude >= -170 && longitude < -50) {
    return "northAmerica";
  }
  if (latitude >= -12 && latitude <= 80 && longitude >= 25 && longitude <= 180) {
    return "asia";
  }
  if (latitude >= -50 && latitude <= 5 && longitude >= 110 && longitude <= 180) {
    return "oceania";
  }
  return null;
}

export function getOverpassRegion(city) {
  const countryCode = typeof city.countryCode === "string"
    ? city.countryCode.toUpperCase()
    : "";

  if (countryCode === "RU") {
    return city.longitude >= 45 ? "asia" : "europe";
  }
  if (countryCode === "TR") {
    return city.longitude >= 35 ? "asia" : "europe";
  }

  for (const [region, countryCodes] of Object.entries(COUNTRY_CODES_BY_REGION)) {
    if (countryCodes.has(countryCode)) {
      return region;
    }
  }

  return getRegionFromCoordinates(city.latitude, city.longitude);
}
