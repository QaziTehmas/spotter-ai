from typing import Any


RISK_SCORE = {
    "Low": 0,
    "Moderate": 1,
    "High": 2,
    "Severe": 3,
    "No Travel": 4,
}


def _classify_wind(value: float) -> str:
    if value < 25:
        return "Low"
    if value < 35:
        return "Moderate"
    if value < 45:
        return "High"
    if value < 55:
        return "Severe"
    return "No Travel"


def _classify_rain(value: float) -> str:
    if value < 0.10:
        return "Low"
    if value < 0.25:
        return "Moderate"
    if value < 0.50:
        return "High"
    if value <= 1.0:
        return "Severe"
    return "No Travel"


def _classify_snow(value: float) -> str:
    if value < 0.5:
        return "Low"
    if value < 1.0:
        return "Moderate"
    if value < 2.0:
        return "High"
    if value <= 3.0:
        return "Severe"
    return "No Travel"


def classify_weather(
    wind_mph: float | None,
    rain_in_hr: float | None,
    snow_in_hr: float | None,
    load_weight_lb: float,
) -> str:
    if wind_mph is None or rain_in_hr is None or snow_in_hr is None:
        return "Unavailable"

    wind_risk = _classify_wind(wind_mph)
    rain_risk = _classify_rain(rain_in_hr)
    snow_risk = _classify_snow(snow_in_hr)

    if wind_mph >= 55:
        wind_risk = "No Travel"
    elif 45 <= wind_mph < 55 and load_weight_lb > 30000:
        wind_risk = "No Travel"
    elif 35 <= wind_mph < 45 and load_weight_lb > 40000:
        wind_risk = "Severe"

    return max((wind_risk, rain_risk, snow_risk), key=lambda risk: RISK_SCORE[risk])


def summarize_route(route: dict[str, Any]) -> dict[str, Any]:
    checkpoints = route["checkpoints"]
    severe_miles = 0.0
    high_miles = 0.0
    unknown_miles = 0.0
    no_travel_miles = 0.0
    weighted_risk = 0.0
    covered_miles = 0.0

    for current, following in zip(checkpoints, checkpoints[1:]):
        segment_miles = following["distance_miles"] - current["distance_miles"]
        risk = current["weather_at_eta"]["risk_level"]
        if risk == "Unavailable":
            unknown_miles += segment_miles
            continue

        covered_miles += segment_miles
        weighted_risk += RISK_SCORE[risk] * segment_miles
        if risk in ("Severe", "No Travel"):
            severe_miles += segment_miles
        if risk == "No Travel":
            no_travel_miles += segment_miles
        if risk == "High":
            high_miles += segment_miles

    average_risk = weighted_risk / covered_miles if covered_miles else None
    eta_forecasts_complete = all(
        checkpoint["weather_at_eta"]["risk_level"] != "Unavailable"
        for checkpoint in checkpoints
    )
    return {
        "severe_miles": round(severe_miles, 1),
        "high_miles": round(high_miles, 1),
        "no_travel_miles": round(no_travel_miles, 1),
        "unknown_miles": round(unknown_miles, 1),
        "average_risk": round(average_risk, 2) if average_risk is not None else None,
        "forecast_complete": unknown_miles == 0 and covered_miles > 0 and eta_forecasts_complete,
    }


def recommendation_order(route: dict[str, Any]) -> tuple[float, float, float, float]:
    summary = route["summary"]
    return (
        summary["severe_miles"],
        summary["high_miles"],
        summary["average_risk"] if summary["average_risk"] is not None else float("inf"),
        route["duration_seconds"],
    )


def choose_recommended_route(routes: list[dict[str, Any]]) -> tuple[str | None, str]:
    complete_routes = [route for route in routes if route["summary"]["forecast_complete"]]
    if not complete_routes:
        return None, "incomplete_forecast"

    safe_routes = [route for route in complete_routes if route["summary"]["no_travel_miles"] == 0]
    if not safe_routes:
        return None, "no_safe_route"
    return min(safe_routes, key=recommendation_order)["id"], "ready"
