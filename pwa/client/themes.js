function syncScene(date = new Date()) {
  const root = document.documentElement;
  const scene = $("scene");
  if (!root || !scene || document.hidden || document.querySelector("dialog[open]")) return;
  const period = journalPeriod(date);
  if (root.dataset.period === period) return;
  root.dataset.period = period;
  scene.srcset = "/journal-" + period + ".webp";
  document.querySelector('meta[name="theme-color"]').content = paper[period];
}
document.addEventListener("visibilitychange",()=>syncScene());
document.addEventListener("close",()=>syncScene(),true);
syncScene();
