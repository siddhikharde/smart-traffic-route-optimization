import sys
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch

import httpx
from fastapi.testclient import TestClient

# Allow importing `src` when running tests from the repo root or data-science/
DATA_SCIENCE_DIR = Path(__file__).resolve().parent.parent
if str(DATA_SCIENCE_DIR) not in sys.path:
    sys.path.insert(0, str(DATA_SCIENCE_DIR))

from src.app import app
from src.weather_service import (
    RAIN_WMO_CODES,
    WeatherServiceError,
    clear_weather_cache,
    get_current_bangalore_weather,
    map_weather_to_condition,
)


SAMPLE_OPEN_METEO_PAYLOAD = {
    "latitude": 12.9716,
    "longitude": 77.5946,
    "timezone": "Asia/Kolkata",
    "current": {
        "time": "2026-12-28T20:15",
        "temperature_2m": 22.4,
        "relative_humidity_2m": 68,
        "precipitation": 0.0,
        "weather_code": 3,
        "wind_speed_10m": 11.2,
    },
}


def make_base_traffic_payload():
    return {
        "area_name": "Indiranagar",
        "road_intersection_name": "CMH Road",
        "traffic_volume": 30000,
        "average_speed": 35,
        "incident_reports": 1,
        "public_transport_usage": 45,
        "traffic_signal_compliance": 80,
        "parking_usage": 75,
        "pedestrian_and_cyclist_count": 100,
        "roadwork_and_construction_activity": "No",
        "year": 2024,
        "month": 8,
        "day": 9,
        "day_of_week": "Friday",
    }


def make_mock_response(payload=None, status_code=200, json_error=None):
    response = MagicMock(spec=httpx.Response)
    response.status_code = status_code
    if status_code >= 400:
        request = httpx.Request("GET", "https://api.open-meteo.com/v1/forecast")
        response.raise_for_status.side_effect = httpx.HTTPStatusError(
            "Error", request=request, response=response
        )
    else:
        response.raise_for_status.return_value = None

    if json_error is not None:
        response.json.side_effect = json_error
    else:
        response.json.return_value = payload
    return response


class TestWeatherMapping(unittest.TestCase):
    def test_rain_wmo_codes(self):
        for code in sorted(RAIN_WMO_CODES):
            with self.subTest(weather_code=code):
                self.assertEqual(map_weather_to_condition(code, 0.0, 5.0), "Rain")

    def test_positive_precipitation_maps_to_rain(self):
        self.assertEqual(map_weather_to_condition(0, precipitation_mm=0.3, wind_speed_kmh=2.0), "Rain")
        self.assertEqual(map_weather_to_condition(45, precipitation_mm=1.0, wind_speed_kmh=30.0), "Rain")

    def test_fog_wmo_codes(self):
        self.assertEqual(map_weather_to_condition(45, 0.0, 5.0), "Fog")
        self.assertEqual(map_weather_to_condition(48, 0.0, 5.0), "Fog")
        # Fog takes precedence over wind speed >= 25
        self.assertEqual(map_weather_to_condition(45, 0.0, 30.0), "Fog")

    def test_windy_threshold(self):
        self.assertEqual(map_weather_to_condition(0, 0.0, 25.0), "Windy")
        self.assertEqual(map_weather_to_condition(3, 0.0, 40.0), "Windy")
        self.assertEqual(map_weather_to_condition(0, 0.0, 24.9), "Clear")
        self.assertEqual(map_weather_to_condition(3, 0.0, 24.9), "Overcast")

    def test_overcast_and_clear_codes(self):
        self.assertEqual(map_weather_to_condition(3, 0.0, 10.0), "Overcast")
        for code in (0, 1, 2):
            with self.subTest(weather_code=code):
                self.assertEqual(map_weather_to_condition(code, 0.0, 10.0), "Clear")


class TestOpenMeteoService(unittest.TestCase):
    def setUp(self):
        clear_weather_cache()

    def tearDown(self):
        clear_weather_cache()

    @patch("src.weather_service.httpx.get")
    def test_fetch_and_cache(self, mock_get):
        mock_get.return_value = make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD)

        first = get_current_bangalore_weather(cache_ttl_seconds=60)
        second = get_current_bangalore_weather(cache_ttl_seconds=60)

        self.assertEqual(mock_get.call_count, 1)
        self.assertEqual(first["city"], "Bangalore")
        self.assertEqual(first["weather_condition"], "Overcast")
        self.assertEqual(first["weather_code"], 3)
        self.assertEqual(first["temperature_c"], 22.4)
        self.assertEqual(first["humidity_percent"], 68.0)
        self.assertEqual(first["wind_speed_kmh"], 11.2)
        self.assertEqual(first["precipitation_mm"], 0.0)
        self.assertEqual(first["observed_at"], "2026-12-28T20:15")
        self.assertEqual(first["source"], "open-meteo")
        self.assertFalse(first["cached"])
        self.assertTrue(second["cached"])

    @patch("src.weather_service.httpx.get")
    def test_timeout_raises_service_error(self, mock_get):
        mock_get.side_effect = httpx.TimeoutException("Timed out")
        with self.assertRaises(WeatherServiceError) as ctx:
            get_current_bangalore_weather(use_cache=False)
        self.assertIn("timed out", str(ctx.exception).lower())

    @patch("src.weather_service.httpx.get")
    def test_http_error_raises_service_error(self, mock_get):
        mock_get.return_value = make_mock_response(status_code=500)
        with self.assertRaises(WeatherServiceError) as ctx:
            get_current_bangalore_weather(use_cache=False)
        self.assertIn("500", str(ctx.exception))

    @patch("src.weather_service.httpx.get")
    def test_connection_error_raises_service_error(self, mock_get):
        request = httpx.Request("GET", "https://api.open-meteo.com/v1/forecast")
        mock_get.side_effect = httpx.ConnectError("Connection failed", request=request)
        with self.assertRaises(WeatherServiceError):
            get_current_bangalore_weather(use_cache=False)

    @patch("src.weather_service.httpx.get")
    def test_invalid_json_raises_service_error(self, mock_get):
        mock_get.return_value = make_mock_response(json_error=ValueError("bad json"))
        with self.assertRaises(WeatherServiceError):
            get_current_bangalore_weather(use_cache=False)

    @patch("src.weather_service.httpx.get")
    def test_missing_current_object_raises_service_error(self, mock_get):
        mock_get.return_value = make_mock_response({"latitude": 12.9716})
        with self.assertRaises(WeatherServiceError):
            get_current_bangalore_weather(use_cache=False)

    @patch("src.weather_service.httpx.get")
    def test_missing_required_field_raises_service_error(self, mock_get):
        bad_payload = {"current": {"time": "2026-12-28T20:15", "weather_code": 0}}
        mock_get.return_value = make_mock_response(bad_payload)
        with self.assertRaises(WeatherServiceError):
            get_current_bangalore_weather(use_cache=False)


