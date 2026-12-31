const formatObservedAt = (iso) => {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatSourceLabel = (source) => {
  if (!source) return "Weather API";
  const lower = String(source).toLowerCase();
  if (lower.includes("openweathermap")) return "OpenWeatherMap";
  if (lower.includes("open-meteo") || lower.includes("openmeteo")) {
    return "Open-Meteo";
  }
  return source;
};

function WeatherCard({
  weather,
  loading,
  error,
  onRefresh,
  onApplyCondition,
  appliedCondition,
  compact = false,
}) {
  const canApply =
    Boolean(onApplyCondition) &&
    Boolean(weather?.weatherCondition) &&
    weather.weatherCondition !== appliedCondition;

  return (
    <div className={compact ? "wc-card wc-compact" : "wc-card"}>
      <style>{`
        .wc-card {
          padding: 1.25rem 1.4rem;
          background: rgba(255, 255, 255, 0.95);
          border: 1px solid rgba(77, 15, 246, 0.15);
          border-radius: 20px;
          box-shadow: 0 20px 50px rgba(77, 15, 246, 0.14);
        }
        .wc-compact {
          padding: 0.9rem 1.15rem;
          border-radius: 16px;
          box-shadow: 0 10px 28px rgba(77, 15, 246, 0.12);
        }
        .wc-metrics {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(115px, 1fr));
          gap: 0.65rem;
          margin-top: 0.85rem;
        }
        .wc-metric {
          padding: 0.6rem 0.75rem;
          border-radius: 12px;
          background: rgba(77, 15, 246, 0.06);
        }
        .wc-metric-label {
          font-size: 0.72rem;
          color: #6c5ba8;
          text-transform: uppercase;
          letter-spacing: 0.03em;
        }
        .wc-metric-value {
          font-weight: 700;
          color: #1f1147;
          font-size: 0.98rem;
        }
        .wc-pill {
          display: inline-flex;
          align-items: center;
          gap: 0.3rem;
          padding: 0.18rem 0.6rem;
          border-radius: 999px;
          font-size: 0.72rem;
          font-weight: 600;
          background: rgba(77, 15, 246, 0.1);
          color: #4d0ff6;
        }
        .wc-pill-cache {
          background: #fff3cd;
          color: #664d03;
        }
        .wc-btn {
          color: #4d0ff6;
          border: 1px solid #4d0ff6;
          background: #ffffff;
          font-weight: 600;
          transition: background-color 0.2s ease, color 0.2s ease;
        }
        .wc-btn:hover:not(:disabled) {
          color: #ffffff;
          background: #4d0ff6;
        }
      `}</style>

      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div>
          <h6 className="fw-bold mb-0" style={{ color: "#4d0ff6" }}>
            Current Weather {weather?.city ? `— ${weather.city}` : "— Bangalore"}
          </h6>
          {weather?.observedAt && (
            <div className="small text-muted">
              Observed {formatObservedAt(weather.observedAt)}
            </div>
          )}
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          {weather?.source && (
            <span className="wc-pill">{formatSourceLabel(weather.source)}</span>
          )}
          {weather?.cached && (
            <span className="wc-pill wc-pill-cache">Cached</span>
          )}
          {canApply && (
            <button
              type="button"
              className="btn btn-sm wc-btn"
              onClick={() => onApplyCondition(weather.weatherCondition)}
            >
              Use "{weather.weatherCondition}"
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              className="btn btn-sm wc-btn"
              onClick={onRefresh}
              disabled={loading}
            >
              {loading ? "Loading..." : "Refresh"}
            </button>
          )}
        </div>
      </div>

      {loading && !weather && (
        <div className="d-flex align-items-center gap-2 small text-muted mt-2" role="status">
          <span className="spinner-border spinner-border-sm" aria-hidden="true" />
          <span>Fetching live weather from the ML API...</span>
        </div>
      )}

      {error && !weather && (
        <div className="alert alert-warning py-2 px-3 small mt-2 mb-0" role="alert">
          {error}
        </div>
      )}

      {error && weather && (
        <div className="small text-danger mt-2" role="alert">
          Refresh failed: {error}
        </div>
      )}

      {weather && (
        <div className="wc-metrics">
          <div className="wc-metric">
            <div className="wc-metric-label">Condition</div>
            <div className="wc-metric-value">{weather.weatherCondition || "—"}</div>
          </div>
          <div className="wc-metric">
            <div className="wc-metric-label">Temperature</div>
            <div className="wc-metric-value">
              {weather.temperatureC !== null ? `${weather.temperatureC.toFixed(1)} °C` : "—"}
            </div>
          </div>
          <div className="wc-metric">
            <div className="wc-metric-label">Humidity</div>
            <div className="wc-metric-value">
              {weather.humidityPercent !== null ? `${Math.round(weather.humidityPercent)}%` : "—"}
            </div>
          </div>
          <div className="wc-metric">
            <div className="wc-metric-label">Wind</div>
            <div className="wc-metric-value">
              {weather.windSpeedKmh !== null ? `${weather.windSpeedKmh.toFixed(1)} km/h` : "—"}
            </div>
          </div>
          <div className="wc-metric">
            <div className="wc-metric-label">Precipitation</div>
            <div className="wc-metric-value">
              {weather.precipitationMm !== null ? `${weather.precipitationMm.toFixed(1)} mm` : "—"}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default WeatherCard;
