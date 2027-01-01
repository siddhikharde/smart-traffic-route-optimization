from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import logging
import math
import os
from threading import Lock
import time
from typing import Any, Optional

import httpx


logger = logging.getLogger(__name__)

OPENWEATHER_URL = "https://api.openweathermap.org/data/2.5/weather"
OPENWEATHER_API_KEY_ENV = "OPENWEATHER_API_KEY"
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
BANGALORE_LATITUDE = 12.9716
BANGALORE_LONGITUDE = 77.5946
BANGALORE_TIMEZONE = "Asia/Kolkata"
IST_TIMEZONE = timezone(timedelta(hours=5, minutes=30))
DEFAULT_TIMEOUT_SECONDS = 5.0
DEFAULT_CACHE_TTL_SECONDS = 900.0  # Match Open-Meteo's 15-minute current-weather interval
DEFAULT_MAX_RETRIES = 2
DEFAULT_BACKOFF_BASE_SECONDS = 1.0
DEFAULT_MAX_RETRY_DELAY_SECONDS = 10.0
RETRYABLE_STATUS_CODES = frozenset({429, 500, 502, 503, 504})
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

OPENWEATHER_FOG_CODES = frozenset({701, 741})  # Mist, Fog
OPENWEATHER_OVERCAST_CODES = frozenset({804})  # Overcast clouds

VALID_WEATHER_CONDITIONS = ("Clear", "Overcast", "Fog", "Rain", "Windy")


class WeatherServiceError(Exception):
    """Raised when current weather data cannot be retrieved from Open-Meteo."""


@dataclass(frozen=True)
class WeatherCacheEntry:
    data: dict[str, Any]
    expires_at: float


_cache_lock = Lock()
_fetch_lock = Lock()
_weather_cache: Optional[WeatherCacheEntry] = None


def clear_weather_cache() -> None:
    """Clear the in-memory weather cache."""
    global _weather_cache
    with _cache_lock:
        _weather_cache = None


def _get_cached_weather(allow_stale: bool = False) -> Optional[dict[str, Any]]:
    now = time.monotonic()
    with _cache_lock:
        if _weather_cache is None:
            return None
        if not allow_stale and _weather_cache.expires_at <= now:
            return None
        cached_data = dict(_weather_cache.data)
        cached_data["cached"] = True
        return cached_data


def _parse_retry_after(header_value: Optional[str], max_delay: float) -> Optional[float]:
    """Parse an HTTP Retry-After header (seconds or HTTP-date) clamped to [0, max_delay]."""
    if not header_value:
        return None
    stripped = header_value.strip()
    if not stripped:
        return None

    try:
        delay = float(stripped)
        if not math.isfinite(delay):
            return None
        return min(max(delay, 0.0), max_delay)
    except ValueError:
        pass

    try:
        retry_dt = parsedate_to_datetime(stripped)
        if retry_dt.tzinfo is None:
            retry_dt = retry_dt.replace(tzinfo=timezone.utc)
        delay = (retry_dt - datetime.now(timezone.utc)).total_seconds()
        return min(max(delay, 0.0), max_delay)
    except (TypeError, ValueError, OverflowError):
        return None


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


def map_openweather_to_condition(
    condition_id: int,
    precipitation_mm: float = 0.0,
    wind_speed_kmh: float = 0.0,
) -> str:
    """Map OpenWeatherMap condition IDs and metrics to the trained model's 5 weather categories."""
    if precipitation_mm > 0 or 200 <= condition_id < 600:
        return "Rain"
    if condition_id in OPENWEATHER_FOG_CODES:
        return "Fog"
    if wind_speed_kmh >= WINDY_THRESHOLD_KMH:
        return "Windy"
    if condition_id in OPENWEATHER_OVERCAST_CODES:
        return "Overcast"
    return "Clear"