class TestFastAPIEndpoints(unittest.TestCase):
    def setUp(self):
        clear_weather_cache()
        self.client = TestClient(app)

    def tearDown(self):
        clear_weather_cache()

    def test_home_endpoint(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"message": "Bangalore Traffic Prediction API is running"})

    @patch("src.app.get_current_bangalore_weather")
    def test_get_current_weather_success(self, mock_weather):
        expected = {
            "city": "Bangalore",
            "weather_condition": "Overcast",
            "weather_code": 3,
            "temperature_c": 22.4,
            "humidity_percent": 68.0,
            "wind_speed_kmh": 11.2,
            "precipitation_mm": 0.0,
            "observed_at": "2026-12-28T20:15",
            "source": "open-meteo",
            "cached": False,
        }
        mock_weather.return_value = expected

        response = self.client.get("/weather/current")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), expected)

    @patch("src.app.get_current_bangalore_weather")
    def test_get_current_weather_service_unavailable(self, mock_weather):
        mock_weather.side_effect = WeatherServiceError("Open-Meteo API request timed out.")

        response = self.client.get("/weather/current")
        self.assertEqual(response.status_code, 503)
        self.assertIn("timed out", response.json()["detail"].lower())

    @patch("src.app.get_current_bangalore_weather")
    def test_predict_with_manual_weather_skips_api_even_if_down(self, mock_weather):
        mock_weather.side_effect = WeatherServiceError("API down")
        payload = make_base_traffic_payload()
        payload["weather_conditions"] = "Rain"

        response = self.client.post("/predict", json=payload)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertIsInstance(body["predicted_congestion"], float)
        self.assertIn(
            body["congestion_level"],
            ("Very Low", "Low", "Moderate", "High", "Very High"),
        )
        self.assertEqual(body["weather_conditions_used"], "Rain")
        self.assertEqual(body["weather_source"], "manual")
        self.assertIsNone(body["current_weather"])
        mock_weather.assert_not_called()

    @patch("src.app.get_current_bangalore_weather")
    def test_predict_without_weather_uses_open_meteo(self, mock_weather):
        weather_data = {
            "city": "Bangalore",
            "weather_condition": "Fog",
            "weather_code": 45,
            "temperature_c": 18.0,
            "humidity_percent": 90.0,
            "wind_speed_kmh": 6.0,
            "precipitation_mm": 0.0,
            "observed_at": "2026-12-28T20:15",
            "source": "open-meteo",
            "cached": False,
        }
        mock_weather.return_value = weather_data
        payload = make_base_traffic_payload()

        response = self.client.post("/predict", json=payload)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertIsInstance(body["predicted_congestion"], float)
        self.assertEqual(body["weather_conditions_used"], "Fog")
        self.assertEqual(body["weather_source"], "open-meteo")
        self.assertEqual(body["current_weather"], weather_data)
        mock_weather.assert_called_once()

    @patch("src.app.get_current_bangalore_weather")
    def test_predict_with_blank_weather_uses_open_meteo(self, mock_weather):
        mock_weather.return_value = {
            "city": "Bangalore",
            "weather_condition": "Clear",
            "weather_code": 0,
            "temperature_c": 24.0,
            "humidity_percent": 50.0,
            "wind_speed_kmh": 8.0,
            "precipitation_mm": 0.0,
            "observed_at": "2026-12-28T20:15",
            "source": "open-meteo",
            "cached": False,
        }
        payload = make_base_traffic_payload()
        payload["weather_conditions"] = "   "

        response = self.client.post("/predict", json=payload)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["weather_conditions_used"], "Clear")
        self.assertEqual(body["weather_source"], "open-meteo")
        mock_weather.assert_called_once()

    @patch("src.app.get_current_bangalore_weather")
    def test_predict_without_weather_returns_503_when_api_fails(self, mock_weather):
        mock_weather.side_effect = WeatherServiceError("Failed to connect to Open-Meteo API.")
        payload = make_base_traffic_payload()

        response = self.client.post("/predict", json=payload)
        self.assertEqual(response.status_code, 503)
        self.assertIn("open-meteo", response.json()["detail"].lower())

    def test_predict_current_weather_route_not_added(self):
        response = self.client.post("/predict/current-weather", json=make_base_traffic_payload())
        self.assertEqual(response.status_code, 404)


if __name__ == "__main__":
    unittest.main()
