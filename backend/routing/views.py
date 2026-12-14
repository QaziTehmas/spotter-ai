import json
from datetime import datetime, timezone
from math import isfinite

from django.http import JsonResponse
from django.views.decorators.http import require_GET, require_POST

from .services import ProviderError, autocomplete_locations, build_trip_plan


@require_GET
def health(request):
    return JsonResponse({"status": "ok"})


@require_GET
def location_suggestions(request):
    query = request.GET.get("q", "").strip()
    if len(query) > 200:
        return JsonResponse({"error": "Search text must be 200 characters or fewer."}, status=400)
    if len(query) < 3:
        return JsonResponse({"suggestions": []})

    try:
        suggestions = autocomplete_locations(query)
    except ProviderError as error:
        return JsonResponse({"error": str(error)}, status=502)
    return JsonResponse({"suggestions": [{"label": label} for label in suggestions]})


@require_POST
def plan_trip(request):
    try:
        payload = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({"error": "Request body must be valid JSON."}, status=400)

    if not isinstance(payload, dict):
        return JsonResponse({"error": "Request body must be a JSON object."}, status=400)
    origin_value = payload.get("origin", "")
    destination_value = payload.get("destination", "")
    if not isinstance(origin_value, str) or not isinstance(destination_value, str):
        return JsonResponse({"error": "Origin and destination must be text."}, status=400)
    origin = origin_value.strip()
    destination = destination_value.strip()
    departure_value = payload.get("departure_time", "")
    interval_miles = payload.get("checkpoint_interval_miles", 25)
    load_weight_lb = payload.get("load_weight_lb")

    if not origin or not destination:
        return JsonResponse({"error": "Origin and destination are required."}, status=400)
    if len(origin) > 200 or len(destination) > 200:
        return JsonResponse({"error": "Locations must be 200 characters or fewer."}, status=400)
    if isinstance(interval_miles, bool) or not isinstance(interval_miles, int) or interval_miles not in (10, 25, 50):
        return JsonResponse(
            {"error": "Checkpoint interval must be 10, 25, or 50 miles."},
            status=400,
        )
    if isinstance(load_weight_lb, bool) or not isinstance(load_weight_lb, (int, float)):
        return JsonResponse({"error": "Load weight must be a number in pounds."}, status=400)
    if not isfinite(load_weight_lb) or not 0 <= load_weight_lb <= 100000:
        return JsonResponse({"error": "Load weight must be between 0 and 100,000 lb."}, status=400)
    if not isinstance(departure_value, str):
        return JsonResponse({"error": "Departure time must be an ISO 8601 date and time."}, status=400)

    try:
        departure = datetime.fromisoformat(departure_value.replace("Z", "+00:00"))
    except ValueError:
        return JsonResponse({"error": "Departure time must be a valid ISO 8601 date and time."}, status=400)
    if departure.tzinfo is None:
        return JsonResponse({"error": "Departure time must include a timezone."}, status=400)
    if departure.astimezone(timezone.utc) <= datetime.now(timezone.utc):
        return JsonResponse({"error": "Departure time cannot be in the past."}, status=400)

    try:
        plan = build_trip_plan(
            origin,
            destination,
            departure,
            float(load_weight_lb),
            interval_miles,
        )
    except ValueError as error:
        return JsonResponse({"error": str(error)}, status=400)
    except ProviderError as error:
        return JsonResponse({"error": str(error)}, status=502)

    return JsonResponse(plan)
