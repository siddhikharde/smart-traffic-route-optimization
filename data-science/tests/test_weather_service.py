from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
import os
import sys
from pathlib import Path
import time
import unittest
from unittest.mock import MagicMock, call, patch

import httpx
from fastapi.testclient import TestClient

# Allow importing `src` when running tests from the repo root or data-science/
DATA_SCIENCE_DIR = Path(__file__).resolve().parent.parent
if str(DATA_SCIENCE_DIR) not in sys.path:
    sys.path.insert(0, str(DATA_SCIENCE_DIR))

from src.app import app
from src.weather_service import (
    DEFAULT_CACHE_TTL_SECONDS,
    OPENWEATHER_API_KEY_ENV,
    OPENWEATHER_URL,
    OPEN_METEO_URL,
    RAIN_WMO_CODES,
    WeatherServiceError,
    clear_weather_cache,
    get_current_bangalore_weather,
    map_openweather_to_condition,
    map_weather_to_condition,
)


SAMPLE_OPENWEATHER_PAYLOAD = {
    "weather": [{"id": 804, "main": "Clouds", "description": "overcast clouds"}],
    "main": {"temp": 23.5, "humidity": 65},
    "wind": {"speed": 4.0},  # 14.4 km/h
    "dt": 1766933100,  # UTC timestamp -> formatted in IST
}

EXPECTED_WEATHER_KEYS = {
    "city",
    "weather_condition",
    "weather_code",
    "temperature_c",
    "humidity_percent",
    "wind_speed_kmh",
    "precipitation_mm",
    "observed_at",
    "source",
    "cached",
}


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


