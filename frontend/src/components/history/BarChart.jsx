import React from "react";
import { getCongestionMeta } from "../../utils/congestion";

function BarChart({ data, unit = "min" }) {
  if (!data || !data.length) {
    return (
      <div className="text-muted small py-3">
        No recorded data yet. Search a route on the Planner page to populate this chart.
      </div>
    );
  }

  const max = Math.max(1, ...data.map((d) => d.value));

  return (
    <div className="bc-wrap">
      <style>{`
        .bc-wrap {
          overflow-x: auto;
        }

        .bc-bars {
          display: flex;
          align-items: flex-end;
          gap: 0.65rem;
          min-width: 320px;
          height: 210px;
        }

        .bc-col {
          flex: 1;
          height: 100%;
          display: flex;
          flex-direction: column;
          justify-content: flex-end;
          align-items: center;
          cursor: default;
        }

        .bc-value {
          font-size: 0.78rem;
          font-weight: 700;
          color: #4d0ff6;
          margin-bottom: 4px;
        }

        .bc-bar {
          width: 100%;
          max-width: 52px;
          border-radius: 8px 8px 0 0;
          transform-origin: bottom;
          animation: bcGrow 0.65s cubic-bezier(0.22, 1, 0.36, 1) both;
          transition: transform 0.2s ease, filter 0.2s ease;
        }

        .bc-col:hover .bc-bar {
          filter: brightness(1.08);
          transform: scaleY(1.04) scaleX(1.06);
        }

        .bc-label {
          margin-top: 6px;
          font-size: 0.72rem;
          color: #6c5ba8;
          white-space: nowrap;
          max-width: 90px;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        @keyframes bcGrow {
          from { transform: scaleY(0); }
          to { transform: scaleY(1); }
        }

        @media (prefers-reduced-motion: reduce) {
          .bc-bar { animation: none; transition: none; }
        }
      `}</style>

      <div className="bc-bars">
        {data.map((d, i) => {
          const meta = getCongestionMeta(d.level);
          return (
            <div
              className="bc-col"
              key={`${d.label}-${i}`}
              title={`${d.fullLabel || d.label}: ${d.value}${unit ? ` ${unit}` : ""} (${meta.label})`}
            >
              <div className="bc-value">{d.value}</div>
              <div
                className="bc-bar"
                style={{
                  height: `${Math.max(10, Math.round((d.value / max) * 145))}px`,
                  background: meta.color,
                  animationDelay: `${i * 0.06}s`,
                }}
              />
              <div className="bc-label">{d.label}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default BarChart;
