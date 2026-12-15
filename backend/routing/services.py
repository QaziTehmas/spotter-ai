import json
import math
import os
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .risk import choose_recommended_route, classify_weather, summarize_route


MILES_PER_METER = 1 / 1609.344
EARTH_RADIUS_MILES = 3958.7613
WEATHER_CHUNK_SIZE = 40


class ProviderError(Exception):
    def __init__(
        self,
        message: str,
        http_status: int | None = None,
        provider_code: int | None = None,
    ) -> None:
        super().__init__(message)
        self.http_status = http_status
        self.provider_code = provider_code


def _request_json(
    url: str,
    api_key: str | None = None,
    body: dict[str, Any] | None = None,
    accept: str = "application/json",
) -> Any:
    headers = {"Accept": accept, "User-Agent": "SpotterWeatherRoutingAssessment/1.0"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if api_key:
        headers["Authorization"] = api_key

    request = Request(url, data=data, headers=headers, method="POST" if data else "GET")
    try:
        with urlopen(request, timeout=20) as response:
            return json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        response_body = error.read()
        detail = response_body.decode("utf-8", errors="replace")[:500]
        provider_code = None
        friendly_message = None
        try:
            payload = json.loads(response_body)
            if isinstance(payload, dict):
                provider_error = payload.get("error")
                if isinstance(provider_error, dict):
                    if isinstance(provider_error.get("code"), int):
                        provider_code = provider_error["code"]
                    if isinstance(provider_error.get("message"), str):
                        friendly_message = provider_error["message"]
                elif isinstance(payload.get("reason"), str):
                    friendly_message = payload["reason"]
                elif isinstance(payload.get("message"), str):
                    friendly_message = payload["message"]
        except (json.JSONDecodeError, UnicodeDecodeError):
            pass

        if provider_code == 2010:
            friendly_message = (
                "Could not find a nearby road for one of the selected locations. "
                "Try a more specific city or street address."
            )
        elif error.code == 429:
            friendly_message = (
                "The routing provider is temporarily rate-limited. "
                "Please wait a moment and try again."
            )

        message = friendly_message or f"Provider returned HTTP {error.code}: {detail}"
        raise ProviderError(
            message,
            http_status=error.code,
            provider_code=provider_code,
        ) from error
    except (URLError, TimeoutError) as error:
        raise ProviderError(f"Could not reach provider: {error}") from error
    except json.JSONDecodeError as error:
        raise ProviderError("Provider returned invalid JSON.") from error


def _ors_config() -> tuple[str, str]:
    api_key = os.getenv("OPENROUTESERVICE_API_KEY", "").strip()
    if not api_key:
        raise ProviderError(
            "Routing is not configured. Add OPENROUTESERVICE_API_KEY to backend/.env."
        )
    base_url = os.getenv(
        "OPENROUTESERVICE_API_URL",
        "https://api.heigit.org",
    ).rstrip("/")
    return base_url, api_key


def _geocode(base_url: str, api_key: str, place: str) -> tuple[float, float]:
    query = urlencode({"text": place, "size": 1})
    result = _request_json(f"{base_url}/pelias/v1/search?{query}", api_key)
    features = result.get("features", [])
    if not features:
        raise ValueError(f"No location found for “{place}”. Check the spelling and try again.")
    longitude, latitude = features[0]["geometry"]["coordinates"][:2]
    return float(longitude), float(latitude)


def autocomplete_locations(query: str) -> list[str]:
    base_url, api_key = _ors_config()
    params = urlencode({"text": query, "size": 5})
    result = _request_json(f"{base_url}/pelias/v1/autocomplete?{params}", api_key)
    if not isinstance(result, dict):
        raise ProviderError("Location provider returned an invalid suggestion response.")
    features = result.get("features", [])
    if not isinstance(features, list):
        raise ProviderError("Location provider returned an invalid suggestion list.")

    suggestions: list[str] = []
    seen: set[str] = set()
    for feature in features:
        properties = feature.get("properties", {}) if isinstance(feature, dict) else {}
        label = None
        if isinstance(properties, dict):
            label = properties.get("label") or properties.get("name")
        if isinstance(label, str):
            label = label.strip()
            normalized = label.casefold()
            if label and normalized not in seen:
                suggestions.append(label)
                seen.add(normalized)
    return suggestions


def _haversine_miles(first: list[float], second: list[float]) -> float:
    lon1, lat1 = map(math.radians, first[:2])
    lon2, lat2 = map(math.radians, second[:2])
    delta_lat = lat2 - lat1
    delta_lon = lon2 - lon1
    value = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(delta_lon / 2) ** 2
    )
    return 2 * EARTH_RADIUS_MILES * math.asin(math.sqrt(value))


