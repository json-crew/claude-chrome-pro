const QUOTES = [
  { text: "The secret of getting ahead is getting started.", author: "Mark Twain" },
  { text: "Focus on being productive instead of busy.", author: "Tim Ferriss" },
  { text: "It's not that I'm so smart, it's just that I stay with problems longer.", author: "Albert Einstein" },
  { text: "The key is not to prioritize what's on your schedule, but to schedule your priorities.", author: "Stephen Covey" },
  { text: "Amateurs sit and wait for inspiration. The rest of us just get up and go to work.", author: "Stephen King" },
  { text: "Deep work is the ability to focus without distraction on a cognitively demanding task.", author: "Cal Newport" },
  { text: "You will never reach your destination if you stop and throw stones at every dog that barks.", author: "Winston Churchill" },
  { text: "The successful warrior is the average man, with laser-like focus.", author: "Bruce Lee" },
  { text: "Concentrate all your thoughts upon the work at hand.", author: "Alexander Graham Bell" },
  { text: "What you stay focused on will grow.", author: "Roy T. Bennett" },
  { text: "Starve your distractions, feed your focus.", author: "Daniel Goleman" },
  { text: "One of the most important skills in life is learning to say no.", author: "Warren Buffett" },
];

(function init() {
  const params = new URLSearchParams(location.search);
  const domain = params.get("domain") || "unknown";
  const url = params.get("url") || "";

  document.getElementById("blocked-domain").textContent = domain;
  document.title = `Blocked — ${domain}`;

  const q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
  document.getElementById("quote-text").textContent = `"${q.text}"`;
  document.getElementById("quote-author").textContent = `— ${q.author}`;

  loadStats(domain);
  loadPomodoro();
})();

async function loadStats(domain) {
  try {
    const stored = await chrome.storage.local.get("ocic_focus_stats_v1");
    const stats = stored.ocic_focus_stats_v1 || { daily: {}, blocked: {}, pomodoroCompleted: 0 };
    const today = new Date().toISOString().slice(0, 10);
    const todayStats = stats.daily[today] || {};

    let blockedToday = 0;
    for (const [k, v] of Object.entries(todayStats)) {
      if (k !== "_pomodoros") blockedToday += v;
    }

    document.getElementById("stat-blocked").textContent = blockedToday;
    document.getElementById("stat-pomodoros").textContent = todayStats._pomodoros || 0;
    document.getElementById("stats-row").style.display = "flex";
  } catch {}
}

async function loadPomodoro() {
  try {
    const stored = await chrome.storage.local.get("ocic_focus_v1");
    const cfg = stored.ocic_focus_v1 || {};
    const pom = cfg.pomodoro || {};

    if (!pom.active || !pom.startedAt) return;

    const box = document.getElementById("timer-box");
    box.classList.add("visible");

    const badge = document.getElementById("phase-badge");
    badge.textContent = pom.phase === "work" ? "WORK" : pom.phase === "longBreak" ? "LONG BREAK" : "BREAK";
    badge.className = "phase-badge " + (pom.phase === "work" ? "phase-work" : "phase-break");

    function updateTimer() {
      let duration;
      if (pom.phase === "work") duration = pom.workMinutes;
      else if (pom.phase === "longBreak") duration = pom.longBreakMinutes;
      else duration = pom.breakMinutes;

      const elapsed = (Date.now() - pom.startedAt) / 1000;
      const remaining = Math.max(0, duration * 60 - elapsed);
      const mins = Math.floor(remaining / 60);
      const secs = Math.floor(remaining % 60);
      document.getElementById("timer-value").textContent =
        String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");

      if (remaining > 0) requestAnimationFrame(() => setTimeout(updateTimer, 500));
    }
    updateTimer();
  } catch {}
}
