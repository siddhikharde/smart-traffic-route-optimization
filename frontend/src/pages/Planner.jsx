import React, { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import RouteMap from "../components/planner/RouteMap";
import RouteResults from "../components/planner/RouteResults";
import WeatherCard from "../components/WeatherCard";
import { saveSearch } from "../utils/routeHistory";
import {
  AREA_OPTIONS,
  buildDefaultTrafficInput,
  checkTrafficStatus,
  fetchCurrentWeather,
  fetchOptimizedRoutes,
  ROAD_INTERSECTION_OPTIONS,
  ROADWORK_OPTIONS,
  WEATHER_OPTIONS,
} from "../api/traffic";
import {
  formatTime,
  getCongestionMeta,
  isHighCongestion,
} from "../utils/congestion";

/* ---------- Geocoding (OpenStreetMap Nominatim) ---------- */

const geocode = async (query) => {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) {
    throw new Error("Geocoding service is temporarily unavailable. Please try again.");
  }
  const data = await res.json();
  if (!data.length) {
    throw new Error(`Could not find "${query}". Try a more specific place name.`);
  }
  return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
};

/* ---------- Page ---------- */

function Planner() {
  const location = useLocation();
  const handoff = location.state?.fromPredictionPage ? location.state : null;

  const [from, setFrom] = useState(() =>
    handoff?.traffic?.areaName ? `${handoff.traffic.areaName}, Bangalore` : ""
  );
  const [to, setTo] = useState("");
  const [fromCoords, setFromCoords] = useState(null);
  const [toCoords, setToCoords] = useState(null);

  // ML traffic feature inputs (sent to Spring Boot -> FastAPI ML model)
  const [showTrafficInputs, setShowTrafficInputs] = useState(() =>
    Boolean(handoff?.traffic)
  );
  const [traffic, setTraffic] = useState(() =>
    handoff?.traffic
      ? buildDefaultTrafficInput(handoff.traffic)
      : buildDefaultTrafficInput()
  );
  const [handoffPrediction] = useState(
    () => handoff?.prediction || null
  );
  const [showHandoffBanner, setShowHandoffBanner] = useState(() =>
    Boolean(handoff?.traffic)
  );

  // Live weather state (optional; graceful fallback if CORS blocks browser access)
  const [weather, setWeather] = useState(null);
  const [weatherLoading, setWeatherLoading] = useState(true);
  const [weatherError, setWeatherError] = useState("");

  // Backend health status
  const [apiStatus, setApiStatus] = useState("checking"); // "checking" | "online" | "offline"

  // Search state
  const [loading, setLoading] = useState(false);
  const [loadingNote, setLoadingNote] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(0);
  const [historyId, setHistoryId] = useState(null);

  const user = JSON.parse(localStorage.getItem("user"));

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
        setTraffic((prev) => ({
          ...prev,
          weatherConditions: data.weatherCondition,
        }));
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

    // Preserve user-selected weather when arriving from Traffic Prediction.
    const shouldApplyLiveWeather = !handoff?.traffic;
    fetchCurrentWeather()
      .then((data) => {
        if (!active) return;
        setWeather(data);
        if (
          shouldApplyLiveWeather &&
          data.weatherCondition &&
          WEATHER_OPTIONS.includes(data.weatherCondition)
        ) {
          setTraffic((prev) => ({
            ...prev,
            weatherConditions: data.weatherCondition,
          }));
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
  }, [handoff?.traffic]);

  const handleFromChange = (e) => {
    setFrom(e.target.value);
    setFromCoords(null);
  };

  const handleToChange = (e) => {
    setTo(e.target.value);
    setToCoords(null);
  };

  const handleSwap = () => {
    const prevFrom = from;
    const prevFromCoords = fromCoords;
    setFrom(to);
    setFromCoords(toCoords);
    setTo(prevFrom);
    setToCoords(prevFromCoords);
  };

  const updateTraffic = (field, value) => {
    setTraffic((prev) => ({ ...prev, [field]: value }));
  };

  const useMyLocation = () => {
    setError("");
    if (!navigator.geolocation) {
      setError("Location is not supported in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFromCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setFrom("My current location");
      },
      () => setError("Could not get your location. Please type your start point.")
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!from.trim() || !to.trim()) {
      setError("Please enter both a start point and a destination.");
      return;
    }

    try {
      setLoading(true);
      setLoadingNote("Finding coordinates...");

      const start = fromCoords || (await geocode(from.trim()));
      const end = toCoords || (await geocode(to.trim()));

      setFromCoords(start);
      setToCoords(end);

      setLoadingNote(
        "Analyzing live routes, TomTom road speeds, and ML congestion predictions..."
      );

      // Use date fields from handoff when arriving from Traffic Prediction, otherwise refresh to today.
      const now = new Date();
      const dayNames = [
        "Sunday",
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
      ];
      const trafficPayload = handoff?.traffic
        ? { ...traffic }
        : {
            ...traffic,
            year: now.getFullYear(),
            month: now.getMonth() + 1,
            day: now.getDate(),
            dayOfWeek: dayNames[now.getDay()],
          };

      const data = await fetchOptimizedRoutes({
        originLatitude: start.lat,
        originLongitude: start.lon,
        destinationLatitude: end.lat,
        destinationLongitude: end.lon,
        traffic: trafficPayload,
      });

      setApiStatus("online");

      const bestRoute = data.routes[data.bestIndex];

      // Save real backend result to localStorage search history
      const id = saveSearch({
        from: from.trim(),
        to: to.trim(),
        routeName: bestRoute.name,
        minutes: Math.max(1, Math.round(bestRoute.baseDurationMinutes)),
        durationMinutes: bestRoute.baseDurationMinutes,
        baseDurationMinutes: bestRoute.baseDurationMinutes,
        predictedDurationMinutes: bestRoute.predictedDurationMinutes,
        trafficDelayMinutes: bestRoute.trafficDelayMinutes,
        level: bestRoute.level,
        distanceKm: bestRoute.distanceKm,
        liveSpeedKmph: bestRoute.liveSpeedKmph,
        predictedCongestion: bestRoute.predictedCongestion,
        routeCount: data.routes.length,
        recommendationMessage: bestRoute.recommendationMessage,
      });
      setHistoryId(id);

      setResult({
        start,
        end,
        routes: data.routes,
        bestIndex: data.bestIndex,
      });
      setSelected(data.bestIndex);
    } catch (err) {
      console.error("Planner error:", err);
      if (err.message?.includes("Cannot reach the Spring Boot backend")) {
        setApiStatus("offline");
      }
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
      setLoadingNote("");
    }
  };

  const best = result ? result.routes[result.bestIndex] : null;
  const bestMeta = best ? getCongestionMeta(best.level) : null;
  const highCongestionRoutes = result
    ? result.routes.filter(
        (r, i) => i !== result.bestIndex && isHighCongestion(r.level)
      )
    : [];

  return (
    <div className="pl-page">
      <style>{`
        .pl-page {
          overflow-x: hidden;
          min-height: 100vh;
          padding: 110px 0 60px;
          background: linear-gradient(135deg, #f1edff 0%, #c9b8ff 50%, #9d80f9 100%);
        }

        .pl-card {
          padding: 1.75rem;
          background: rgba(255, 255, 255, 0.95);
          border: 1px solid rgba(77, 15, 246, 0.15);
          border-radius: 20px;
          box-shadow: 0 20px 50px rgba(77, 15, 246, 0.2);
        }

        .pl-fade {
          animation: plFadeUp 0.6s cubic-bezier(0.22, 1, 0.36, 1) both;
        }

        @keyframes plFadeUp {
          from { opacity: 0; transform: translateY(30px); }
          to { opacity: 1; transform: translateY(0); }
        }

        .pl-status-pill {
          display: inline-flex;
          align-items: center;
          gap: 0.4rem;
          padding: 0.25rem 0.75rem;
          border-radius: 999px;
          font-size: 0.78rem;
          font-weight: 600;
          margin-top: 0.6rem;
        }
        .pl-status-online {
          color: #0a5c45;
          background: #d8fbef;
          border: 1px solid #0fb98d;
        }
        .pl-status-offline {
          color: #842029;
          background: #f8d7da;
          border: 1px solid #dc3545;
        }
        .pl-status-checking {
          color: #4d0ff6;
          background: rgba(255, 255, 255, 0.85);
          border: 1px solid rgba(77, 15, 246, 0.3);
        }

        .pl-form .form-control::placeholder {
          color: #7c67c4 !important;
          opacity: 0.85 !important;
        }
        .pl-form .form-control:focus,
        .pl-form .form-select:focus {
          border-color: #4d0ff6 !important;
          box-shadow: 0 0 0 0.25rem rgba(77, 15, 246, 0.2) !important;
        }

        .pl-btn {
          color: #ffffff;
          background-color: #4d0ff6;
          border: 2px solid #4d0ff6;
          transition: transform 0.2s ease, background-color 0.2s ease, color 0.2s ease;
        }
        .pl-btn:hover:not(:disabled) {
          color: #4d0ff6;
          background-color: #ffffff;
          transform: translateY(-2px);
        }

        .pl-loc-btn {
          color: #4d0ff6;
          border-color: #4d0ff6;
          background: transparent;
        }
        .pl-loc-btn:hover {
          color: #ffffff;
          background-color: #4d0ff6;
          border-color: #4d0ff6;
        }

        .pl-swap-btn {
          color: #4d0ff6;
          border: 1px solid #4d0ff6;
          background: #f4f1ff;
          border-radius: 50%;
          width: 40px;
          height: 40px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 1.1rem;
          font-weight: 700;
          transition: transform 0.2s ease, background-color 0.2s ease, color 0.2s ease;
        }
        .pl-swap-btn:hover {
          color: #ffffff;
          background: #4d0ff6;
          transform: rotate(180deg);
        }

        .pl-toggle-link {
          background: none;
          border: none;
          padding: 0;
          color: #4d0ff6;
          font-weight: 600;
          font-size: 0.9rem;
          text-decoration: underline;
          cursor: pointer;
        }

        .pl-advanced {
          margin-top: 1rem;
          padding: 1rem 1.2rem;
          border-radius: 14px;
          background: rgba(77, 15, 246, 0.05);
          border: 1px solid rgba(77, 15, 246, 0.14);
        }

        .pl-banner {
          padding: 1.1rem 1.35rem;
          border-radius: 16px;
          color: #0a5c45;
          background: #d8fbef;
          border: 2px solid #0fb98d;
        }

        .pl-history-link {
          display: inline-block;
          margin-top: 0.75rem;
          padding: 0.45rem 1.1rem;
          font-weight: 600;
          text-decoration: none;
          color: #ffffff;
          background: #4d0ff6;
          border: 2px solid #4d0ff6;
          border-radius: 50px;
          transition: transform 0.2s ease, background-color 0.2s ease, color 0.2s ease;
        }
        .pl-history-link:hover {
          color: #4d0ff6;
          background: #ffffff;
          transform: scale(1.03);
        }

        .pl-map-wrap {
          isolation: isolate;
          height: 500px;
          overflow: hidden;
          border-radius: 20px;
          border: 1px solid rgba(77, 15, 246, 0.2);
          box-shadow: 0 20px 50px rgba(77, 15, 246, 0.2);
        }

        @media (max-width: 991.98px) {
          .pl-map-wrap { height: 380px; }
        }

        @media (prefers-reduced-motion: reduce) {
          .pl-fade { animation: none; }
          .pl-btn, .pl-swap-btn, .pl-history-link { transition: none; }
        }
      `}</style>

      <div className="container">
        {/* Heading */}
        <div className="text-center mb-4 pl-fade">
          <h1 className="fw-bold" style={{ color: "#4d0ff6" }}>
            Plan Your Route
          </h1>
          <p className="lead mb-0" style={{ color: "#4d0ff6", fontWeight: 500 }}>
            {user?.name ? `Hi ${user.name}, where` : "Where"} do you want to go today?
          </p>
          <div>
            <span
              className={`pl-status-pill ${
                apiStatus === "online"
                  ? "pl-status-online"
                  : apiStatus === "offline"
                    ? "pl-status-offline"
                    : "pl-status-checking"
              }`}
            >
              {apiStatus === "online" && "● Backend connected"}
              {apiStatus === "offline" && "● Backend unreachable — server may be waking up"}
              {apiStatus === "checking" && "○ Checking backend status..."}
            </span>
          </div>
        </div>

        {/* Live Weather */}
        <div className="pl-fade mb-4">
          <WeatherCard
            compact
            weather={weather}
            loading={weatherLoading}
            error={weatherError}
            onRefresh={() => loadWeather({ applyIfValid: false })}
            onApplyCondition={(condition) => {
              if (WEATHER_OPTIONS.includes(condition)) {
                updateTraffic("weatherConditions", condition);
              }
            }}
            appliedCondition={traffic.weatherConditions}
          />
        </div>

        {/* Optional banner when coming from Traffic Prediction */}
        {showHandoffBanner && handoff?.traffic && (
          <div
            className="alert alert-info py-2 px-3 mb-4 d-flex flex-wrap justify-content-between align-items-center gap-2 pl-fade"
            role="status"
          >
            <div className="small">
              Loaded conditions from <strong>Traffic Prediction</strong>:{" "}
              <strong>{traffic.areaName}</strong> · {traffic.roadIntersectionName} ({traffic.weatherConditions})
              {handoffPrediction && (
                <>
                  {" "}· Last predicted congestion:{" "}
                  <strong>{handoffPrediction.predictedCongestion.toFixed(1)}</strong>{" "}
                  ({getCongestionMeta(handoffPrediction.congestionLevel).label})
                </>
              )}
            </div>
            <button
              type="button"
              className="btn-close btn-sm"
              aria-label="Dismiss loaded conditions notice"
              onClick={() => setShowHandoffBanner(false)}
            />
          </div>
        )}

        {/* Form */}
        <div className="pl-card pl-fade mb-4">
          <form onSubmit={handleSubmit} noValidate className="pl-form">
            <div className="row g-3 align-items-end">
              <div className="col-12 col-lg-4">
                <label htmlFor="from" className="form-label fw-semibold">
                  Start point
                </label>
                <div className="input-group">
                  <input
                    id="from"
                    type="text"
                    className="form-control"
                    placeholder="e.g. Indiranagar, Bangalore"
                    value={from}
                    onChange={handleFromChange}
                  />
                  <button
                    type="button"
                    className="btn pl-loc-btn"
                    onClick={useMyLocation}
                    title="Use my current location"
                  >
                    📍 My location
                  </button>
                </div>
              </div>

              <div className="col-12 col-lg-1 text-center">
                <button
                  type="button"
                  className="pl-swap-btn"
                  onClick={handleSwap}
                  title="Swap start and destination"
                  aria-label="Swap start and destination"
                >
                  ⇄
                </button>
              </div>

              <div className="col-12 col-lg-4">
                <label htmlFor="to" className="form-label fw-semibold">
                  Destination
                </label>
                <input
                  id="to"
                  type="text"
                  className="form-control"
                  placeholder="e.g. MG Road, Bangalore"
                  value={to}
                  onChange={handleToChange}
                />
              </div>

              <div className="col-12 col-lg-3">
                <button
                  type="submit"
                  className="btn pl-btn w-100 fw-semibold"
                  disabled={loading}
                >
                  {loading ? "Optimizing..." : "Find Best Route"}
                </button>
              </div>
            </div>

            {/* Optional ML traffic conditions */}
            <div className="mt-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
              <div className="d-flex align-items-center gap-3 flex-wrap">
                <button
                  type="button"
                  className="pl-toggle-link"
                  onClick={() => setShowTrafficInputs((v) => !v)}
                >
                  {showTrafficInputs ? "▾ Hide" : "▸ Customize"} traffic & ML conditions
                </button>
                <Link to="/predict" className="pl-toggle-link text-decoration-underline">
                  Standalone ML prediction →
                </Link>
              </div>
              <span className="small text-muted">
                Using {traffic.areaName} ({traffic.weatherConditions}, roadwork: {traffic.roadworkAndConstructionActivity}) · live speed fetched from TomTom
              </span>
            </div>

            {showTrafficInputs && (
              <div className="pl-advanced">
                <div className="row g-3">
                  <div className="col-12 col-md-4">
                    <label htmlFor="areaName" className="form-label small fw-semibold mb-1">
                      Area Name
                    </label>
                    <input
                      id="areaName"
                      type="text"
                      list="planner-area-options"
                      className="form-control form-control-sm"
                      value={traffic.areaName}
                      onChange={(e) => updateTraffic("areaName", e.target.value)}
                    />
                    <datalist id="planner-area-options">
                      {AREA_OPTIONS.map((area) => (
                        <option key={area} value={area} />
                      ))}
                    </datalist>
                  </div>
                  <div className="col-12 col-md-4">
                    <label htmlFor="roadName" className="form-label small fw-semibold mb-1">
                      Road / Intersection Name
                    </label>
                    <input
                      id="roadName"
                      type="text"
                      list="planner-road-options"
                      className="form-control form-control-sm"
                      value={traffic.roadIntersectionName}
                      onChange={(e) => updateTraffic("roadIntersectionName", e.target.value)}
                    />
                    <datalist id="planner-road-options">
                      {ROAD_INTERSECTION_OPTIONS.map((road) => (
                        <option key={road} value={road} />
                      ))}
                    </datalist>
                  </div>
                  <div className="col-6 col-md-2">
                    <label htmlFor="weather" className="form-label small fw-semibold mb-1">
                      Weather
                    </label>
                    <select
                      id="weather"
                      className="form-select form-select-sm"
                      value={traffic.weatherConditions}
                      onChange={(e) => updateTraffic("weatherConditions", e.target.value)}
                    >
                      {WEATHER_OPTIONS.map((w) => (
                        <option key={w} value={w}>{w}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-6 col-md-2">
                    <label htmlFor="roadwork" className="form-label small fw-semibold mb-1">
                      Roadwork
                    </label>
                    <select
                      id="roadwork"
                      className="form-select form-select-sm"
                      value={traffic.roadworkAndConstructionActivity}
                      onChange={(e) =>
                        updateTraffic("roadworkAndConstructionActivity", e.target.value)
                      }
                    >
                      {ROADWORK_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>

                  <div className="col-6 col-md-2">
                    <label htmlFor="volume" className="form-label small fw-semibold mb-1">
                      Traffic Volume
                    </label>
                    <input
                      id="volume"
                      type="number"
                      min="0"
                      className="form-control form-control-sm"
                      value={traffic.trafficVolume}
                      onChange={(e) => updateTraffic("trafficVolume", e.target.value)}
                    />
                  </div>
                  <div className="col-6 col-md-2">
                    <label htmlFor="incidents" className="form-label small fw-semibold mb-1">
                      Incident Reports
                    </label>
                    <input
                      id="incidents"
                      type="number"
                      min="0"
                      className="form-control form-control-sm"
                      value={traffic.incidentReports}
                      onChange={(e) => updateTraffic("incidentReports", e.target.value)}
                    />
                  </div>
                  <div className="col-6 col-md-2">
                    <label htmlFor="publicTransport" className="form-label small fw-semibold mb-1">
                      Public Transport (%)
                    </label>
                    <input
                      id="publicTransport"
                      type="number"
                      min="0"
                      max="100"
                      className="form-control form-control-sm"
                      value={traffic.publicTransportUsage}
                      onChange={(e) => updateTraffic("publicTransportUsage", e.target.value)}
                    />
                  </div>
                  <div className="col-6 col-md-2">
                    <label htmlFor="signalCompliance" className="form-label small fw-semibold mb-1">
                      Signal Compliance (%)
                    </label>
                    <input
                      id="signalCompliance"
                      type="number"
                      min="0"
                      max="100"
                      className="form-control form-control-sm"
                      value={traffic.trafficSignalCompliance}
                      onChange={(e) => updateTraffic("trafficSignalCompliance", e.target.value)}
                    />
                  </div>
                  <div className="col-6 col-md-2">
                    <label htmlFor="parking" className="form-label small fw-semibold mb-1">
                      Parking Usage (%)
                    </label>
                    <input
                      id="parking"
                      type="number"
                      min="0"
                      max="100"
                      className="form-control form-control-sm"
                      value={traffic.parkingUsage}
                      onChange={(e) => updateTraffic("parkingUsage", e.target.value)}
                    />
                  </div>
                  <div className="col-6 col-md-2">
                    <label htmlFor="pedestrians" className="form-label small fw-semibold mb-1">
                      Pedestrians / Cyclists
                    </label>
                    <input
                      id="pedestrians"
                      type="number"
                      min="0"
                      className="form-control form-control-sm"
                      value={traffic.pedestrianAndCyclistCount}
                      onChange={(e) =>
                        updateTraffic("pedestrianAndCyclistCount", e.target.value)
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            {loading && (
              <div className="alert alert-info py-2 mt-3 mb-0 d-flex align-items-center gap-2" role="status">
                <span className="spinner-border spinner-border-sm" aria-hidden="true" />
                <span>{loadingNote || "Optimizing routes..."}</span>
              </div>
            )}

            {error && (
              <div className="alert alert-danger py-2 mt-3 mb-0" role="alert">
                {error}
              </div>
            )}
          </form>
        </div>

        {/* Before searching */}
        {!result && !loading && (
          <div className="pl-card pl-fade text-center py-5">
            <div style={{ fontSize: "3rem" }}>🗺️</div>
            <h5 className="fw-bold" style={{ color: "#4d0ff6" }}>
              Your optimized route will appear here
            </h5>
            <p className="text-muted mb-0">
              Enter a start point and a destination to compare live alternative routes with ML-predicted congestion.
            </p>
          </div>
        )}

        {/* Results */}
        {result && best && (
          <div className="pl-fade">
            {/* Recommendation banner */}
            <div className="pl-banner mb-4" role="status">
              <div className="fw-bold fs-5">
                ✅ {best.name} is the recommended route
              </div>
              <div>
                {best.recommendationMessage}. Travel time:{" "}
                <strong>{formatTime(best.baseDurationMinutes ?? best.durationMinutes)}</strong> ·
                Traffic delay:{" "}
                <strong style={{ color: best.trafficDelayMinutes >= 0.5 ? "#b91c1c" : "#0a5c45" }}>
                  {best.trafficDelayMinutes >= 0.5
                    ? `+${formatTime(best.trafficDelayMinutes)}`
                    : "None"}
                </strong>{" "}
                · Distance: <strong>{best.distanceKm.toFixed(1)} km</strong> · Live speed:{" "}
                <strong>{best.liveSpeedKmph.toFixed(1)} km/h</strong> · Predicted congestion:{" "}
                <strong>{best.predictedCongestion.toFixed(1)}</strong> ({bestMeta.label}).
                {highCongestionRoutes.length > 0 &&
                  ` Avoid ${highCongestionRoutes.map((r) => r.name).join(", ")}: high congestion is predicted.`}
              </div>

              <Link to={`/history?id=${historyId}`} className="pl-history-link">
                📊 View search history & dashboard →
              </Link>
            </div>

            <div className="row g-4">
              <div className="col-12 col-lg-7">
                <div className="pl-map-wrap">
                  <RouteMap
                    start={result.start}
                    end={result.end}
                    routes={result.routes}
                    selected={selected}
                    bestIndex={result.bestIndex}
                    onSelect={setSelected}
                  />
                </div>
              </div>

              <div className="col-12 col-lg-5">
                <RouteResults
                  routes={result.routes}
                  selected={selected}
                  bestIndex={result.bestIndex}
                  onSelect={setSelected}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default Planner;
