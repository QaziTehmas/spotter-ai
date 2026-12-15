import type {
  ForecastHour,
  RiskLevel,
  RouteOption,
  RouteSummary,
  TripPlan,
  WeatherSample,
} from "./types";

const OPEN_METEO_API_URL = (
  import.meta.env.VITE_OPEN_METEO_API_URL ?? "https://api.open-meteo.com/v1/forecast"
).replace(/\/$/, "");

const WEATHER_CHUNK_SIZE = 50;
const MM_PER_INCH = 25.4;
const CM_PER_INCH = 2.54;

const RISK_ORDER: Record<RiskLevel, number> = {
  Unavailable: 0,
  Low: 1,
  Moderate: 2,
  High: 3,
  Severe: 4,
  "No Travel": 5,
};

interface OpenMeteoHourly {
  time?: string[];
  wind_speed_10m?: (number | null)[];
  rain?: (number | null)[];
  snowfall?: (number | null)[];
}

interface OpenMeteoRecord {
  hourly?: OpenMeteoHourly;
}

function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return RISK_ORDER[a] >= RISK_ORDER[b] ? a : b;
}

function classifyWind(windMph: number, loadWeightLb: number): RiskLevel {
  if (windMph >= 55) return "No Travel";
  if (windMph >= 45) return loadWeightLb > 30000 ? "No Travel" : "Severe";
  if (windMph >= 35) return loadWeightLb > 40000 ? "Severe" : "High";
  if (windMph >= 25) return "Moderate";
  return "Low";
}

function classifyRain(rainInHr: number): RiskLevel {
  if (rainInHr > 1.0) return "No Travel";
  if (rainInHr >= 0.5) return "Severe";
  if (rainInHr >= 0.25) return "High";
  if (rainInHr >= 0.1) return "Moderate";
  return "Low";
}

function classifySnow(snowInHr: number): RiskLevel {
  if (snowInHr > 3.0) return "No Travel";
  if (snowInHr >= 2.0) return "Severe";
  if (snowInHr >= 1.0) return "High";
  if (snowInHr >= 0.5) return "Moderate";
  return "Low";
}

function normaliseWeather(
  windMph: number | null,
  rainMm: number | null,
  snowCm: number | null,
  loadWeightLb: number,
): WeatherSample {
  if (windMph === null || rainMm === null || snowCm === null) {
    return {
      wind_mph: windMph !== null ? Math.round(windMph * 10) / 10 : null,
      rain_in_hr: rainMm !== null ? Math.round((rainMm / MM_PER_INCH) * 100) / 100 : null,
      snow_in_hr: snowCm !== null ? Math.round((snowCm / CM_PER_INCH) * 100) / 100 : null,
      risk_level: "Unavailable",
    };
  }

  const rainInHr = rainMm / MM_PER_INCH;
  const snowInHr = snowCm / CM_PER_INCH;
  let risk = classifyWind(windMph, loadWeightLb);
  risk = maxRisk(risk, classifyRain(rainInHr));
  risk = maxRisk(risk, classifySnow(snowInHr));

  return {
    wind_mph: Math.round(windMph * 10) / 10,
    rain_in_hr: Math.round(rainInHr * 100) / 100,
    snow_in_hr: Math.round(snowInHr * 100) / 100,
    risk_level: risk,
  };
}

