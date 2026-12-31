// Only concurrent care_week reads share a response. Never retain completed
// history, coalesce writes or reuse a read across a refresh or a save.
const pendingHistory = new Map();
function resetHistoryReads() {
  pendingHistory.clear();
}
function readHistory(days, forTimeline = false) {
  const prefix = JSON.stringify([scope, clockDay()]) + ":";
  // The journal uses only today and yesterday. If a fortnight is already
  // loading, use that response without changing the chart's selected range.
  if (forTimeline && pendingHistory.has(prefix + 14)) return pendingHistory.get(prefix + 14);
  const key = prefix + days;
  if (!pendingHistory.has(key)) {
    const pending = request("care_week", undefined, config, {days}).finally(() => {
      if (pendingHistory.get(key) === pending) pendingHistory.delete(key);
    });
    pendingHistory.set(key, pending);
  }
  return pendingHistory.get(key);
}
