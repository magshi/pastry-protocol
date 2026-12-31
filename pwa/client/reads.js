// Only concurrent care_week reads share a response. Never retain completed
// history, coalesce writes or reuse a read across a refresh or a save.
const pendingHistory = new Map();
function resetHistoryReads() {
  pendingHistory.clear();
}
function readHistory(days, forTimeline = false) {
  const prefix = JSON.stringify([scope, clockDay()]) + ":";
  // The journal needs only today and yesterday.
  if (forTimeline) for(const range of [30,14]){
    if(pendingHistory.has(prefix+range))return pendingHistory.get(prefix+range);
  }
  const key = prefix + days;
  if (!pendingHistory.has(key)) {
    const pending = request("care_week", undefined, config, {days}).finally(() => {
      if (pendingHistory.get(key) === pending) pendingHistory.delete(key);
    });
    pendingHistory.set(key, pending);
  }
  return pendingHistory.get(key);
}
