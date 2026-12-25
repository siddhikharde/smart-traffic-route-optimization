import React, { useEffect, useMemo } from "react";
import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Tooltip,
  Popup,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import {
  formatTime,
  getCongestionMeta,
  getRouteColor,
} from "../../utils/congestion";

// Zooms the map so every route and endpoint is visible
function FitBounds({ points }) {
  const map = useMap();
  useEffect(() => {
    if (points.length) {
      map.fitBounds(points, { padding: [45, 45] });
    }
  }, [points, map]);
  return null;
}

function RouteMap({ start, end, routes, selected, bestIndex, onSelect }) {
  const allPoints = useMemo(() => {
    const routePts = routes.flatMap((r) => r.coords || []);
    return [...routePts, [start.lat, start.lon], [end.lat, end.lon]];
  }, [routes, start, end]);

  // Draw the selected route last so it sits on top
  const order = routes
    .map((_, i) => i)
    .sort((a, b) => Number(a === selected) - Number(b === selected));

  return (
    <div style={{ position: "relative", height: "100%", width: "100%" }}>
      <MapContainer
        center={[start.lat, start.lon]}
        zoom={12}
        scrollWheelZoom
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds points={allPoints} />

        {order.map((i) => {
          const r = routes[i];
          if (!r.coords || !r.coords.length) return null;

          const isSelected = i === selected;
          const isBest = i === bestIndex;
          const color = getRouteColor(i, bestIndex);
          const meta = getCongestionMeta(r.level);

          return (
            <Polyline
              key={r.name}
              positions={r.coords}
              pathOptions={{
                color,
                weight: isSelected ? 8 : isBest ? 6 : 5,
                opacity: isSelected ? 0.95 : isBest ? 0.85 : 0.55,
                dashArray: isBest ? undefined : "10 8",
              }}
              eventHandlers={{
                click: () => {
                  if (onSelect) onSelect(i);
                },
              }}
            >
              <Popup>
                <div style={{ minWidth: "180px" }}>
                  <div style={{ fontWeight: 700, color: "#4d0ff6" }}>
                    {r.name} {isBest ? "• Recommended" : ""}
                  </div>
                  <div style={{ fontSize: "0.85rem", marginTop: "4px" }}>
                    <div><strong>Distance:</strong> {r.distanceKm.toFixed(1)} km</div>
                    <div>
                      <strong>Travel Time:</strong>{" "}
                      {formatTime(r.baseDurationMinutes ?? r.durationMinutes)}
                    </div>
                    <div>
                      <strong>Traffic Delay:</strong>{" "}
                      <span
                        style={{
                          color: r.trafficDelayMinutes >= 0.5 ? "#dc2626" : "#0a8f6c",
                          fontWeight: 600,
                        }}
                      >
                        {r.trafficDelayMinutes >= 0.5
                          ? `+${formatTime(r.trafficDelayMinutes)}`
                          : "None"}
                      </span>
                    </div>
                    <div><strong>Live Speed:</strong> {r.liveSpeedKmph.toFixed(1)} km/h</div>
                    <div>
                      <strong>Congestion:</strong> {r.predictedCongestion.toFixed(1)}{" "}
                      ({meta.label})
                    </div>
                  </div>
                </div>
              </Popup>
            </Polyline>
          );
        })}

        <CircleMarker
          center={[start.lat, start.lon]}
          radius={10}
          pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#0fb98d", fillOpacity: 1 }}
        >
          <Tooltip permanent direction="top">Start</Tooltip>
        </CircleMarker>

        <CircleMarker
          center={[end.lat, end.lon]}
          radius={10}
          pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#4d0ff6", fillOpacity: 1 }}
        >
          <Tooltip permanent direction="top">Destination</Tooltip>
        </CircleMarker>
      </MapContainer>

      {/* Compact route color legend */}
      <div
        style={{
          position: "absolute",
          bottom: "12px",
          left: "12px",
          zIndex: 1000,
          background: "rgba(255, 255, 255, 0.94)",
          border: "1px solid rgba(77, 15, 246, 0.2)",
          borderRadius: "10px",
          padding: "0.4rem 0.7rem",
          fontSize: "0.75rem",
          boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
          display: "flex",
          flexWrap: "wrap",
          gap: "0.65rem",
        }}
      >
        {routes.map((r, i) => (
          <span
            key={r.name}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.3rem",
              fontWeight: i === selected ? 700 : 500,
              color: "#1f1147",
              cursor: onSelect ? "pointer" : "default",
            }}
            onClick={() => onSelect && onSelect(i)}
          >
            <i
              style={{
                width: "14px",
                height: "4px",
                borderRadius: "2px",
                display: "inline-block",
                background: getRouteColor(i, bestIndex),
              }}
            />
            {r.name}
            {i === bestIndex ? " ★" : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

export default RouteMap;
