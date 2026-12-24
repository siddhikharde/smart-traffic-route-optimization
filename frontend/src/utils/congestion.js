export const CONGESTION_META = {
  "Very Low": { badge: "success", color: "#059669", label: "Very Low" },
  Low: { badge: "success", color: "#0fb98d", label: "Low" },
  Moderate: { badge: "warning", color: "#f59e0b", label: "Moderate" },
  High: { badge: "danger", color: "#f97316", label: "High" },
  "Very High": { badge: "danger", color: "#dc2626", label: "Very High" },
  // Legacy fallback for older saved localStorage entries
  Heavy: { badge: "danger", color: "#ff4d6d", label: "Heavy" },
};

export const ROUTE_COLORS = [
  "#0fb98d", // Recommended route highlight (emerald)
  "#4d0ff6", // Alternative 1 (violet)
  "#0284c7", // Alternative 2 (sky blue)
  "#f59e0b", // Alternative 3 (amber)
  "#ec4899", // Alternative 4 (pink)
];

export function getCongestionMeta(level) {
  return (
    CONGESTION_META[level] || {
      badge: "secondary",
      color: "#6b7280",
      label: level || "Unknown",
    }
  );
}

export function isHighCongestion(level) {
  return level === "High" || level === "Very High" || level === "Heavy";
}

export function getRouteColor(index, bestIndex) {
  if (index === bestIndex) return ROUTE_COLORS[0];
  const altIndex = index < bestIndex ? index + 1 : index;
  return ROUTE_COLORS[altIndex % ROUTE_COLORS.length] || "#4d0ff6";
}

export function formatTime(minutes) {
  if (!Number.isFinite(minutes)) return "—";
  const rounded = Math.max(1, Math.round(minutes));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
}