def make_mock_response(payload=None, status_code=200, json_error=None, headers=None):
    response = MagicMock(spec=httpx.Response)
    response.status_code = status_code
    response.headers = httpx.Headers(headers or {})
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
        self._env_patcher = patch.dict(os.environ, {}, clear=False)
        self._env_patcher.start()
        os.environ.pop(OPENWEATHER_API_KEY_ENV, None)

    def tearDown(self):
        self._env_patcher.stop()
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

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_http_error_raises_service_error(self, mock_get, mock_sleep):
        mock_get.return_value = make_mock_response(status_code=500)
        with self.assertRaises(WeatherServiceError) as ctx:
            get_current_bangalore_weather(use_cache=False, max_retries=2)
        self.assertIn("500", str(ctx.exception))
        self.assertIn("no cached weather data", str(ctx.exception).lower())
        self.assertEqual(mock_get.call_count, 3)
        self.assertEqual(mock_sleep.call_args_list, [call(1.0), call(2.0)])

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_retry_on_429_with_exponential_backoff_then_succeed(self, mock_get, mock_sleep):
        mock_get.side_effect = [
            make_mock_response(status_code=429),
            make_mock_response(status_code=429),
            make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD),
        ]

        result = get_current_bangalore_weather(
            use_cache=False,
            max_retries=2,
            backoff_base_seconds=1.0,
            max_retry_delay_seconds=10.0,
        )

        self.assertEqual(result["weather_condition"], "Overcast")
        self.assertFalse(result["cached"])
        self.assertEqual(mock_get.call_count, 3)
        self.assertEqual(mock_sleep.call_args_list, [call(1.0), call(2.0)])

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_retry_on_temporary_server_errors(self, mock_get, mock_sleep):
        for status_code in (500, 502, 503, 504):
            with self.subTest(status_code=status_code):
                clear_weather_cache()
                mock_get.reset_mock()
                mock_sleep.reset_mock()
                mock_get.side_effect = [
                    make_mock_response(status_code=status_code),
                    make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD),
                ]

                result = get_current_bangalore_weather(use_cache=False, max_retries=1)
                self.assertEqual(result["weather_condition"], "Overcast")
                self.assertEqual(mock_get.call_count, 2)
                mock_sleep.assert_called_once_with(1.0)

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_respects_numeric_retry_after_header(self, mock_get, mock_sleep):
        mock_get.side_effect = [
            make_mock_response(status_code=429, headers={"Retry-After": "3"}),
            make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD),
        ]

        result = get_current_bangalore_weather(
            use_cache=False,
            max_retries=1,
            max_retry_delay_seconds=10.0,
        )

        self.assertEqual(result["weather_condition"], "Overcast")
        mock_sleep.assert_called_once_with(3.0)

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_respects_http_date_retry_after_and_caps_delay(self, mock_get, mock_sleep):
        future_date = format_datetime(datetime.now(timezone.utc) + timedelta(seconds=60), usegmt=True)
        mock_get.side_effect = [
            make_mock_response(status_code=429, headers={"Retry-After": future_date}),
            make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD),
        ]

        get_current_bangalore_weather(
            use_cache=False,
            max_retries=1,
            max_retry_delay_seconds=5.0,
        )

        mock_sleep.assert_called_once_with(5.0)

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_non_retryable_4xx_fails_immediately(self, mock_get, mock_sleep):
        mock_get.return_value = make_mock_response(status_code=400)

        with self.assertRaises(WeatherServiceError) as ctx:
            get_current_bangalore_weather(use_cache=False, max_retries=2)

        self.assertIn("400", str(ctx.exception))
        self.assertEqual(mock_get.call_count, 1)
        mock_sleep.assert_not_called()

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_429_without_cache_raises_clear_error(self, mock_get, mock_sleep):
        mock_get.return_value = make_mock_response(status_code=429)

        with self.assertRaises(WeatherServiceError) as ctx:
            get_current_bangalore_weather(max_retries=2)

        message = str(ctx.exception).lower()
        self.assertIn("rate limit", message)
        self.assertIn("429", message)
        self.assertIn("no cached weather data", message)
        self.assertEqual(mock_get.call_count, 3)

    @patch("src.weather_service.httpx.get")
    def test_stale_cache_fallback_on_429_after_expiry(self, mock_get):
        mock_get.side_effect = [
            make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD),
            make_mock_response(status_code=429),
            make_mock_response(status_code=429),
        ]

        fresh = get_current_bangalore_weather(cache_ttl_seconds=0.01, max_retries=1)
        self.assertFalse(fresh["cached"])
        time.sleep(0.05)

        with patch("src.weather_service.time.sleep") as mock_sleep:
            fallback = get_current_bangalore_weather(cache_ttl_seconds=60, max_retries=1)
            mock_sleep.assert_called_once_with(1.0)
        self.assertTrue(fallback["cached"])
        self.assertEqual(fallback["weather_condition"], fresh["weather_condition"])
        self.assertEqual(fallback["observed_at"], fresh["observed_at"])
        self.assertEqual(fallback["temperature_c"], fresh["temperature_c"])
        self.assertEqual(mock_get.call_count, 3)

    @patch("src.weather_service.httpx.get")
    def test_stale_cache_fallback_on_timeout(self, mock_get):
        mock_get.side_effect = [
            make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD),
            httpx.TimeoutException("Timed out"),
        ]

        fresh = get_current_bangalore_weather(cache_ttl_seconds=60)
        fallback = get_current_bangalore_weather(use_cache=False)

        self.assertFalse(fresh["cached"])
        self.assertTrue(fallback["cached"])
        self.assertEqual(fallback["weather_condition"], fresh["weather_condition"])

    def test_default_cache_ttl_is_15_minutes(self):
        self.assertEqual(DEFAULT_CACHE_TTL_SECONDS, 900.0)

    @patch("src.weather_service.httpx.get")
    def test_concurrent_requests_share_single_fetch(self, mock_get):
        def delayed_response(*args, **kwargs):
            time.sleep(0.05)
            return make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD)

        mock_get.side_effect = delayed_response

        with ThreadPoolExecutor(max_workers=5) as executor:
            results = list(
                executor.map(lambda _: get_current_bangalore_weather(cache_ttl_seconds=60), range(5))
            )

        self.assertEqual(mock_get.call_count, 1)
        self.assertEqual(sum(1 for r in results if not r["cached"]), 1)
        self.assertEqual(sum(1 for r in results if r["cached"]), 4)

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

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_get_current_weather_returns_503_with_clear_429_message(self, mock_get, mock_sleep):
        mock_get.return_value = make_mock_response(status_code=429)

        with patch.dict(os.environ, {OPENWEATHER_API_KEY_ENV: ""}):
            response = self.client.get("/weather/current")
        self.assertEqual(response.status_code, 503)
        detail = response.json()["detail"].lower()
        self.assertIn("429", detail)
        self.assertIn("no cached weather data", detail)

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
    def test_predict_without_weather_reports_openweathermap_source(self, mock_weather):
        weather_data = {
            "city": "Bangalore",
            "weather_condition": "Overcast",
            "weather_code": 804,
            "temperature_c": 23.5,
            "humidity_percent": 65.0,
            "wind_speed_kmh": 14.4,
            "precipitation_mm": 0.0,
            "observed_at": "2026-12-30T13:45",
            "source": "openweathermap",
            "cached": True,
        }
        mock_weather.return_value = weather_data
        payload = make_base_traffic_payload()

        response = self.client.post("/predict", json=payload)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["weather_conditions_used"], "Overcast")
        self.assertEqual(body["weather_source"], "openweathermap")
        self.assertEqual(body["current_weather"], weather_data)
        mock_weather.assert_called_once()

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