def _sample_geometry(
    coordinates: list[list[float]],
    interval_miles: int,
) -> tuple[list[dict[str, Any]], float]:
    cumulative = [0.0]
    for index in range(1, len(coordinates)):
        cumulative.append(cumulative[-1] + _haversine_miles(coordinates[index - 1], coordinates[index]))
    total_miles = cumulative[-1]
    if total_miles == 0:
        raise ValueError("The routing provider returned a route with no measurable distance.")

    targets = [0.0]
    next_target = float(interval_miles)
    while next_target < total_miles:
        targets.append(next_target)
        next_target += interval_miles
    targets.append(total_miles)

    samples: list[dict[str, Any]] = []
    segment_index = 1
    for target in targets:
        while segment_index < len(cumulative) - 1 and cumulative[segment_index] < target:
            segment_index += 1
        if target >= total_miles:
            point = coordinates[-1]
        else:
            previous_distance = cumulative[segment_index - 1]
            following_distance = cumulative[segment_index]
            fraction = (
                (target - previous_distance) / (following_distance - previous_distance)
                if following_distance > previous_distance
                else 0
            )
            point = [
                coordinates[segment_index - 1][0]
                + fraction * (coordinates[segment_index][0] - coordinates[segment_index - 1][0]),
                coordinates[segment_index - 1][1]
                + fraction * (coordinates[segment_index][1] - coordinates[segment_index - 1][1]),
            ]
        samples.append({"distance_miles": target, "coordinates": point})
    return samples, total_miles


def _forecast_times(departure: datetime) -> list[datetime]:
    first_hour = departure.replace(minute=0, second=0, microsecond=0)
    return [first_hour + timedelta(hours=offset) for offset in range(49)]


def _normalise_weather(
    wind_mph: Any,
    rain_mm: Any,
    snow_cm: Any,
    load_weight_lb: float,
) -> dict[str, Any]:
    if wind_mph is None or rain_mm is None or snow_cm is None:
        return {
            "wind_mph": None,
            "rain_in_hr": None,
            "snow_in_hr": None,
            "risk_level": "Unavailable",
        }
    wind_value = float(wind_mph)
    rain_value = float(rain_mm) / 25.4
    snow_value = float(snow_cm) / 2.54
    return {
        "wind_mph": round(wind_value, 2),
        "rain_in_hr": round(rain_value, 3),
        "snow_in_hr": round(snow_value, 3),
        "risk_level": classify_weather(wind_value, rain_value, snow_value, load_weight_lb),
    }


def _weather_payload(record: dict[str, Any], index: int, load_weight_lb: float) -> dict[str, Any]:
    hourly = record.get("hourly", {})

    def value_at(name: str) -> Any:
        values = hourly.get(name, [])
        return values[index] if index < len(values) else None

    return _normalise_weather(
        value_at("wind_speed_10m"),
        value_at("rain"),
        value_at("snowfall"),
        load_weight_lb,
    )


def _fetch_forecasts(points: list[dict[str, Any]]) -> list[dict[str, Any] | None]:
    api_url = os.getenv("OPEN_METEO_API_URL", "https://api.open-meteo.com/v1/forecast")
    forecasts: list[dict[str, Any] | None] = [None] * len(points)

    for start in range(0, len(points), WEATHER_CHUNK_SIZE):
        chunk = points[start : start + WEATHER_CHUNK_SIZE]
        latitudes = ",".join(f"{point['coordinates'][1]:.5f}" for point in chunk)
        longitudes = ",".join(f"{point['coordinates'][0]:.5f}" for point in chunk)
        query = urlencode(
            {
                "latitude": latitudes,
                "longitude": longitudes,
                "hourly": "wind_speed_10m,rain,snowfall",
                "wind_speed_unit": "mph",
                "forecast_days": 7,
                "timezone": "UTC",
            }
        )
        response = _request_json(f"{api_url}?{query}")
        records = response if isinstance(response, list) else [response]
        if len(records) != len(chunk):
            raise ProviderError("Weather provider returned a different number of locations than requested.")
        forecasts[start : start + len(chunk)] = records
    return forecasts


def _weather_for_forecast(
    forecast: dict[str, Any] | None,
    times: list[datetime],
    load_weight_lb: float,
) -> list[dict[str, Any]]:
    if not forecast:
        return [
            {
                "offset_hours": offset,
                "time": time.isoformat(),
                **_normalise_weather(None, None, None, load_weight_lb),
            }
            for offset, time in enumerate(times)
        ]

    hourly = forecast.get("hourly", {})
    available_times = hourly.get("time", [])
    indices = {}
    for index, value in enumerate(available_times):
        parsed = datetime.fromisoformat(value)
        timestamp = (
            parsed.replace(tzinfo=timezone.utc)
            if parsed.tzinfo is None
            else parsed.astimezone(timezone.utc)
        )
        indices[timestamp] = index
    entries = []
    for offset, requested_time in enumerate(times):
        index = indices.get(requested_time.astimezone(timezone.utc))
        if index is None:
            weather = _normalise_weather(None, None, None, load_weight_lb)
        else:
            weather = _weather_payload(forecast, index, load_weight_lb)
        entries.append(
            {
                "offset_hours": offset,
                "time": requested_time.isoformat(),
                **weather,
            }
        )
    return entries


