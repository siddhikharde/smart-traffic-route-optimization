import React from "react";
import {
  formatTime,
  getCongestionMeta,
  getRouteColor,
} from "../../utils/congestion";

function RouteResults({ routes, selected, bestIndex, onSelect }) {
  return (
    <div className="pr-card">
      <style>{`
        .pr-card {
          height: 100%;
          padding: 1.5rem;
          color: #4d0ff6;
          background: rgba(255, 255, 255, 0.95);
          border: 1px solid rgba(77, 15, 246, 0.2);
          border-radius: 20px;
          box-shadow: 0 20px 50px rgba(77, 15, 246, 0.2);
          display: flex;
          flex-direction: column;
        }

        .pr-live-badge {
          font-size: 0.72rem;
          font-weight: 600;
          color: #0a5c45;
          background: #d8fbef;
          border: 1px solid #0fb98d;
          border-radius: 999px;
          padding: 0.2rem 0.6rem;
        }

        .pr-item {
          padding: 0.85rem 1rem;
          margin-bottom: 0.75rem;
          cursor: pointer;
          border-radius: 14px;
          background: rgba(77, 15, 246, 0.05);
          border: 2px solid transparent;
          border-left-width: 6px;
          transition: transform 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
        }

        .pr-item:hover {
          transform: translateY(-2px);
          box-shadow: 0 10px 25px rgba(77, 15, 246, 0.16);
        }

        .pr-item.best {
          background: rgba(15, 185, 141, 0.12);
        }

        .pr-item.selected {
          border-color: #4d0ff6;
        }

        .pr-tag {
          display: inline-block;
          margin-left: 0.35rem;
          padding: 0.1rem 0.45rem;
          border-radius: 999px;
          color: #ffffff;
          background: #0fb98d;
          font-size: 0.7rem;
          font-weight: 700;
          vertical-align: middle;
        }

        .pr-metrics {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 0.5rem;
          margin-top: 0.65rem;
          padding-top: 0.55rem;
          border-top: 1px dashed rgba(77, 15, 246, 0.18);
          font-size: 0.8rem;
        }

        @media (max-width: 575.98px) {
          .pr-metrics {
            grid-template-columns: repeat(2, 1fr);
          }
        }

        .pr-metric-label {
          color: #6c5ba8;
          font-size: 0.68rem;
          text-transform: uppercase;
          letter-spacing: 0.03em;
        }

        .pr-metric-value {
          color: #1f1147;
          font-weight: 700;
        }

        @media (prefers-reduced-motion: reduce) {
          .pr-item { transition: none; }
        }
      `}</style>

      <div className="d-flex justify-content-between align-items-center mb-3 gap-2">
        <h5 className="fw-bold mb-0">Route Options ({routes.length})</h5>
        <span className="pr-live-badge">Live · ML Predicted</span>
      </div>

      <div className="flex-grow-1">
        {routes.map((r, i) => {
          const meta = getCongestionMeta(r.level);
          const color = getRouteColor(i, bestIndex);
          const isBest = i === bestIndex;
          const isSelected = i === selected;

          return (
            <div
              key={r.name}
              role="button"
              tabIndex={0}
              className={`pr-item ${isBest ? "best" : ""} ${isSelected ? "selected" : ""}`}
              style={{ borderLeftColor: color }}
              onClick={() => onSelect(i)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(i);
                }
              }}
            >
              <div className="d-flex justify-content-between align-items-start gap-2">
                <div>
                  <div className="fw-bold" style={{ color: "#1f1147" }}>
                    {r.name}
                    {isBest && <span className="pr-tag">Recommended</span>}
                  </div>
                  <div className="small text-muted">
                    {r.recommendationMessage}
                  </div>
                </div>
                <div className="text-end flex-shrink-0">
                  <div className="fw-bold fs-5" style={{ color: "#4d0ff6" }}>
                    {formatTime(r.baseDurationMinutes ?? r.durationMinutes)}
                  </div>
                  <span className={`badge text-bg-${meta.badge}`}>
                    {meta.label}
                  </span>
                </div>
              </div>

              <div className="pr-metrics">
                <div>
                  <div className="pr-metric-label">Distance</div>
                  <div className="pr-metric-value">
                    {r.distanceKm.toFixed(1)} km
                  </div>
                </div>
                <div>
                  <div className="pr-metric-label">Delay</div>
                  <div
                    className="pr-metric-value"
                    style={{
                      color: r.trafficDelayMinutes >= 0.5 ? "#dc2626" : "#0a8f6c",
                    }}
                  >
                    {r.trafficDelayMinutes >= 0.5
                      ? `+${formatTime(r.trafficDelayMinutes)}`
                      : "None"}
                  </div>
                </div>
                <div>
                  <div className="pr-metric-label">Live Speed</div>
                  <div className="pr-metric-value">
                    {r.liveSpeedKmph.toFixed(1)} km/h
                  </div>
                </div>
                <div>
                  <div className="pr-metric-label">Congestion</div>
                  <div className="pr-metric-value">
                    {r.predictedCongestion.toFixed(1)}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="small mt-1" style={{ color: "#6c5ba8" }}>
        Click a route card or line on the map to inspect details.
      </div>
    </div>
  );
}

export default RouteResults;
