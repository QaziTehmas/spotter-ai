import json
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from django.test import RequestFactory, SimpleTestCase

from .risk import choose_recommended_route, classify_weather, recommendation_order, summarize_route
from .services import _geocode, _sample_geometry, _weather_at_eta
from .views import plan_trip


class WeatherRiskTests(SimpleTestCase):
    def test_wind_boundaries_and_load_adjustments(self):
        self.assertEqual(classify_weather(24.99, 0, 0, 50000), "Low")
        self.assertEqual(classify_weather(25, 0, 0, 0), "Moderate")
        self.assertEqual(classify_weather(35, 0, 0, 40000), "High")
        self.assertEqual(classify_weather(35, 0, 0, 40000.01), "Severe")
        self.assertEqual(classify_weather(45, 0, 0, 30000), "Severe")
        self.assertEqual(classify_weather(45, 0, 0, 30000.01), "No Travel")
        self.assertEqual(classify_weather(55, 0, 0, 0), "No Travel")

    def test_rain_and_snow_boundaries(self):
        self.assertEqual(classify_weather(0, 0.099, 0, 0), "Low")
        self.assertEqual(classify_weather(0, 0.1, 0, 0), "Moderate")
        self.assertEqual(classify_weather(0, 0.25, 0, 0), "High")
        self.assertEqual(classify_weather(0, 0.5, 0, 0), "Severe")
        self.assertEqual(classify_weather(0, 1.0, 0, 0), "Severe")
        self.assertEqual(classify_weather(0, 1.01, 0, 0), "No Travel")
        self.assertEqual(classify_weather(0, 0, 0.5, 0), "Moderate")
        self.assertEqual(classify_weather(0, 0, 1, 0), "High")
        self.assertEqual(classify_weather(0, 0, 2, 0), "Severe")
        self.assertEqual(classify_weather(0, 0, 3.0, 0), "Severe")
        self.assertEqual(classify_weather(0, 0, 3.01, 0), "No Travel")

    def test_missing_weather_is_not_treated_as_safe(self):
        self.assertEqual(classify_weather(None, 0, 0, 0), "Unavailable")


class RouteScoringTests(SimpleTestCase):
    def test_severe_miles_include_no_travel_for_safety_ranking(self):
        route = {
            "checkpoints": [
                {"distance_miles": 0, "weather_at_eta": {"risk_level": "No Travel"}},
                {"distance_miles": 10, "weather_at_eta": {"risk_level": "Low"}},
            ]
        }
        summary = summarize_route(route)
        self.assertEqual(summary["severe_miles"], 10)
        self.assertEqual(summary["no_travel_miles"], 10)
        self.assertTrue(summary["forecast_complete"])

    def test_recommendation_uses_priority_order(self):
        safer = {
            "duration_seconds": 4000,
            "summary": {
                "severe_miles": 0,
                "high_miles": 4,
                "average_risk": 1.2,
            },
        }
        faster_but_severe = {
            "duration_seconds": 3000,
            "summary": {
                "severe_miles": 1,
                "high_miles": 0,
                "average_risk": 0.5,
            },
        }
        self.assertLess(recommendation_order(safer), recommendation_order(faster_but_severe))

    def test_ties_fall_through_to_high_miles_average_risk_then_duration(self):
        def route(severe_miles, high_miles, average_risk, duration_seconds):
            return {
                "duration_seconds": duration_seconds,
                "summary": {
                    "severe_miles": severe_miles,
                    "high_miles": high_miles,
                    "average_risk": average_risk,
                },
            }

        self.assertLess(
            recommendation_order(route(0, 0, 2, 9000)),
            recommendation_order(route(0, 1, 0, 1000)),
        )
        self.assertLess(
            recommendation_order(route(0, 0, 1, 9000)),
            recommendation_order(route(0, 0, 2, 1000)),
        )
        self.assertLess(
            recommendation_order(route(0, 0, 1, 1000)),
            recommendation_order(route(0, 0, 1, 2000)),
        )

    def test_no_travel_route_is_never_recommended(self):
        routes = [
            {
                "id": "unsafe",
                "duration_seconds": 1000,
                "summary": {
                    "forecast_complete": True,
                    "no_travel_miles": 1,
                    "severe_miles": 1,
                    "high_miles": 0,
                    "average_risk": 2,
                },
            }
        ]
        self.assertEqual(choose_recommended_route(routes), (None, "no_safe_route"))


class CheckpointTests(SimpleTestCase):
    @patch("routing.services._request_json")
    def test_geocoding_uses_the_current_heigit_pelias_endpoint(self, request_json):
        request_json.return_value = {
            "features": [{"geometry": {"coordinates": [-122.33, 47.61]}}],
        }

        coordinates = _geocode("https://api.heigit.org", "test-key", "Seattle, WA")

        self.assertEqual(coordinates, (-122.33, 47.61))
        request_json.assert_called_once_with(
            "https://api.heigit.org/pelias/v1/search?text=Seattle%2C+WA&size=1",
            "test-key",
        )

    def test_geometry_is_sampled_at_requested_mile_interval(self):
        samples, total_miles = _sample_geometry([[0, 0], [1, 0]], 25)
        self.assertAlmostEqual(samples[1]["distance_miles"], 25)
        self.assertAlmostEqual(samples[2]["distance_miles"], 50)
        self.assertAlmostEqual(samples[-1]["distance_miles"], total_miles)
        self.assertEqual(len(samples), 4)

    def test_eta_beyond_forecast_horizon_is_unavailable(self):
        forecast = {
            "hourly": {
                "time": ["2026-12-13T00:00", "2026-12-13T01:00"],
                "wind_speed_10m": [10, 10],
                "rain": [0, 0],
                "snowfall": [0, 0],
            }
        }
        result = _weather_at_eta(
            forecast,
            datetime(2026, 12, 14, tzinfo=timezone.utc),
            30000,
        )
        self.assertEqual(result["risk_level"], "Unavailable")


class TripApiTests(SimpleTestCase):
    def test_past_departure_is_rejected_with_actionable_error(self):
        request = RequestFactory().post(
            "/api/plan/",
            data=json.dumps(
                {
                    "origin": "Seattle, WA",
                    "destination": "Portland, OR",
                    "departure_time": (
                        datetime.now(timezone.utc) - timedelta(minutes=1)
                    ).isoformat(),
                    "load_weight_lb": 30000,
                    "checkpoint_interval_miles": 25,
                }
            ),
            content_type="application/json",
        )

        response = plan_trip(request)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            json.loads(response.content),
            {"error": "Departure time cannot be in the past."},
        )

    def test_missing_routing_key_returns_actionable_error(self):
        request = RequestFactory().post(
            "/api/plan/",
            data=json.dumps(
                {
                    "origin": "Seattle, WA",
                    "destination": "Portland, OR",
                    "departure_time": (
                        datetime.now(timezone.utc) + timedelta(hours=1)
                    ).isoformat(),
                    "load_weight_lb": 30000,
                    "checkpoint_interval_miles": 25,
                }
            ),
            content_type="application/json",
        )
        with patch.dict("os.environ", {"OPENROUTESERVICE_API_KEY": ""}):
            response = plan_trip(request)
        self.assertEqual(response.status_code, 502, response.content)
        self.assertIn(b"OPENROUTESERVICE_API_KEY", response.content)
