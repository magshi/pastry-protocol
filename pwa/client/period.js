const paper = {morning:"#200419",afternoon:"#021d23",evening:"#24031b",night:"#030d1e"};
function journalPeriod(date) {
  const hour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone:"America/Los_Angeles",hour:"2-digit",hourCycle:"h23"
  }).format(date));
  if (hour < 6 || hour >= 22) return "night";
  if (hour < 12) return "morning";
  return hour < 17 ? "afternoon" : "evening";
}
