import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import WeatherCard from "../components/WeatherCard";
import {
  AREA_OPTIONS,
  buildDefaultTrafficInput,
  checkTrafficStatus,
  DAYS_OF_WEEK,
  fetchCurrentWeather,
  predictTraffic,
  ROAD_INTERSECTION_OPTIONS,
  ROADWORK_OPTIONS,
  WEATHER_OPTIONS,
} from "../api/traffic";
import { getCongestionMeta, isHighCongestion } from "../utils/congestion";

const toDateInputValue = (year, month, day) => {
  const y = String(year).padStart(4, "0");
  const m = String(month).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const getGuidance = (level) => {
  switch (level) {
    case "Very Low":
      return "Roads are moving freely. This is an ideal time to travel on this corridor.";
    case "Low":
      return "Traffic is light with smooth flow expected along this road.";
    case "Moderate":
      return "Some slowdowns are likely. Compare alternative routes before leaving.";
    case "High":
      return "Heavy congestion is predicted. Consider an alternative route or leaving later.";
    case "Very High":
      return "Severe congestion is predicted. Check the Route Planner to find a faster corridor.";
    default:
      return "Use the Route Planner to compare alternative driving routes with live road speeds.";
  }
};

function TrafficPrediction() {
  const navigate = useNavigate();

  const [form, setForm] = useState(() => buildDefaultTrafficInput());
  const [dateValue, setDateValue] = useState(() => {
    const initial = buildDefaultTrafficInput();
    return toDateInputValue(initial.year, initial.month, initial.day);
  });

  // Backend health status
  const [apiStatus, setApiStatus] = useState("checking"); // "checking" | "online" | "offline"

  // Live weather state (from FastAPI GET /weather/current)
  const [weather, setWeather] = useState(null);
  const [weatherLoading, setWeatherLoading] = useState(true);
  const [weatherError, setWeatherError] = useState("");
  const [weatherAutoApplied, setWeatherAutoApplied] = useState(false);

  // Prediction state (from Spring Boot POST /api/traffic/predict)
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [prediction, setPrediction] = useState(null);
  const [submittedTraffic, setSubmittedTraffic] = useState(null);

  const loadWeather = useCallback(async ({ applyIfValid = false } = {}) => {
    setWeatherLoading(true);
    setWeatherError("");
    try {
      const data = await fetchCurrentWeather();
      setWeather(data);
      if (
        applyIfValid &&
        data.weatherCondition &&
        WEATHER_OPTIONS.includes(data.weatherCondition)
      ) {
        setForm((prev) => ({
          ...prev,
          weatherConditions: data.weatherCondition,
        }));
        setWeatherAutoApplied(true);
      }
    } catch (err) {
      setWeatherError(err.message || "Unable to fetch current weather.");
    } finally {
      setWeatherLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    checkTrafficStatus()
      .then(() => {
        if (active) setApiStatus("online");
      })
      .catch(() => {
        if (active) setApiStatus("offline");
      });

    fetchCurrentWeather()
      .then((data) => {
        if (!active) return;
        setWeather(data);
        if (
          data.weatherCondition &&
          WEATHER_OPTIONS.includes(data.weatherCondition)
        ) {
          setForm((prev) => ({
            ...prev,
            weatherConditions: data.weatherCondition,
          }));
          setWeatherAutoApplied(true);
        }
      })
      .catch((err) => {
        if (!active) return;
        setWeatherError(err.message || "Unable to fetch current weather.");
      })
      .finally(() => {
        if (active) setWeatherLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const updateField = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field === "weatherConditions") {
      setWeatherAutoApplied(false);
    }
  };

  const handleDateChange = (e) => {
    const val = e.target.value;
    setDateValue(val);
    if (!val) return;
    const [y, m, d] = val.split("-").map(Number);
    const parsed = new Date(y, m - 1, d);
    if (Number.isNaN(parsed.getTime())) return;
    setForm((prev) => ({
      ...prev,
      year: y,
      month: m,
      day: d,
      dayOfWeek: DAYS_OF_WEEK[parsed.getDay()],
    }));
  };

  const handleApplyLiveWeather = (condition) => {
    if (!WEATHER_OPTIONS.includes(condition)) return;
    setForm((prev) => ({ ...prev, weatherConditions: condition }));
    setWeatherAutoApplied(true);
  };

  const handleReset = () => {
    const defaults = buildDefaultTrafficInput();
    if (weather?.weatherCondition && WEATHER_OPTIONS.includes(weather.weatherCondition)) {
      defaults.weatherConditions = weather.weatherCondition;
      setWeatherAutoApplied(true);
    } else {
      setWeatherAutoApplied(false);
    }
    setForm(defaults);
    setDateValue(toDateInputValue(defaults.year, defaults.month, defaults.day));
    setError("");
    setPrediction(null);
    setSubmittedTraffic(null);
  };

  const validateForm = () => {
    if (!form.areaName.trim() || !form.roadIntersectionName.trim()) {
      return "Please select both an area and a road/intersection.";
    }
    const nonNegativeFields = [
      ["trafficVolume", "Traffic Volume"],
      ["averageSpeed", "Average Speed"],
      ["incidentReports", "Incident Reports"],
      ["pedestrianAndCyclistCount", "Pedestrians / Cyclists"],
    ];
    for (const [key, label] of nonNegativeFields) {
      const n = Number(form[key]);
      if (!Number.isFinite(n) || n < 0) {
        return `${label} must be a non-negative number.`;
      }
    }
    const percentFields = [
      ["publicTransportUsage", "Public Transport Usage"],
      ["trafficSignalCompliance", "Traffic Signal Compliance"],
      ["parkingUsage", "Parking Usage"],
    ];
    for (const [key, label] of percentFields) {
      const n = Number(form[key]);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        return `${label} must be between 0 and 100.`;
      }
    }
    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    const snapshot = {
      ...form,
      trafficVolume: Number(form.trafficVolume),
      averageSpeed: Number(form.averageSpeed),
      incidentReports: Math.round(Number(form.incidentReports)),
      publicTransportUsage: Number(form.publicTransportUsage),
      trafficSignalCompliance: Number(form.trafficSignalCompliance),
      parkingUsage: Number(form.parkingUsage),
      pedestrianAndCyclistCount: Math.round(Number(form.pedestrianAndCyclistCount)),
    };

    try {
      setLoading(true);
      const data = await predictTraffic(snapshot);
      setApiStatus("online");
      setPrediction(data);
      setSubmittedTraffic(snapshot);

      // If Spring Boot ever forwards currentWeather from FastAPI, surface it immediately.
      if (data.currentWeather) {
        setWeather(data.currentWeather);
        setWeatherError("");
      }
    } catch (err) {
      console.error("Traffic prediction error:", err);
      if (err.message?.includes("Cannot reach the Spring Boot backend")) {
        setApiStatus("offline");
      }
      setError(err.message || "Prediction request failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handlePlanRoute = () => {
    const targetTraffic = submittedTraffic || form;
    navigate("/planner", {
      state: {
        traffic: targetTraffic,
        prediction,
        fromPredictionPage: true,
      },
    });
  };

  const meta = prediction ? getCongestionMeta(prediction.congestionLevel) : null;
  const clampedScore = prediction
    ? Math.max(0, Math.min(100, prediction.predictedCongestion))
    : 0;
  const activeWeather = prediction?.currentWeather || weather;

  return (
    <div className="tp-page">
      <style>{`
        .tp-page {
          overflow-x: hidden;
          min-height: 100vh;
          padding: 110px 0 60px;
          background: linear-gradient(135deg, #f1edff 0%, #c9b8ff 50%, #9d80f9 100%);
        }

        .tp-card {
          padding: 1.75rem;
          background: rgba(255, 255, 255, 0.95);
          border: 1px solid rgba(77, 15, 246, 0.15);
          border-radius: 20px;
          box-shadow: 0 20px 50px rgba(77, 15, 246, 0.2);
        }

        .tp-fade {
          animation: tpFadeUp 0.6s cubic-bezier(0.22, 1, 0.36, 1) both;
        }

        @keyframes tpFadeUp {
          from { opacity: 0; transform: translateY(30px); }
          to { opacity: 1; transform: translateY(0); }
        }

        .tp-status-pill {
          display: inline-flex;
          align-items: center;
          gap: 0.4rem;
          padding: 0.25rem 0.75rem;
          border-radius: 999px;
          font-size: 0.78rem;
          font-weight: 600;
          margin-top: 0.6rem;
        }
        .tp-status-online {
          color: #0a5c45;
          background: #d8fbef;
          border: 1px solid #0fb98d;
        }
        .tp-status-offline {
          color: #842029;
          background: #f8d7da;
          border: 1px solid #dc3545;
        }
        .tp-status-checking {
          color: #4d0ff6;
          background: rgba(255, 255, 255, 0.85);
          border: 1px solid rgba(77, 15, 246, 0.3);
        }

        .tp-form .form-control:focus,
        .tp-form .form-select:focus {
          border-color: #4d0ff6 !important;
          box-shadow: 0 0 0 0.25rem rgba(77, 15, 246, 0.2) !important;
        }

        .tp-btn {
          color: #ffffff;
          background-color: #4d0ff6;
          border: 2px solid #4d0ff6;
          transition: transform 0.2s ease, background-color 0.2s ease, color 0.2s ease;
        }
        .tp-btn:hover:not(:disabled) {
          color: #4d0ff6;
          background-color: #ffffff;
          transform: translateY(-2px);
        }

        .tp-btn-outline {
          color: #4d0ff6;
          background-color: transparent;
          border: 2px solid #4d0ff6;
          transition: background-color 0.2s ease, color 0.2s ease;
        }
        .tp-btn-outline:hover:not(:disabled) {
          color: #ffffff;
          background-color: #4d0ff6;
        }

        .tp-score-value {
          font-size: 3rem;
          font-weight: 800;
          line-height: 1;
        }

        .tp-meter {
          height: 14px;
          border-radius: 999px;
          background: rgba(77, 15, 246, 0.12);
          overflow: hidden;
        }

        .tp-meter-fill {
          height: 100%;
          border-radius: 999px;
          transition: width 0.5s ease;
        }

        .tp-summary-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 0.65rem;
        }

        .tp-summary-box {
          padding: 0.65rem 0.8rem;
          border-radius: 12px;
          background: rgba(77, 15, 246, 0.06);
        }

        .tp-model-strip {
          padding: 0.9rem 1.2rem;
          border-radius: 14px;
          background: rgba(255, 255, 255, 0.82);
          border: 1px solid rgba(77, 15, 246, 0.15);
          font-size: 0.85rem;
          color: #3f2b7a;
        }

        @media (prefers-reduced-motion: reduce) {
          .tp-fade { animation: none; }
          .tp-btn, .tp-btn-outline, .tp-meter-fill { transition: none; }
        }
      `}</style>

      <div className="container">
        {/* Heading */}
        <div className="text-center mb-4 tp-fade">
          <h1 className="fw-bold" style={{ color: "#4d0ff6" }}>
            Traffic Prediction
          </h1>
          <p className="lead mb-0" style={{ color: "#4d0ff6", fontWeight: 500 }}>
            Predict Bangalore road congestion using the live Random Forest ML model
          </p>
          <div>
            <span
              className={`tp-status-pill ${
                apiStatus === "online"
                  ? "tp-status-online"
                  : apiStatus === "offline"
                    ? "tp-status-offline"
                    : "tp-status-checking"
              }`}
            >
              {apiStatus === "online" && "● Backend connected"}
              {apiStatus === "offline" && "● Backend unreachable — server may be waking up"}
              {apiStatus === "checking" && "○ Checking backend status..."}
            </span>
          </div>
        </div>

        {/* Live Weather */}
        <div className="tp-fade mb-4">
          <WeatherCard
            weather={activeWeather}
            loading={weatherLoading}
            error={weatherError}
            onRefresh={() => loadWeather({ applyIfValid: false })}
            onApplyCondition={handleApplyLiveWeather}
            appliedCondition={form.weatherConditions}
          />
        </div>

        <div className="row g-4 tp-fade">
          {/* Input form */}
          <div className="col-12 col-lg-7">
            <div className="tp-card h-100">
              <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
                <h5 className="fw-bold mb-0" style={{ color: "#4d0ff6" }}>
                  Traffic Conditions
                </h5>
                <button
                  type="button"
                  className="btn btn-sm tp-btn-outline"
                  onClick={handleReset}
                  disabled={loading}
                >
                  Reset defaults
                </button>
              </div>

              <form onSubmit={handleSubmit} noValidate className="tp-form">
                <div className="row g-3">
                  <div className="col-12 col-md-6">
                    <label htmlFor="tp-area" className="form-label small fw-semibold mb-1">
                      Area Name
                    </label>
                    <select
                      id="tp-area"
                      className="form-select"
                      value={form.areaName}
                      onChange={(e) => updateField("areaName", e.target.value)}
                    >
                      {AREA_OPTIONS.map((area) => (
                        <option key={area} value={area}>
                          {area}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col-12 col-md-6">
                    <label htmlFor="tp-road" className="form-label small fw-semibold mb-1">
                      Road / Intersection Name
                    </label>
                    <select
                      id="tp-road"
                      className="form-select"
                      value={form.roadIntersectionName}
                      onChange={(e) =>
                        updateField("roadIntersectionName", e.target.value)
                      }
                    >
                      {ROAD_INTERSECTION_OPTIONS.map((road) => (
                        <option key={road} value={road}>
                          {road}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-volume" className="form-label small fw-semibold mb-1">
                      Traffic Volume
                    </label>
                    <input
                      id="tp-volume"
                      type="number"
                      min="0"
                      step="100"
                      className="form-control"
                      value={form.trafficVolume}
                      onChange={(e) => updateField("trafficVolume", e.target.value)}
                    />
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-speed" className="form-label small fw-semibold mb-1">
                      Average Speed (km/h)
                    </label>
                    <input
                      id="tp-speed"
                      type="number"
                      min="0"
                      step="1"
                      className="form-control"
                      value={form.averageSpeed}
                      onChange={(e) => updateField("averageSpeed", e.target.value)}
                    />
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-incidents" className="form-label small fw-semibold mb-1">
                      Incident Reports
                    </label>
                    <input
                      id="tp-incidents"
                      type="number"
                      min="0"
                      step="1"
                      className="form-control"
                      value={form.incidentReports}
                      onChange={(e) => updateField("incidentReports", e.target.value)}
                    />
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-pt" className="form-label small fw-semibold mb-1">
                      Public Transport (%)
                    </label>
                    <input
                      id="tp-pt"
                      type="number"
                      min="0"
                      max="100"
                      className="form-control"
                      value={form.publicTransportUsage}
                      onChange={(e) =>
                        updateField("publicTransportUsage", e.target.value)
                      }
                    />
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-signal" className="form-label small fw-semibold mb-1">
                      Signal Compliance (%)
                    </label>
                    <input
                      id="tp-signal"
                      type="number"
                      min="0"
                      max="100"
                      className="form-control"
                      value={form.trafficSignalCompliance}
                      onChange={(e) =>
                        updateField("trafficSignalCompliance", e.target.value)
                      }
                    />
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-parking" className="form-label small fw-semibold mb-1">
                      Parking Usage (%)
                    </label>
                    <input
                      id="tp-parking"
                      type="number"
                      min="0"
                      max="100"
                      className="form-control"
                      value={form.parkingUsage}
                      onChange={(e) => updateField("parkingUsage", e.target.value)}
                    />
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-ped" className="form-label small fw-semibold mb-1">
                      Pedestrians / Cyclists
                    </label>
                    <input
                      id="tp-ped"
                      type="number"
                      min="0"
                      step="1"
                      className="form-control"
                      value={form.pedestrianAndCyclistCount}
                      onChange={(e) =>
                        updateField("pedestrianAndCyclistCount", e.target.value)
                      }
                    />
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-weather" className="form-label small fw-semibold mb-1">
                      Weather Conditions
                    </label>
                    <select
                      id="tp-weather"
                      className="form-select"
                      value={form.weatherConditions}
                      onChange={(e) =>
                        updateField("weatherConditions", e.target.value)
                      }
                    >
                      {WEATHER_OPTIONS.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                    {weatherAutoApplied && (
                      <div className="small text-success mt-1">
                        Synced from live weather
                      </div>
                    )}
                  </div>

                  <div className="col-6 col-md-4">
                    <label htmlFor="tp-roadwork" className="form-label small fw-semibold mb-1">
                      Roadwork / Construction
                    </label>
                    <select
                      id="tp-roadwork"
                      className="form-select"
                      value={form.roadworkAndConstructionActivity}
                      onChange={(e) =>
                        updateField(
                          "roadworkAndConstructionActivity",
                          e.target.value
                        )
                      }
                    >
                      {ROADWORK_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col-12 col-md-6">
                    <label htmlFor="tp-date" className="form-label small fw-semibold mb-1">
                      Prediction Date
                    </label>
                    <input
                      id="tp-date"
                      type="date"
                      className="form-control"
                      value={dateValue}
                      onChange={handleDateChange}
                    />
                  </div>

                  <div className="col-12 col-md-6">
                    <label htmlFor="tp-dow" className="form-label small fw-semibold mb-1">
                      Day of Week
                    </label>
                    <select
                      id="tp-dow"
                      className="form-select"
                      value={form.dayOfWeek}
                      onChange={(e) => updateField("dayOfWeek", e.target.value)}
                    >
                      {DAYS_OF_WEEK.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {error && (
                  <div className="alert alert-danger py-2 mt-3 mb-0" role="alert">
                    {error}
                  </div>
                )}

                {loading && (
                  <div
                    className="alert alert-info py-2 mt-3 mb-0 d-flex align-items-center gap-2"
                    role="status"
                  >
                    <span className="spinner-border spinner-border-sm" aria-hidden="true" />
                    <span>
                      Running prediction via Spring Boot and FastAPI ML model...
                    </span>
                  </div>
                )}

                <div className="d-flex flex-wrap gap-2 mt-4">
                  <button
                    type="submit"
                    className="btn tp-btn fw-semibold px-4 flex-grow-1"
                    disabled={loading}
                  >
                    {loading ? "Predicting..." : "Predict Congestion"}
                  </button>
                  <button
                    type="button"
                    className="btn tp-btn-outline fw-semibold px-3"
                    onClick={handlePlanRoute}
                    disabled={loading}
                  >
                    Use in Route Planner →
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Prediction result */}
          <div className="col-12 col-lg-5">
            <div className="tp-card h-100 d-flex flex-column">
              <div className="d-flex justify-content-between align-items-center mb-3 gap-2">
                <h5 className="fw-bold mb-0" style={{ color: "#4d0ff6" }}>
                  Prediction Result
                </h5>
                <span className="small text-muted">POST /api/traffic/predict</span>
              </div>

              {!prediction && !loading && (
                <div className="text-center my-auto py-5">
                  <div style={{ fontSize: "3rem" }}>🚦</div>
                  <h6 className="fw-bold mt-2" style={{ color: "#4d0ff6" }}>
                    No prediction yet
                  </h6>
                  <p className="text-muted small mb-0">
                    Choose an area, road, and traffic parameters, then click{" "}
                    <strong>Predict Congestion</strong> to get a real ML forecast.
                  </p>
                </div>
              )}

              {loading && !prediction && (
                <div className="text-center my-auto py-5" role="status">
                  <div
                    className="spinner-border mb-3"
                    style={{ color: "#4d0ff6" }}
                    aria-hidden="true"
                  />
                  <div className="fw-semibold" style={{ color: "#4d0ff6" }}>
                    Calculating congestion score...
                  </div>
                  <div className="small text-muted mt-1">
                    Contacting Spring Boot backend and FastAPI ML model.
                  </div>
                </div>
              )}

              {prediction && meta && (
                <div className="d-flex flex-column gap-3 flex-grow-1">
                  <div className="d-flex justify-content-between align-items-end gap-2">
                    <div>
                      <div className="small text-muted text-uppercase fw-semibold">
                        Predicted Congestion Score
                      </div>
                      <div className="tp-score-value" style={{ color: meta.color }}>
                        {prediction.predictedCongestion.toFixed(1)}
                        <span className="fs-5 text-muted fw-normal"> / 100</span>
                      </div>
                    </div>
                    <span className={`badge text-bg-${meta.badge} fs-6 px-3 py-2`}>
                      {meta.label}
                    </span>
                  </div>

                  <div
                    className="tp-meter"
                    role="progressbar"
                    aria-valuenow={Math.round(clampedScore)}
                    aria-valuemin="0"
                    aria-valuemax="100"
                    aria-label="Predicted congestion score"
                  >
                    <div
                      className="tp-meter-fill"
                      style={{
                        width: `${clampedScore}%`,
                        backgroundColor: meta.color,
                      }}
                    />
                  </div>

                  <div
                    className={`alert py-2 px-3 mb-0 small ${
                      isHighCongestion(prediction.congestionLevel)
                        ? "alert-danger"
                        : prediction.congestionLevel === "Moderate"
                          ? "alert-warning"
                          : "alert-success"
                    }`}
                  >
                    {getGuidance(prediction.congestionLevel)}
                  </div>

                  {submittedTraffic && (
                    <div className="tp-summary-grid">
                      <div className="tp-summary-box">
                        <div className="small text-muted">Location</div>
                        <div className="fw-bold small" style={{ color: "#1f1147" }}>
                          {submittedTraffic.areaName} · {submittedTraffic.roadIntersectionName}
                        </div>
                      </div>
                      <div className="tp-summary-box">
                        <div className="small text-muted">Weather Used</div>
                        <div className="fw-bold small" style={{ color: "#1f1147" }}>
                          {prediction.weatherConditionsUsed || submittedTraffic.weatherConditions}
                          {prediction.weatherSource ? ` (${prediction.weatherSource})` : ""}
                        </div>
                      </div>
                      <div className="tp-summary-box">
                        <div className="small text-muted">Volume / Speed</div>
                        <div className="fw-bold small" style={{ color: "#1f1147" }}>
                          {submittedTraffic.trafficVolume.toLocaleString()} · {submittedTraffic.averageSpeed} km/h
                        </div>
                      </div>
                      <div className="tp-summary-box">
                        <div className="small text-muted">Schedule</div>
                        <div className="fw-bold small" style={{ color: "#1f1147" }}>
                          {submittedTraffic.dayOfWeek}, {toDateInputValue(
                            submittedTraffic.year,
                            submittedTraffic.month,
                            submittedTraffic.day
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {!prediction.weatherConditionsUsed && (
                    <div className="small text-muted">
                      Note: Spring Boot currently returns congestion score and level only; live weather details above come from FastAPI when available.
                    </div>
                  )}

                  <div className="mt-auto pt-2">
                    <button
                      type="button"
                      className="btn tp-btn w-100 fw-semibold"
                      onClick={handlePlanRoute}
                    >
                      Plan Route with these conditions →
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Model Info Strip */}
        <div className="tp-model-strip tp-fade mt-4 text-center">
          <strong>ML Model:</strong> Random Forest Regression · Bangalore traffic dataset ·{" "}
          <strong>MAE:</strong> 2.83 · <strong>RMSE:</strong> 4.32 · <strong>R²:</strong> 96.55% ·{" "}
          Weather fallback: OpenWeatherMap → Open-Meteo cache
        </div>
      </div>
    </div>
  );
}

export default TrafficPrediction;