class TestOpenWeatherMapProvider(unittest.TestCase):
    TEST_API_KEY = "super-secret-test-key"

    def setUp(self):
        clear_weather_cache()
        self._env_patcher = patch.dict(
            os.environ,
            {OPENWEATHER_API_KEY_ENV: self.TEST_API_KEY},
            clear=False,
        )
        self._env_patcher.start()

    def tearDown(self):
        self._env_patcher.stop()
        clear_weather_cache()

    def test_map_openweather_conditions(self):
        for code in (200, 211, 300, 310, 500, 502, 531):
            with self.subTest(condition_id=code):
                self.assertEqual(map_openweather_to_condition(code, 0.0, 5.0), "Rain")
        self.assertEqual(map_openweather_to_condition(800, 0.5, 5.0), "Rain")
        self.assertEqual(map_openweather_to_condition(741, 0.0, 30.0), "Fog")
        self.assertEqual(map_openweather_to_condition(701, 0.0, 10.0), "Fog")
        self.assertEqual(map_openweather_to_condition(800, 0.0, 25.0), "Windy")
        self.assertEqual(map_openweather_to_condition(804, 0.0, 24.9), "Overcast")
        for code in (800, 801, 802, 803):
            with self.subTest(condition_id=code):
                self.assertEqual(map_openweather_to_condition(code, 0.0, 10.0), "Clear")

    @patch("src.weather_service.httpx.get")
    def test_primary_openweathermap_succeeds_without_calling_open_meteo(self, mock_get):
        mock_get.return_value = make_mock_response(SAMPLE_OPENWEATHER_PAYLOAD)

        result = get_current_bangalore_weather(use_cache=False)

        self.assertEqual(mock_get.call_count, 1)
        called_url = mock_get.call_args.args[0]
        called_params = mock_get.call_args.kwargs["params"]
        self.assertEqual(called_url, OPENWEATHER_URL)
        self.assertEqual(called_params["appid"], self.TEST_API_KEY)
        self.assertEqual(set(result.keys()), EXPECTED_WEATHER_KEYS)
        self.assertEqual(result["city"], "Bangalore")
        self.assertEqual(result["weather_condition"], "Overcast")
        self.assertEqual(result["weather_code"], 804)
        self.assertEqual(result["temperature_c"], 23.5)
        self.assertEqual(result["humidity_percent"], 65.0)
        self.assertEqual(result["wind_speed_kmh"], 14.4)
        self.assertEqual(result["precipitation_mm"], 0.0)
        self.assertEqual(result["source"], "openweathermap")
        self.assertFalse(result["cached"])

    @patch("src.weather_service.httpx.get")
    def test_openweathermap_rain_1h_parsed(self, mock_get):
        rain_payload = dict(SAMPLE_OPENWEATHER_PAYLOAD)
        rain_payload["weather"] = [{"id": 500, "main": "Rain"}]
        rain_payload["rain"] = {"1h": 2.4}
        mock_get.return_value = make_mock_response(rain_payload)

        result = get_current_bangalore_weather(use_cache=False)

        self.assertEqual(result["weather_condition"], "Rain")
        self.assertEqual(result["precipitation_mm"], 2.4)
        self.assertEqual(result["source"], "openweathermap")

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_openweathermap_401_falls_back_to_open_meteo_immediately(self, mock_get, mock_sleep):
        mock_get.side_effect = [
            make_mock_response(status_code=401),
            make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD),
        ]

        result = get_current_bangalore_weather(use_cache=False, max_retries=2)

        self.assertEqual(result["source"], "open-meteo")
        self.assertEqual(result["weather_condition"], "Overcast")
        self.assertEqual(mock_get.call_count, 2)
        self.assertEqual(mock_get.call_args_list[0].args[0], OPENWEATHER_URL)
        self.assertEqual(mock_get.call_args_list[1].args[0], OPEN_METEO_URL)
        mock_sleep.assert_not_called()

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_openweathermap_429_falls_back_to_open_meteo(self, mock_get, mock_sleep):
        mock_get.side_effect = [
            make_mock_response(status_code=429),
            make_mock_response(status_code=429),
            make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD),
        ]

        result = get_current_bangalore_weather(use_cache=False, max_retries=1)

        self.assertEqual(result["source"], "open-meteo")
        self.assertEqual(mock_get.call_count, 3)
        mock_sleep.assert_called_once_with(1.0)

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_both_providers_fail_without_cache_raises_combined_error_without_secret(
        self, mock_get, mock_sleep
    ):
        request = httpx.Request(
            "GET", f"{OPENWEATHER_URL}?appid={self.TEST_API_KEY}"
        )
        mock_get.side_effect = [
            httpx.ConnectError(f"Failed for {OPENWEATHER_URL}?appid={self.TEST_API_KEY}", request=request),
            make_mock_response(status_code=429),
        ]

        with self.assertRaises(WeatherServiceError) as ctx:
            get_current_bangalore_weather(use_cache=False, max_retries=0)

        message = str(ctx.exception)
        self.assertIn("OpenWeatherMap", message)
        self.assertIn("Open-Meteo", message)
        self.assertIn("No cached weather data is available.", message)
        self.assertNotIn(self.TEST_API_KEY, message)

    @patch("src.weather_service.time.sleep")
    @patch("src.weather_service.httpx.get")
    def test_both_providers_fail_uses_stale_cache(self, mock_get, mock_sleep):
        mock_get.side_effect = [
            make_mock_response(SAMPLE_OPENWEATHER_PAYLOAD),
            make_mock_response(status_code=503),
            make_mock_response(status_code=429),
        ]

        fresh = get_current_bangalore_weather(cache_ttl_seconds=60, max_retries=0)
        fallback = get_current_bangalore_weather(use_cache=False, max_retries=0)

        self.assertEqual(fresh["source"], "openweathermap")
        self.assertFalse(fresh["cached"])
        self.assertEqual(fallback["source"], "openweathermap")
        self.assertTrue(fallback["cached"])

    @patch("src.weather_service.httpx.get")
    def test_missing_api_key_uses_open_meteo_directly(self, mock_get):
        os.environ.pop(OPENWEATHER_API_KEY_ENV, None)
        mock_get.return_value = make_mock_response(SAMPLE_OPEN_METEO_PAYLOAD)

        result = get_current_bangalore_weather(use_cache=False)

        self.assertEqual(mock_get.call_count, 1)
        self.assertEqual(mock_get.call_args.args[0], OPEN_METEO_URL)
        self.assertEqual(result["source"], "open-meteo")


if __name__ == "__main__":
    unittest.main()
