import React, { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import BarChart from "../components/history/BarChart";
import {
  clearSearches,
  computeHistoryStats,
  getSearches,
} from "../utils/routeHistory";
import { formatTime, getCongestionMeta } from "../utils/congestion";

const formatDate = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

function History() {
  const [params, setParams] = useSearchParams();
  const [searches, setSearches] = useState(getSearches());

  const selected =
    searches.find((s) => s.id === params.get("id")) || searches[0] || null;

  const stats = useMemo(() => computeHistoryStats(searches), [searches]);

  const handleClear = () => {
    clearSearches();
    setSearches([]);
    setParams({});
  };

  return (
    <div className="hs-page">
      <style>{`
        .hs-page {
          overflow-x: hidden;
          min-height: 100vh;
          padding: 110px 0 60px;
          background: linear-gradient(135deg, #f1edff 0%, #c9b8ff 50%, #9d80f9 100%);
        }

        .hs-card {
          padding: 1.5rem;
          background: rgba(255, 255, 255, 0.95);
          border: 1px solid rgba(77, 15, 246, 0.15);
          border-radius: 20px;
          box-shadow: 0 20px 50px rgba(77, 15, 246, 0.2);
        }

        .hs-fade {
          animation: hsFadeUp 0.6s cubic-bezier(0.22, 1, 0.36, 1) both;
        }

        @keyframes hsFadeUp {
          from { opacity: 0; transform: translateY(30px); }
          to { opacity: 1; transform: translateY(0); }
        }

        .hs-stat {
          height: 100%;
          padding: 1rem;
          text-align: center;
          border-radius: 14px;
          background: rgba(77, 15, 246, 0.07);
          transition: transform 0.2s ease, box-shadow 0.2s ease;
        }
        .hs-stat:hover {
          transform: translateY(-2px);
          box-shadow: 0 10px 25px rgba(77, 15, 246, 0.15);
        }

        .hs-detail-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
          gap: 0.75rem;
          margin-top: 0.75rem;
        }

        .hs-detail-box {
          padding: 0.7rem 0.85rem;
          border-radius: 12px;
          background: #f4f1ff;
        }

        .hs-item {
          width: 100%;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 0.75rem;
          margin-bottom: 0.75rem;
          padding: 0.8rem 1rem;
          text-align: left;
          color: #4d0ff6;
          cursor: pointer;
          border: 2px solid transparent;
          border-radius: 12px;
          background: rgba(77, 15, 246, 0.06);
          transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
        }
        .hs-item:hover {
          transform: translateY(-2px);
          box-shadow: 0 10px 25px rgba(77, 15, 246, 0.16);
        }
        .hs-item.active {
          border-color: #4d0ff6;
          background: rgba(77, 15, 246, 0.12);
        }

        .hs-legend span {
          display: inline-flex;
          align-items: center;
          gap: 0.35rem;
          margin-right: 1rem;
          font-size: 0.82rem;
        }
        .hs-dot {
          width: 11px;
          height: 11px;
          border-radius: 50%;
          display: inline-block;
        }

        .hs-btn {
          color: #ffffff;
          background-color: #4d0ff6;
          border: 2px solid #4d0ff6;
          transition: transform 0.2s ease, background-color 0.2s ease, color 0.2s ease;
        }
        .hs-btn:hover {
          color: #4d0ff6;
          background-color: #ffffff;
          transform: translateY(-2px);
        }

        .hs-clear {
          color: #dc3545;
          border-color: #dc3545;
          background: transparent;
        }
        .hs-clear:hover {
          color: #ffffff;
          background: #dc3545;
          border-color: #dc3545;
        }

        .hs-future-note {
          padding: 0.85rem 1.1rem;
          border-radius: 12px;
          background: rgba(77, 15, 246, 0.07);
          border: 1px dashed rgba(77, 15, 246, 0.35);
          color: #4d0ff6;
          font-size: 0.88rem;
        }

        @media (prefers-reduced-motion: reduce) {
          .hs-fade { animation: none; }
          .hs-stat, .hs-item, .hs-btn { transition: none; }
        }
      `}</style>

      <div className="container">
        <div className="text-center mb-4 hs-fade">
          <h1 className="fw-bold" style={{ color: "#4d0ff6" }}>
            Dashboard & Route History
          </h1>
          <p className="lead mb-0" style={{ color: "#4d0ff6", fontWeight: 500 }}>
            Real statistics from your saved route searches
          </p>
        </div>

        {/* No searches yet */}
        {!selected && (
          <div className="hs-card hs-fade text-center py-5">
            <div style={{ fontSize: "3rem" }}>🕘</div>
            <h5 className="fw-bold" style={{ color: "#4d0ff6" }}>
              No history yet
            </h5>
            <p className="text-muted">
              Search a route on the Planner page and your real predictions and travel statistics will appear here.
            </p>
            <div>
              <Link to="/planner" className="btn hs-btn fw-semibold px-4">
                Plan a Route
              </Link>
            </div>
          </div>
        )}

        {selected && (
          <div className="row g-4 hs-fade">
            {/* Dashboard stats + charts + selected route details */}
            <div className="col-12 col-lg-8">
              <div className="hs-card mb-4">
                <div className="row g-3 text-center mb-4">
                  <div className="col-12 col-sm-4">
                    <div className="hs-stat">
                      <div className="small text-muted">Total searches</div>
                      <div className="fw-bold fs-4" style={{ color: "#4d0ff6" }}>
                        {stats.totalSearches}
                      </div>
                      <div className="small text-muted">saved locally</div>
                    </div>
                  </div>
                  <div className="col-12 col-sm-4">
                    <div className="hs-stat">
                      <div className="small text-muted">Avg predicted congestion</div>
                      <div className="fw-bold fs-4" style={{ color: "#0a8f6c" }}>
                        {stats.averageCongestion !== null
                          ? stats.averageCongestion.toFixed(1)
                          : "—"}
                      </div>
                      <div className="small text-muted">ML congestion score</div>
                    </div>
                  </div>
                  <div className="col-12 col-sm-4">
                    <div className="hs-stat">
                      <div className="small text-muted">Avg live speed</div>
                      <div className="fw-bold fs-4" style={{ color: "#4d0ff6" }}>
                        {stats.averageSpeed !== null
                          ? `${stats.averageSpeed.toFixed(1)} km/h`
                          : "—"}
                      </div>
                      <div className="small text-muted">TomTom live average</div>
                    </div>
                  </div>
                </div>

                {/* Selected search detail */}
                <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
                  <div>
                    <h4 className="fw-bold mb-1" style={{ color: "#4d0ff6" }}>
                      {selected.from} → {selected.to}
                    </h4>
                    <div className="text-muted small">
                      Searched on {formatDate(selected.date)} · Recommended{" "}
                      {selected.routeName}
                      {selected.routeCount
                        ? ` (out of ${selected.routeCount} route${selected.routeCount > 1 ? "s" : ""})`
                        : ""}
                    </div>
                  </div>
                  <span
                    className={`badge text-bg-${getCongestionMeta(selected.level).badge} fs-6`}
                  >
                    {getCongestionMeta(selected.level).label}
                  </span>
                </div>

                <div className="hs-detail-grid mb-4">
                  <div className="hs-detail-box">
                    <div className="small text-muted">Distance</div>
                    <div className="fw-bold" style={{ color: "#1f1147" }}>
                      {Number.isFinite(Number(selected.distanceKm))
                        ? `${Number(selected.distanceKm).toFixed(1)} km`
                        : "—"}
                    </div>
                  </div>
                  <div className="hs-detail-box">
                    <div className="small text-muted">Travel Time</div>
                    <div className="fw-bold" style={{ color: "#1f1147" }}>
                      {formatTime(
                        Number.isFinite(Number(selected.baseDurationMinutes))
                          ? Number(selected.baseDurationMinutes)
                          : Number.isFinite(Number(selected.durationMinutes))
                            ? Number(selected.durationMinutes)
                            : Number(selected.minutes)
                      )}
                    </div>
                  </div>
                  <div className="hs-detail-box">
                    <div className="small text-muted">Traffic Delay</div>
                    <div
                      className="fw-bold"
                      style={{
                        color:
                          Number(selected.trafficDelayMinutes) >= 0.5
                            ? "#dc2626"
                            : "#0a8f6c",
                      }}
                    >
                      {Number.isFinite(Number(selected.trafficDelayMinutes))
                        ? Number(selected.trafficDelayMinutes) >= 0.5
                          ? `+${formatTime(Number(selected.trafficDelayMinutes))}`
                          : "None"
                        : "—"}
                    </div>
                  </div>
                  <div className="hs-detail-box">
                    <div className="small text-muted">Live Speed</div>
                    <div className="fw-bold" style={{ color: "#1f1147" }}>
                      {Number.isFinite(Number(selected.liveSpeedKmph))
                        ? `${Number(selected.liveSpeedKmph).toFixed(1)} km/h`
                        : "—"}
                    </div>
                  </div>
                  <div className="hs-detail-box">
                    <div className="small text-muted">Congestion Score</div>
                    <div className="fw-bold" style={{ color: "#1f1147" }}>
                      {Number.isFinite(Number(selected.predictedCongestion))
                        ? Number(selected.predictedCongestion).toFixed(1)
                        : "—"}
                    </div>
                  </div>
                </div>

                {/* Real Chart 1: Predicted congestion */}
                <h6 className="fw-bold" style={{ color: "#4d0ff6" }}>
                  Predicted congestion across recent searches
                </h6>
                <BarChart data={stats.congestionSeries} unit="" />

                {/* Real Chart 2: Travel time */}
                <h6 className="fw-bold mt-4" style={{ color: "#4d0ff6" }}>
                  Estimated travel time across recent searches (minutes)
                </h6>
                <BarChart data={stats.durationSeries} unit="min" />

                {/* Legend */}
                <div className="hs-legend mt-3">
                  <span><i className="hs-dot" style={{ background: "#059669" }} /> Very Low</span>
                  <span><i className="hs-dot" style={{ background: "#0fb98d" }} /> Low</span>
                  <span><i className="hs-dot" style={{ background: "#f59e0b" }} /> Moderate</span>
                  <span><i className="hs-dot" style={{ background: "#f97316" }} /> High</span>
                  <span><i className="hs-dot" style={{ background: "#dc2626" }} /> Very High</span>
                </div>

                <div className="hs-future-note mt-3">
                  <strong>Planned enhancement:</strong> Future traffic forecasting for the next{" "}
                  <strong>15, 30, and 60 minutes</strong> is planned and will appear here once implemented on the ML service and backend.
                </div>
              </div>
            </div>

            {/* Past searches list */}
            <div className="col-12 col-lg-4">
              <div className="hs-card">
                <div className="d-flex justify-content-between align-items-center mb-3">
                  <h5 className="fw-bold mb-0" style={{ color: "#4d0ff6" }}>
                    Your past searches
                  </h5>
                  <span className="small text-muted">{searches.length}</span>
                </div>

                {searches.map((s) => {
                  const meta = getCongestionMeta(s.level);
                  return (
                    <button
                      type="button"
                      key={s.id}
                      className={`hs-item ${s.id === selected.id ? "active" : ""}`}
                      onClick={() => setParams({ id: s.id })}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div className="fw-semibold text-truncate">
                          {s.from} → {s.to}
                        </div>
                        <div className="small" style={{ opacity: 0.75 }}>
                          {formatDate(s.date)}
                        </div>
                      </div>
                      <div className="text-end flex-shrink-0">
                        <div className="fw-bold">
                          {formatTime(
                            Number.isFinite(Number(s.durationMinutes))
                              ? Number(s.durationMinutes)
                              : Number(s.minutes)
                          )}
                        </div>
                        <span className={`badge text-bg-${meta.badge}`}>
                          {meta.label}
                        </span>
                      </div>
                    </button>
                  );
                })}

                <button
                  type="button"
                  className="btn hs-clear btn-sm w-100 mt-2"
                  onClick={handleClear}
                >
                  Clear history
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default History;
