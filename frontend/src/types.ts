export type RiskLevel = "Low" | "Moderate" | "High" | "Severe" | "No Travel" | "Unavailable";

export interface WeatherSample {
  wind_mph: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
  risk_level: RiskLevel;
}

export interface ForecastHour extends WeatherSample {
  offset_hours: number;
  time: string;
}

export interface Checkpoint {
  distance_miles: number;
  coordinates: [number, number];
  eta: string;
  weather_at_eta: WeatherSample;
  forecast: ForecastHour[];
}

export interface RouteSummary {
  severe_miles: number;
  high_miles: number;
  no_travel_miles: number;
  unknown_miles: number;
  average_risk: number | null;
  forecast_complete: boolean;
}

export interface RouteOption {
  id: string;
  geometry: [number, number][];
  distance_miles: number;
  duration_seconds: number;
  checkpoints: Checkpoint[];
  summary: RouteSummary;
}

export interface TripPlan {
  origin: string;
  destination: string;
  departure_time: string;
  load_weight_lb: number;
  checkpoint_interval_miles: number;
  routes: RouteOption[];
  recommended_route_id: string | null;
  recommendation_status: "ready" | "no_safe_route" | "incomplete_forecast";
  route_alternatives_note: string | null;
}