def _weather_at_eta(
    forecast: dict[str, Any] | None,
    eta: datetime,
    load_weight_lb: float,
) -> dict[str, Any]:
    if not forecast:
        return _normalise_weather(None, None, None, load_weight_lb)
    hourly = forecast.get("hourly", {})
    available_times = hourly.get("time", [])
    if not available_times:
        return _normalise_weather(None, None, None, load_weight_lb)
    eta_utc = eta.astimezone(timezone.utc)
    eta_hour = eta_utc.replace(minute=0, second=0, microsecond=0)
    if eta_utc.minute >= 30:
        eta_hour += timedelta(hours=1)
    time_values = []
    for value in available_times:
        parsed = datetime.fromisoformat(value)
        time_values.append(
            parsed.replace(tzinfo=timezone.utc)
            if parsed.tzinfo is None
            else parsed.astimezone(timezone.utc)
        )
    if eta_hour < time_values[0] or eta_hour > time_values[-1]:
        return _normalise_weather(None, None, None, load_weight_lb)
    index = min(
        range(len(time_values)),
        key=lambda item: abs((time_values[item] - eta_hour).total_seconds()),
    )
    return _weather_payload(forecast, index, load_weight_lb)


def build_trip_plan(
    origin: str,
    destination: str,
    departure: datetime,
    load_weight_lb: float,
    interval_miles: int,
) -> dict[str, Any]:
    base_url, api_key = _ors_config()
    origin_coordinates = _geocode(base_url, api_key, origin)
    destination_coordinates = _geocode(base_url, api_key, destination)
    directions_url = f"{base_url}/openrouteservice/v2/directions/driving-car/geojson"
    directions_request = {
        "coordinates": [origin_coordinates, destination_coordinates],
        "instructions": False,
    }
    alternatives_limited = False
    try:
        directions = _request_json(
            directions_url,
            api_key,
            {
                **directions_request,
                "alternative_routes": {
                    "target_count": 3,
                    "weight_factor": 1.4,
                    "share_factor": 0.6,
                },
            },
            accept="application/geo+json",
        )
    except ProviderError as error:
        if error.http_status != 400 or error.provider_code != 2004:
            raise
        directions = _request_json(
            directions_url,
            api_key,
            directions_request,
            accept="application/geo+json",
        )
        alternatives_limited = True
    features = directions.get("features", [])
    if not features:
        raise ProviderError("Routing provider returned no routes for this trip.")

    route_builds = []
    all_samples: list[dict[str, Any]] = []
    for route_index, feature in enumerate(features[:3]):
        properties = feature.get("properties", {})
        summary = properties.get("summary", {})
        duration_seconds = float(summary.get("duration", 0))
        coordinates = feature.get("geometry", {}).get("coordinates", [])
        if not coordinates or duration_seconds <= 0:
            continue
        samples, measured_miles = _sample_geometry(coordinates, interval_miles)
        distance_miles = float(summary.get("distance", measured_miles / MILES_PER_METER)) * MILES_PER_METER
        if distance_miles <= 0:
            distance_miles = measured_miles
        route_builds.append(
            {
                "id": f"route-{route_index + 1}",
                "geometry": coordinates,
                "distance_miles": round(distance_miles, 1),
                "duration_seconds": duration_seconds,
                "samples": samples,
            }
        )
        all_samples.extend(samples)

    if not route_builds:
        raise ProviderError("Routing provider returned routes without usable geometry or travel times.")

    times = _forecast_times(departure)
    routes = []
    for route in route_builds:
        checkpoints = []
        for sample in route["samples"]:
            eta = departure + timedelta(
                seconds=route["duration_seconds"]
                * sample["distance_miles"]
                / (route["samples"][-1]["distance_miles"] or 1)
            )
            hourly_forecast = _weather_for_forecast(None, times, load_weight_lb)
            checkpoints.append(
                {
                    "distance_miles": round(sample["distance_miles"], 2),
                    "coordinates": sample["coordinates"],
                    "eta": eta.isoformat(),
                    "weather_at_eta": _normalise_weather(None, None, None, load_weight_lb),
                    "forecast": hourly_forecast,
                }
            )
        prepared = {
            "id": route["id"],
            "geometry": route["geometry"],
            "distance_miles": route["distance_miles"],
            "duration_seconds": round(route["duration_seconds"]),
            "checkpoints": checkpoints,
        }
        prepared["summary"] = summarize_route(prepared)
        routes.append(prepared)

    recommended_route_id, recommendation_status = choose_recommended_route(routes)
    if alternatives_limited:
        route_alternatives_note = (
            "The routing provider limits alternate-route search for trips this long. "
            "Showing its primary route."
        )
    elif len(routes) == 3:
        route_alternatives_note = None
    else:
        route_alternatives_note = (
            f"The routing provider returned {len(routes)} usable route option(s), not three."
        )
    return {
        "origin": origin,
        "destination": destination,
        "departure_time": departure.isoformat(),
        "load_weight_lb": load_weight_lb,
        "checkpoint_interval_miles": interval_miles,
        "routes": routes,
        "recommended_route_id": recommended_route_id,
        "recommendation_status": recommendation_status,
        "route_alternatives_note": route_alternatives_note,
    }
