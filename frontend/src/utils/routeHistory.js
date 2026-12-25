/* ---------- Saving searches (per user, in browser localStorage) ---------- */

const keyFor = () => {
  try {
    const user = JSON.parse(localStorage.getItem("user"));
    return `trafficiq_history_${user?.email || "guest"}`;
  } catch {
    return "trafficiq_history_guest";
  }
};

export function getSearches() {
  try {
    const parsed = JSON.parse(localStorage.getItem(keyFor()));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSearch(entry) {
  const item = {
    id: Date.now().toString(),
    date: new Date().toISOString(),
    ...entry,
  };
  const list = [item, ...getSearches()].slice(0, 50);
  localStorage.setItem(keyFor(), JSON.stringify(list));
  return item.id;
}

export function clearSearches() {
  localStorage.removeItem(keyFor());
}

/* ---------- Real dashboard stats derived from saved searches ---------- */

const shortLabel = (s) => {
  const text = `${s.from || ""}→${s.to || ""}`;
  return text.length > 14 ? `${text.slice(0, 12)}…` : text;
};

export function computeHistoryStats(searches) {
  const totalSearches = searches.length;

  const withCongestion = searches.filter((s) =>
    Number.isFinite(Number(s.predictedCongestion))
  );
  const averageCongestion = withCongestion.length
    ? withCongestion.reduce(
        (sum, s) => sum + Number(s.predictedCongestion),
        0
      ) / withCongestion.length
    : null;

  const withSpeed = searches.filter((s) =>
    Number.isFinite(Number(s.liveSpeedKmph)) && Number(s.liveSpeedKmph) > 0
  );
  const averageSpeed = withSpeed.length
    ? withSpeed.reduce((sum, s) => sum + Number(s.liveSpeedKmph), 0) /
      withSpeed.length
    : null;

  // Most recent 8 searches, oldest -> newest for charts
  const recent = searches.slice(0, 8).reverse();

  const congestionSeries = recent
    .filter((s) => Number.isFinite(Number(s.predictedCongestion)))
    .map((s) => ({
      label: shortLabel(s),
      fullLabel: `${s.from} → ${s.to}`,
      value: Math.round(Number(s.predictedCongestion) * 10) / 10,
      level: s.level,
    }));

  const durationSeries = recent
    .filter((s) => Number.isFinite(Number(s.minutes)))
    .map((s) => ({
      label: shortLabel(s),
      fullLabel: `${s.from} → ${s.to}`,
      value: Math.max(1, Math.round(Number(s.minutes))),
      level: s.level,
    }));

  return {
    totalSearches,
    averageCongestion,
    averageSpeed,
    congestionSeries,
    durationSeries,
  };
}