def _parse_openweather_payload(payload: dict[str, Any]) -> dict[str, Any]:
    weather_list = payload.get("weather")
    main = payload.get("main")
    wind = payload.get("wind")
    dt_value = payload.get("dt")

    if not isinstance(weather_list, list) or not weather_list or not isinstance(weather_list[0], dict):
        raise WeatherServiceError("OpenWeatherMap response is missing 'weather' details.")
    if not isinstance(main, dict) or not isinstance(wind, dict) or dt_value is None:
        raise WeatherServiceError(
            "OpenWeatherMap response is missing required sections ('main', 'wind', or 'dt')."
        )

    weather_id = weather_list[0].get("id")
    temp = main.get("temp")
    humidity = main.get("humidity")
    wind_speed_ms = wind.get("speed")
    if any(value is None for value in (weather_id, temp, humidity, wind_speed_ms)):
        raise WeatherServiceError(
            "OpenWeatherMap response is missing required current weather fields."
        )

    rain = payload.get("rain")
    raw_rain_1h = rain.get("1h") if isinstance(rain, dict) else None

    try:
        weather_code = int(weather_id)
        temperature_c = float(temp)
        humidity_percent = float(humidity)
        wind_speed_kmh = round(float(wind_speed_ms) * 3.6, 2)
        precipitation_mm = float(raw_rain_1h) if raw_rain_1h is not None else 0.0
        observed_at = datetime.fromtimestamp(float(dt_value), tz=IST_TIMEZONE).strftime("%Y-%m-%dT%H:%M")
    except (TypeError, ValueError, OSError, OverflowError) as exc:
        raise WeatherServiceError("OpenWeatherMap returned invalid numeric weather values.") from exc

    weather_condition = map_openweather_to_condition(
        condition_id=weather_code,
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
        "source": "openweathermap",
        "cached": False,
    }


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


def _fetch_json_with_retry(
    provider_name: str,
    url: str,
    params: dict[str, Any],
    timeout: float,
    max_retries: int,
    backoff_base_seconds: float,
    max_retry_delay_seconds: float,
) -> dict[str, Any]:
    for attempt in range(max_retries + 1):
        try:
            response = httpx.get(url, params=params, timeout=timeout)
            response.raise_for_status()
            payload = response.json()
            break
        except httpx.TimeoutException as exc:
            raise WeatherServiceError(f"{provider_name} API request timed out.") from exc
        except httpx.HTTPStatusError as exc:
            status_code = exc.response.status_code
            if status_code in RETRYABLE_STATUS_CODES and attempt < max_retries:
                retry_after = _parse_retry_after(
                    exc.response.headers.get("Retry-After"),
                    max_delay=max_retry_delay_seconds,
                )
                delay = (
                    retry_after
                    if retry_after is not None
                    else min(backoff_base_seconds * (2 ** attempt), max_retry_delay_seconds)
                )
                logger.warning(
                    "%s returned HTTP %s (attempt %s/%s). Retrying in %.2fs.",
                    provider_name,
                    status_code,
                    attempt + 1,
                    max_retries + 1,
                    delay,
                )
                time.sleep(delay)
                continue

            if status_code == 401 and provider_name == "OpenWeatherMap":
                raise WeatherServiceError(
                    "OpenWeatherMap API authentication failed (HTTP 401). "
                    "Verify OPENWEATHER_API_KEY."
                ) from exc
            if status_code == 429:
                raise WeatherServiceError(
                    f"{provider_name} API rate limit exceeded (HTTP 429). Please try again shortly."
                ) from exc
            if status_code in RETRYABLE_STATUS_CODES:
                raise WeatherServiceError(
                    f"{provider_name} API is temporarily unavailable (HTTP {status_code})."
                ) from exc
            raise WeatherServiceError(
                f"{provider_name} API returned HTTP {status_code}."
            ) from exc
        except httpx.RequestError as exc:
            # Avoid embedding raw exception text that could contain query parameters like appid.
            raise WeatherServiceError(
                f"Failed to connect to {provider_name} API ({exc.__class__.__name__})."
            ) from exc
        except ValueError as exc:
            raise WeatherServiceError(f"{provider_name} API returned invalid JSON.") from exc

    if not isinstance(payload, dict):
        raise WeatherServiceError(f"{provider_name} API returned an unexpected payload format.")

    return payload