function buildTimeIndex(hourly?: OpenMeteoHourly): Map<number, number> {
  const index = new Map<number, number>();
  const times = hourly?.time ?? [];
  for (let i = 0; i < times.length; i++) {
    const raw = times[i];
    const parsed = Date.parse(raw.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`);
    if (!Number.isNaN(parsed)) {
      index.set(parsed, i);
    }
  }
  return index;
}

function roundToNearestHourUtcMs(isoString: string): number {
  const ms = Date.parse(isoString);
  const hourMs = 3600 * 1000;
  return Math.round(ms / hourMs) * hourMs;
}

function sampleAt(
  hourly: OpenMeteoHourly | undefined,
  timeIndex: Map<number, number>,
  utcMs: number,
  loadWeightLb: number,
): WeatherSample {
  const idx = timeIndex.get(utcMs);
  if (idx === undefined || !hourly) {
    return normaliseWeather(null, null, null, loadWeightLb);
  }
  const wind = hourly.wind_speed_10m?.[idx] ?? null;
  const rain = hourly.rain?.[idx] ?? null;
  const snow = hourly.snowfall?.[idx] ?? null;
  return normaliseWeather(wind, rain, snow, loadWeightLb);
}

function summarizeRoute(route: RouteOption): RouteSummary {
  const checkpoints = route.checkpoints;
  let severeMiles = 0;
  let highMiles = 0;
  let noTravelMiles = 0;
  let unknownMiles = 0;
  let weightedRiskSum = 0;
  let knownMiles = 0;
  let forecastComplete = checkpoints.length > 0;

  for (let i = 0; i < checkpoints.length; i++) {
    const cp = checkpoints[i];
    const risk = cp.weather_at_eta.risk_level;
    const prevDist = i === 0 ? 0 : checkpoints[i - 1].distance_miles;
    const nextDist = i === checkpoints.length - 1 ? route.distance_miles : checkpoints[i + 1].distance_miles;
    const segmentMiles = Math.max(0, (nextDist - prevDist) / 2);

    if (risk === "Unavailable") {
      unknownMiles += segmentMiles;
      forecastComplete = false;
      continue;
    }

    knownMiles += segmentMiles;
    weightedRiskSum += RISK_ORDER[risk] * segmentMiles;

    if (risk === "No Travel") {
      noTravelMiles += segmentMiles;
      severeMiles += segmentMiles;
    } else if (risk === "Severe") {
      severeMiles += segmentMiles;
    } else if (risk === "High") {
      highMiles += segmentMiles;
    }
  }

  return {
    severe_miles: Math.round(severeMiles * 10) / 10,
    high_miles: Math.round(highMiles * 10) / 10,
    no_travel_miles: Math.round(noTravelMiles * 10) / 10,
    unknown_miles: Math.round(unknownMiles * 10) / 10,
    average_risk: knownMiles > 0 ? Math.round((weightedRiskSum / knownMiles) * 100) / 100 : null,
    forecast_complete: forecastComplete,
  };
}

function chooseRecommendedRoute(
  routes: RouteOption[],
): { id: string | null; status: TripPlan["recommendation_status"] } {
  const complete = routes.filter((r) => r.summary.forecast_complete);
  if (complete.length === 0) {
    return { id: null, status: "incomplete_forecast" };
  }

  const safe = complete.filter((r) => r.summary.no_travel_miles === 0);
  if (safe.length === 0) {
    return { id: null, status: "no_safe_route" };
  }

  const sorted = [...safe].sort((a, b) => {
    if (a.summary.severe_miles !== b.summary.severe_miles) {
      return a.summary.severe_miles - b.summary.severe_miles;
    }
    if (a.summary.high_miles !== b.summary.high_miles) {
      return a.summary.high_miles - b.summary.high_miles;
    }
    const avgA = a.summary.average_risk ?? Number.POSITIVE_INFINITY;
    const avgB = b.summary.average_risk ?? Number.POSITIVE_INFINITY;
    if (avgA !== avgB) {
      return avgA - avgB;
    }
    return a.duration_seconds - b.duration_seconds;
  });

  return { id: sorted[0].id, status: "ready" };
}

async function fetchOpenMeteoChunk(
  coordinates: [number, number][],
): Promise<OpenMeteoRecord[]> {
  const latitudes = coordinates.map(([, lat]) => lat.toFixed(5)).join(",");
  const longitudes = coordinates.map(([lon]) => lon.toFixed(5)).join(",");
  const params = new URLSearchParams({
    latitude: latitudes,
    longitude: longitudes,
    hourly: "wind_speed_10m,rain,snowfall",
    wind_speed_unit: "mph",
    forecast_days: "7",
    timezone: "UTC",
  });

  const response = await fetch(`${OPEN_METEO_API_URL}?${params.toString()}`);
  if (!response.ok) {
    if (response.status === 429) {
      throw new Error("Weather provider rate limit reached. Please wait a moment and try again.");
    }
    const text = await response.text().catch(() => "");
    let reason = "";
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "object" && parsed !== null && "reason" in parsed && typeof parsed.reason === "string") {
        reason = parsed.reason;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(reason || `Weather provider returned HTTP ${response.status}.`);
  }

  const data: unknown = await response.json();
  const records = Array.isArray(data) ? (data as OpenMeteoRecord[]) : [data as OpenMeteoRecord];
  if (records.length !== coordinates.length) {
    throw new Error("Weather provider returned a different number of locations than requested.");
  }
  return records;
}

export async function enrichPlanWithWeather(plan: TripPlan): Promise<TripPlan> {
  const allCoords: [number, number][] = [];
  for (const route of plan.routes) {
    for (const cp of route.checkpoints) {
      allCoords.push(cp.coordinates);
    }
  }

  if (allCoords.length === 0) {
    return plan;
  }

  const records: OpenMeteoRecord[] = [];
  for (let i = 0; i < allCoords.length; i += WEATHER_CHUNK_SIZE) {
    const chunk = allCoords.slice(i, i + WEATHER_CHUNK_SIZE);
    const chunkRecords = await fetchOpenMeteoChunk(chunk);
    records.push(...chunkRecords);
  }

  let recordIdx = 0;
  const updatedRoutes: RouteOption[] = plan.routes.map((route) => {
    const updatedCheckpoints = route.checkpoints.map((cp) => {
      const record = records[recordIdx++];
      const timeIndex = buildTimeIndex(record?.hourly);
      const etaHourMs = roundToNearestHourUtcMs(cp.eta);
      const weatherAtEta = sampleAt(record?.hourly, timeIndex, etaHourMs, plan.load_weight_lb);

      const updatedForecast: ForecastHour[] = cp.forecast.map((slot) => {
        const slotHourMs = Date.parse(slot.time);
        const sample = sampleAt(record?.hourly, timeIndex, slotHourMs, plan.load_weight_lb);
        return {
          ...slot,
          ...sample,
        };
      });

      return {
        ...cp,
        weather_at_eta: weatherAtEta,
        forecast: updatedForecast,
      };
    });

    const updatedRoute: RouteOption = {
      ...route,
      checkpoints: updatedCheckpoints,
    };
    updatedRoute.summary = summarizeRoute(updatedRoute);
    return updatedRoute;
  });

  const { id, status } = chooseRecommendedRoute(updatedRoutes);
  return {
    ...plan,
    routes: updatedRoutes,
    recommended_route_id: id,
    recommendation_status: status,
  };
}
