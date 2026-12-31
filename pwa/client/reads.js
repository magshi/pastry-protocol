// Only concurrent care_week reads share a response. Never retain completed
// history, coalesce writes or reuse a read across a refresh or a save.
const pendingHistory = new Map();
function resetHistoryReads() {
  pendingHistory.clear();
}
function readHistory(days, forTimeline = false) {
  const prefix = JSON.stringify([scope, clockDay()]) + ":";
  const key = prefix + days;
  if (pendingHistory.has(key)) return pendingHistory.get(key);
  // A shorter view can use a larger request already in flight, never a
  // completed snapshot. Preserve the length returned by older deployments.
  for(const range of [14,30]){
    const larger=pendingHistory.get(prefix+range);
    if(range<=days||!larger)continue;
    if(forTimeline)return larger;
    return larger.then(r=>r.success?{...r,days:r.days.slice(0,days)}:r);
  }
  const pending = request("care_week", undefined, config, {days}).finally(() => {
    if (pendingHistory.get(key) === pending) pendingHistory.delete(key);
  });
  pendingHistory.set(key, pending);
  return pending;
}
