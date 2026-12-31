// Refresh only reads. A resume during confirmation or a write waits for
// the current operation to settle, without resubmitting any form.
function updateClock(resumed = false) {
  if (document.hidden) return;
  syncScene();
  const day = clockDay();
  const changed = day !== currentDay;
  if (changed) {
    currentDay = day;
    invalidate();
    resetHistoryReads();
    clearWeek();
    clearJournal();
    $("date").textContent = journalDate();
    $("doseStat").textContent = $("bgStat").textContent = "…";
    $("receipt").textContent = "";
    showCycles(null);
  } else {
    elapsed();
  }
  if (resumed || changed) {
    if (busy) refreshPending = true;
    else if (config) refresh();
  }
}
function visibilityChanged() {
  if (document.hidden) {
    resetHistoryReads();
    clearWeek();
    clearJournal();
    return;
  }
  updateClock(true);
}
