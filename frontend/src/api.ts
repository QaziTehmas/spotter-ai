import type { TripPlan } from "./types";
import { enrichPlanWithWeather } from "./weather";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8000/api").replace(/\/$/, "");

export async function checkBackendHealth(signal: AbortSignal): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/health/`, {
    signal,
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Backend health check returned ${response.status}.`);
  }

  const body: unknown = await response.json().catch(() => null);
  if (typeof body !== "object" || body === null || !("status" in body) || body.status !== "ok") {
    throw new Error("Backend health check returned an unexpected response.");
  }
}

export interface PlanRequest {
  origin: string;
  destination: string;
  departure_time: string;
  load_weight_lb: number;
  checkpoint_interval_miles: number;
}

export interface LocationSuggestion {
  label: string;
}

export async function suggestLocations(
  query: string,
  signal: AbortSignal,
): Promise<LocationSuggestion[]> {
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/locations/?${new URLSearchParams({ q: query })}`,
      { signal },
    );
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error("Cannot reach the Spotter API to search for locations.");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
        ? body.error
        : `Location search failed (${response.status}).`;
    throw new Error(message);
  }
  if (typeof body !== "object" || body === null || !("suggestions" in body) || !Array.isArray(body.suggestions)) {
    throw new Error("Location search returned an unexpected response.");
  }

  return body.suggestions.map((suggestion: unknown) => {
    if (
      typeof suggestion !== "object"
      || suggestion === null
      || !("label" in suggestion)
      || typeof suggestion.label !== "string"
    ) {
      throw new Error("Location search returned an invalid suggestion.");
    }
    return { label: suggestion.label };
  });
}

export async function planTrip(input: PlanRequest): Promise<TripPlan> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/plan/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error("Cannot reach the Spotter API. Make sure the Django server is running.");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
        ? body.error
        : `Trip request failed (${response.status}).`;
    throw new Error(message);
  }
  return enrichPlanWithWeather(body as TripPlan);
}