def _fetch_openweather_weather(
    api_key: str,
    timeout: float,
    max_retries: int,
    backoff_base_seconds: float,
    max_retry_delay_seconds: float,
) -> dict[str, Any]:
    params = {
        "lat": BANGALORE_LATITUDE,
        "lon": BANGALORE_LONGITUDE,
        "units": "metric",
        "appid": api_key,
    }
    payload = _fetch_json_with_retry(
        provider_name="OpenWeatherMap",
        url=OPENWEATHER_URL,
        params=params,
        timeout=timeout,
        max_retries=max_retries,
        backoff_base_seconds=backoff_base_seconds,
        max_retry_delay_seconds=max_retry_delay_seconds,
    )
    return _parse_openweather_payload(payload)


def _fetch_open_meteo_weather(
    timeout: float,
    max_retries: int,
    backoff_base_seconds: float,
    max_retry_delay_seconds: float,
) -> dict[str, Any]:
    params = {
        "latitude": BANGALORE_LATITUDE,
        "longitude": BANGALORE_LONGITUDE,
        "current": "temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
        "timezone": BANGALORE_TIMEZONE,
    }
    payload = _fetch_json_with_retry(
        provider_name="Open-Meteo",
        url=OPEN_METEO_URL,
        params=params,
        timeout=timeout,
        max_retries=max_retries,
        backoff_base_seconds=backoff_base_seconds,
        max_retry_delay_seconds=max_retry_delay_seconds,
    )
    return _parse_open_meteo_payload(payload)


def get_current_bangalore_weather(
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    cache_ttl_seconds: float = DEFAULT_CACHE_TTL_SECONDS,
    use_cache: bool = True,
    max_retries: int = DEFAULT_MAX_RETRIES,
    backoff_base_seconds: float = DEFAULT_BACKOFF_BASE_SECONDS,
    max_retry_delay_seconds: float = DEFAULT_MAX_RETRY_DELAY_SECONDS,
) -> dict[str, Any]:
    """Fetch current Bangalore weather using OpenWeatherMap (primary) with Open-Meteo fallback."""
    global _weather_cache

    if use_cache and cache_ttl_seconds > 0:
        cached = _get_cached_weather(allow_stale=False)
        if cached is not None:
            return cached

    safe_retries = max(0, max_retries)
    safe_backoff = max(0.0, backoff_base_seconds)
    safe_max_delay = max(0.0, max_retry_delay_seconds)

    with _fetch_lock:
        # Re-check cache after acquiring the fetch lock so concurrent requests share one refresh.
        if use_cache and cache_ttl_seconds > 0:
            cached = _get_cached_weather(allow_stale=False)
            if cached is not None:
                return cached

        weather_data: Optional[dict[str, Any]] = None
        provider_errors: list[str] = []
        api_key = os.getenv(OPENWEATHER_API_KEY_ENV, "").strip()

        if api_key:
            try:
                weather_data = _fetch_openweather_weather(
                    api_key=api_key,
                    timeout=timeout,
                    max_retries=safe_retries,
                    backoff_base_seconds=safe_backoff,
                    max_retry_delay_seconds=safe_max_delay,
                )
            except WeatherServiceError as exc:
                provider_errors.append(str(exc))
                logger.warning(
                    "OpenWeatherMap fetch failed; falling back to Open-Meteo: %s",
                    exc,
                )

        if weather_data is None:
            try:
                weather_data = _fetch_open_meteo_weather(
                    timeout=timeout,
                    max_retries=safe_retries,
                    backoff_base_seconds=safe_backoff,
                    max_retry_delay_seconds=safe_max_delay,
                )
            except WeatherServiceError as exc:
                provider_errors.append(str(exc))

        if weather_data is None:
            combined_error = " ".join(provider_errors)
            stale = _get_cached_weather(allow_stale=True)
            if stale is not None:
                logger.warning(
                    "Serving stale cached Bangalore weather because all weather providers failed: %s",
                    combined_error,
                )
                return stale
            raise WeatherServiceError(
                f"{combined_error} No cached weather data is available."
            )

        with _cache_lock:
            _weather_cache = WeatherCacheEntry(
                data=dict(weather_data),
                expires_at=time.monotonic() + max(0.0, cache_ttl_seconds),
            )

        return weather_data
