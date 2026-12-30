from dataclasses import dataclass
from threading import Lock
import time
from typing import Any, Optional

import httpx


OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
BANGALORE_LATITUDE = 12.9716
BANGALORE_LONGITUDE = 77.5946
BANGALORE_TIMEZONE = "Asia/Kolkata"
DEFAULT_TIMEOUT_SECONDS = 5.0
DEFAULT_CACHE_TTL_SECONDS = 300.0
WINDY_THRESHOLD_KMH = 25.0

RAIN_WMO_CODES = frozenset({
    51, 53, 55,  # Drizzle: light, moderate, dense
    56, 57,      # Freezing drizzle: light, dense
    61, 63, 65,  # Rain: slight, moderate, heavy
    66, 67,      # Freezing rain: light, heavy
    80, 81, 82,  # Rain showers: slight, moderate, violent
    95, 96, 99,  # Thunderstorm: slight/moderate, with hail
})

FOG_WMO_CODES = frozenset({45, 48})
OVERCAST_WMO_CODES = frozenset({3})
CLEAR_WMO_CODES = frozenset({0, 1, 2})

VALID_WEATHER_CONDITIONS = ("Clear", "Overcast", "Fog", "Rain", "Windy")


class WeatherServiceError(Exception):
    """Raised when current weather data cannot be retrieved from Open-Meteo."""


@dataclass(frozen=True)
class WeatherCacheEntry:
    data: dict[str, Any]
    expires_at: float


_cache_lock = Lock()
_weather_cache: Optional[WeatherCacheEntry] = None


def clear_weather_cache() -> None:
    """Clear the in-memory weather cache."""
    global _weather_cache
    with _cache_lock:
        _weather_cache = None


def map_weather_to_condition(
    weather_code: int,
    precipitation_mm: float = 0.0,
    wind_speed_kmh: float = 0.0,
) -> str:
    """Map Open-Meteo weather metrics to the trained model's 5 weather categories."""
    if precipitation_mm > 0 or weather_code in RAIN_WMO_CODES:
        return "Rain"
    if weather_code in FOG_WMO_CODES:
        return "Fog"
    if wind_speed_kmh >= WINDY_THRESHOLD_KMH:
        return "Windy"
    if weather_code in OVERCAST_WMO_CODES:
        return "Overcast"
    if weather_code in CLEAR_WMO_CODES:
        return "Clear"
    return "Clear"


def _parse_open_meteo_payload(payload: dict[str, Any]) -> dict[str, Any]:
    current = payload.get("current")
    if not isinstance(current, dict):
        raise WeatherServiceError("Open-Meteo response is missing the 'current' object.")

    required_fields = (
        "weather_code",
        "temperature_2m",
        "relative_humidity_2m",
        "wind_speed_10m",
        "precipitation",
        "time",
    )
    missing = [field for field in required_fields if field not in current or current[field] is None]
    if missing:
        raise WeatherServiceError(
            f"Open-Meteo response is missing required current weather fields: {', '.join(missing)}."
        )

    try:
        weather_code = int(current["weather_code"])
        temperature_c = float(current["temperature_2m"])
        humidity_percent = float(current["relative_humidity_2m"])
        wind_speed_kmh = float(current["wind_speed_10m"])
        precipitation_mm = float(current["precipitation"])
        observed_at = str(current["time"])
    except (TypeError, ValueError) as exc:
        raise WeatherServiceError("Open-Meteo returned invalid numeric weather values.") from exc

    weather_condition = map_weather_to_condition(
        weather_code=weather_code,
        precipitation_mm=precipitation_mm,
        wind_speed_kmh=wind_speed_kmh,
    )

    return {
        "city": "Bangalore",
        "weather_condition": weather_condition,
        "weather_code": weather_code,
        "temperature_c": temperature_c,
        "humidity_percent": humidity_percent,
        "wind_speed_kmh": wind_speed_kmh,
        "precipitation_mm": precipitation_mm,
        "observed_at": observed_at,
        "source": "open-meteo",
        "cached": False,
    }


def get_current_bangalore_weather(
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    cache_ttl_seconds: float = DEFAULT_CACHE_TTL_SECONDS,
    use_cache: bool = True,
) -> dict[str, Any]:
    """Fetch current Bangalore weather from Open-Meteo with optional TTL caching."""
    global _weather_cache

    now = time.monotonic()
    if use_cache and cache_ttl_seconds > 0:
        with _cache_lock:
            if _weather_cache is not None and _weather_cache.expires_at > now:
                cached_data = dict(_weather_cache.data)
                cached_data["cached"] = True
                return cached_data

    params = {
        "latitude": BANGALORE_LATITUDE,
        "longitude": BANGALORE_LONGITUDE,
        "current": "temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
        "timezone": BANGALORE_TIMEZONE,
    }

    try:
        response = httpx.get(OPEN_METEO_URL, params=params, timeout=timeout)
        response.raise_for_status()
        payload = response.json()
    except httpx.TimeoutException as exc:
        raise WeatherServiceError("Open-Meteo API request timed out.") from exc
    except httpx.HTTPStatusError as exc:
        raise WeatherServiceError(
            f"Open-Meteo API returned HTTP {exc.response.status_code}."
        ) from exc
    except httpx.RequestError as exc:
        raise WeatherServiceError(f"Failed to connect to Open-Meteo API: {exc}") from exc
    except ValueError as exc:
        raise WeatherServiceError("Open-Meteo API returned invalid JSON.") from exc

    if not isinstance(payload, dict):
        raise WeatherServiceError("Open-Meteo API returned an unexpected payload format.")

    weather_data = _parse_open_meteo_payload(payload)

    if cache_ttl_seconds > 0:
        with _cache_lock:
            _weather_cache = WeatherCacheEntry(
                data=dict(weather_data),
                expires_at=time.monotonic() + cache_ttl_seconds,
            )

    return weather_data
