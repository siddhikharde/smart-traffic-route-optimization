// In dev, default to relative "/api/..." so Vite proxies to the hosted backend without CORS issues.
// In production builds, default to the hosted Render backend (override with VITE_API_BASE_URL).
const DEFAULT_BACKEND_URL =
  "https://smart-traffic-route-optimization-4jan.onrender.com";

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ??
  (import.meta.env.DEV ? "" : DEFAULT_BACKEND_URL)
).replace(/\/+$/, "");

const apiUrl = (path) => `${API_BASE_URL}${path}`;

const DAYS_OF_WEEK = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export const WEATHER_OPTIONS = ["Clear", "Rain", "Fog", "Overcast", "Windy"];
export const ROADWORK_OPTIONS = ["No", "Yes"];

export function buildDefaultTrafficInput(overrides = {}) {
  const now = new Date();
  return {
    areaName: "Indiranagar",
    roadIntersectionName: "CMH Road",
    trafficVolume: 30000,
    averageSpeed: 35,
    incidentReports: 1,
    publicTransportUsage: 45,
    trafficSignalCompliance: 80,
    parkingUsage: 75,
    pedestrianAndCyclistCount: 100,
    weatherConditions: "Clear",
    roadworkAndConstructionActivity: "No",
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    dayOfWeek: DAYS_OF_WEEK[now.getDay()],
    ...overrides,
  };
}

async function parseErrorMessage(res) {
  const fallback = `Request failed (HTTP ${res.status}).`;
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const json = JSON.parse(text);
      if (json.message) return json.message;
      if (json.error) return `${json.error} (HTTP ${res.status})`;
    } catch {
      return text.length < 220 ? text : fallback;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Checks whether the Spring Boot traffic API is reachable.
 * GET /api/traffic/status
 */
export async function checkTrafficStatus() {
  const res = await fetch(apiUrl("/api/traffic/status"));
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.text();
}

/**
 * Parses backend RouteOption.geometry (JSON string containing GeoJSON LineString)
 * into Leaflet [lat, lon] coordinate pairs.
 */
export function parseRouteGeometry(geometry) {
  if (!geometry) return [];
  const geo = typeof geometry === "string" ? JSON.parse(geometry) : geometry;
  if (!geo || !Array.isArray(geo.coordinates)) return [];
  return geo.coordinates
    .filter((pair) => Array.isArray(pair) && pair.length >= 2)
    .map(([lon, lat]) => [Number(lat), Number(lon)])
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon));
}

/**
 * Converts a RouteResponse from Spring Boot into the shape used by RouteMap and RouteResults.
 */
export function normalizeRouteResponse(data) {
  const rawRoutes = Array.isArray(data?.routes) ? data.routes : [];
  if (!rawRoutes.length) {
    throw new Error("No driving routes were returned by the backend.");
  }

  const routes = rawRoutes.map((r, i) => {
    const baseMinutes = Number(r.durationMinutes) || 0;
    const hasPredicted = Number.isFinite(Number(r.predictedDurationMinutes)) && Number(r.predictedDurationMinutes) > 0;
    const predictedDurationMinutes = hasPredicted
      ? Number(r.predictedDurationMinutes)
      : baseMinutes;
    const trafficDelayMinutes = Number.isFinite(Number(r.trafficDelayMinutes))
      ? Math.max(0, Number(r.trafficDelayMinutes))
      : Math.max(0, predictedDurationMinutes - baseMinutes);

    return {
      index: i,
      name: `Route ${i + 1}`,
      distanceKm: Number(r.distanceKm) || 0,
      baseDurationMinutes: baseMinutes,
      durationMinutes: predictedDurationMinutes,
      predictedDurationMinutes,
      trafficDelayMinutes,
      minutes: Math.max(1, Math.round(predictedDurationMinutes)),
      liveSpeedKmph: Number(r.liveSpeedKmph) || 0,
      predictedCongestion: Number(r.predictedCongestion) || 0,
      level: r.congestionLevel || "Unknown",
      recommended: Boolean(r.recommended),
      recommendationMessage:
        r.recommendationMessage ||
        (r.recommended ? "Recommended route" : "Alternative route"),
      coords: parseRouteGeometry(r.geometry),
    };
  });

  const foundBest = routes.findIndex((r) => r.recommended);
  const bestIndex = foundBest >= 0 ? foundBest : 0;

  return {
    origin: data.origin,
    destination: data.destination,
    message: data.message,
    routes,
    bestIndex,
  };
}

/**
 * Calls Spring Boot POST /api/routes with exact RouteRequest DTO field names.
 */
export async function fetchOptimizedRoutes({
  originLatitude,
  originLongitude,
  destinationLatitude,
  destinationLongitude,
  traffic,
}) {
  const payload = {
    originLatitude: Number(originLatitude),
    originLongitude: Number(originLongitude),
    destinationLatitude: Number(destinationLatitude),
    destinationLongitude: Number(destinationLongitude),
    traffic: {
      areaName: traffic.areaName,
      roadIntersectionName: traffic.roadIntersectionName,
      trafficVolume: Number(traffic.trafficVolume),
      averageSpeed: Number(traffic.averageSpeed),
      incidentReports: Math.round(Number(traffic.incidentReports)),
      publicTransportUsage: Number(traffic.publicTransportUsage),
      trafficSignalCompliance: Number(traffic.trafficSignalCompliance),
      parkingUsage: Number(traffic.parkingUsage),
      pedestrianAndCyclistCount: Math.round(Number(traffic.pedestrianAndCyclistCount)),
      weatherConditions: traffic.weatherConditions,
      roadworkAndConstructionActivity: traffic.roadworkAndConstructionActivity,
      year: Math.round(Number(traffic.year)),
      month: Math.round(Number(traffic.month)),
      day: Math.round(Number(traffic.day)),
      dayOfWeek: traffic.dayOfWeek,
    },
  };

  let res;
  try {
    res = await fetch(apiUrl("/api/routes"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(
      "Cannot reach the Spring Boot backend. If it is hosted on Render, it may be waking up—please try again in a moment."
    );
  }

  if (!res.ok) {
    const details = await parseErrorMessage(res);
    throw new Error(
      `Backend route optimization failed: ${details}`
    );
  }

  const data = await res.json();
  return normalizeRouteResponse(data);
}

/**
 * Calls Spring Boot POST /api/traffic/predict with exact TrafficPredictionRequest DTO fields.
 */
export async function predictTraffic(traffic) {
  let res;
  try {
    res = await fetch(apiUrl("/api/traffic/predict"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(traffic),
    });
  } catch {
    throw new Error(
      "Cannot reach the Spring Boot backend. Please try again in a moment."
    );
  }

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  return res.json();
}
