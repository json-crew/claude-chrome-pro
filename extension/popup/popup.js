const FOCUS_KEY = "ocic_focus_v1";
const STATS_KEY = "ocic_focus_stats_v1";

const DEFAULT_BLOCKLIST = [
  "reddit.com", "twitter.com", "x.com", "facebook.com", "instagram.com",
  "tiktok.com", "youtube.com", "twitch.tv", "9gag.com", "imgur.com",
  "buzzfeed.com", "tumblr.com", "pinterest.com", "snapchat.com", "discord.com",
];

let config = null;
let stats = null;
let pomTimer = null;

// --- Init ---
document.addEventListener("DOMContentLoaded", async () => {
  config = await loadConfig();
  stats = await loadStats();
  renderAll();
  setupListeners();
  startPomodoroTick();
});

async function loadConfig() {
  const stored = await chrome.storage.local.get(FOCUS_KEY);
  const cfg = stored[FOCUS_KEY] || {};
  return {
    enabled: false,
    blocklist: [...DEFAULT_BLOCKLIST],
    customBlocklist: [],
    allowlist: [],
    schedule: { enabled: false, days: [1,2,3,4,5], startHour: 9, startMinute: 0, endHour: 17, endMinute: 0 },
    pomodoro: { active: false, workMinutes: 25, breakMinutes: 5, longBreakMinutes: 15, sessionsBeforeLong: 4, currentSession: 0, phase: "idle", startedAt: null, blockDuringBreak: false },
    strictMode: false,
    notifications: true,
    ...cfg,
  };
}

async function saveConfig() {
  await chrome.storage.local.set({ [FOCUS_KEY]: config });
}

async function loadStats() {
  const stored = await chrome.storage.local.get(STATS_KEY);
  return stored[STATS_KEY] || { daily: {}, blocked: {}, pomodoroCompleted: 0 };
}

// --- Render ---
function renderAll() {
  renderFocusTab();
  renderPomodoroTab();
  renderSitesTab();
  renderStatsTab();
}

function renderFocusTab() {
  document.getElementById("focus-enabled").checked = config.enabled;
  document.getElementById("schedule-enabled").checked = config.schedule.enabled;
  document.getElementById("strict-mode").checked = config.strictMode;
  document.getElementById("notifications-enabled").checked = config.notifications;

  const schedConf = document.getElementById("schedule-config");
  schedConf.style.display = config.schedule.enabled ? "block" : "none";

  if (config.schedule.enabled) {
    document.getElementById("schedule-start").value =
      pad(config.schedule.startHour) + ":" + pad(config.schedule.startMinute);
    document.getElementById("schedule-end").value =
      pad(config.schedule.endHour) + ":" + pad(config.schedule.endMinute);
    document.querySelectorAll(".day-btn").forEach(btn => {
      btn.classList.toggle("active", config.schedule.days.includes(Number(btn.dataset.day)));
    });
    document.getElementById("schedule-desc").textContent =
      `${pad(config.schedule.startHour)}:${pad(config.schedule.startMinute)}–${pad(config.schedule.endHour)}:${pad(config.schedule.endMinute)}`;
  } else {
    document.getElementById("schedule-desc").textContent = "Off";
  }

  const statusEl = document.getElementById("focus-status");
  const svg = statusEl.querySelector("svg").outerHTML;
  if (config.pomodoro.active) {
    const phase = config.pomodoro.phase;
    statusEl.innerHTML = svg + `<span>Pomodoro active — ${phase} phase. Sites are ${phase === "work" || config.pomodoro.blockDuringBreak ? "blocked" : "unblocked"}.</span>`;
  } else if (config.enabled) {
    if (config.schedule.enabled) {
      statusEl.innerHTML = svg + `<span>Focus ON with schedule. Sites blocked during work hours.</span>`;
    } else {
      statusEl.innerHTML = svg + `<span>Focus ON. All listed sites are blocked.</span>`;
    }
  } else {
    statusEl.innerHTML = svg + `<span>Focus mode is off. Toggle it above or start a Pomodoro.</span>`;
  }
}

function renderPomodoroTab() {
  const pom = config.pomodoro;
  document.getElementById("pom-work-val").textContent = pom.workMinutes;
  document.getElementById("pom-break-val").textContent = pom.breakMinutes;
  document.getElementById("pom-long-val").textContent = pom.longBreakMinutes;
  document.getElementById("pom-count-val").textContent = pom.sessionsBeforeLong;
  document.getElementById("pom-block-break").checked = pom.blockDuringBreak;

  const startBtn = document.getElementById("pom-start");
  const stopBtn = document.getElementById("pom-stop");
  const skipBtn = document.getElementById("pom-skip");

  if (pom.active) {
    startBtn.style.display = "none";
    stopBtn.style.display = "";
    skipBtn.style.display = "";
  } else {
    startBtn.style.display = "";
    stopBtn.style.display = "none";
    skipBtn.style.display = "none";
  }

  updatePomodoroDisplay();

  // Session dots
  const sessionsEl = document.getElementById("pom-sessions");
  sessionsEl.innerHTML = "";
  for (let i = 1; i <= pom.sessionsBeforeLong; i++) {
    const dot = document.createElement("div");
    dot.className = "pom-dot";
    if (pom.active && i < pom.currentSession) dot.classList.add("done");
    if (pom.active && i === pom.currentSession) dot.classList.add("current");
    sessionsEl.appendChild(dot);
  }
}

function updatePomodoroDisplay() {
  const pom = config.pomodoro;
  const timerEl = document.getElementById("pom-timer");
  const phaseEl = document.getElementById("pom-phase");

  if (!pom.active || !pom.startedAt) {
    timerEl.textContent = pad(pom.workMinutes) + ":00";
    timerEl.className = "pom-timer";
    phaseEl.textContent = "Ready";
    return;
  }

  let duration;
  if (pom.phase === "work") duration = pom.workMinutes;
  else if (pom.phase === "longBreak") duration = pom.longBreakMinutes;
  else duration = pom.breakMinutes;

  const elapsed = (Date.now() - pom.startedAt) / 1000;
  const remaining = Math.max(0, duration * 60 - elapsed);
  const mins = Math.floor(remaining / 60);
  const secs = Math.floor(remaining % 60);

  timerEl.textContent = pad(mins) + ":" + pad(secs);
  timerEl.className = "pom-timer " + (pom.phase === "work" ? "work" : "break");

  const phaseNames = { work: "Work", break: "Break", longBreak: "Long Break", idle: "Ready" };
  phaseEl.textContent = phaseNames[pom.phase] || pom.phase;

  // Auto-advance
  if (remaining <= 0) {
    advancePomodoro();
  }
}

async function advancePomodoro() {
  const pom = config.pomodoro;
  if (pom.phase === "work") {
    // Record completion
    const today = new Date().toISOString().slice(0, 10);
    if (!stats.daily[today]) stats.daily[today] = {};
    stats.daily[today]._pomodoros = (stats.daily[today]._pomodoros || 0) + 1;
    stats.pomodoroCompleted = (stats.pomodoroCompleted || 0) + 1;
    await chrome.storage.local.set({ [STATS_KEY]: stats });

    if (pom.currentSession >= pom.sessionsBeforeLong) {
      pom.phase = "longBreak";
      pom.currentSession = 0;
    } else {
      pom.phase = "break";
    }
  } else {
    pom.phase = "work";
    pom.currentSession++;
  }
  pom.startedAt = Date.now();
  await saveConfig();

  if (config.notifications) {
    try {
      const phase = pom.phase === "work" ? "Time to focus!" : "Take a break!";
      chrome.notifications.create({ type: "basic", iconUrl: "../icons/icon128.png", title: "Pomodoro", message: phase });
    } catch {}
  }

  renderPomodoroTab();
  renderFocusTab();
  renderStatsTab();
}

function renderSitesTab() {
  const listEl = document.getElementById("site-list");
  const all = [...new Set([...config.blocklist, ...config.customBlocklist])].sort();
  listEl.innerHTML = all.map(domain => `
    <div class="site-item">
      <span class="domain-text">${escHtml(domain)}</span>
      <button class="remove-btn" data-domain="${escHtml(domain)}" data-list="block" title="Remove">&times;</button>
    </div>
  `).join("");

  const allowEl = document.getElementById("allow-list");
  allowEl.innerHTML = (config.allowlist || []).map(domain => `
    <div class="site-item">
      <span class="domain-text">${escHtml(domain)}</span>
      <button class="remove-btn" data-domain="${escHtml(domain)}" data-list="allow" title="Remove">&times;</button>
    </div>
  `).join("");
}

function renderStatsTab() {
  const today = new Date().toISOString().slice(0, 10);
  const todayData = stats.daily[today] || {};

  let blockedToday = 0;
  const topSites = [];
  for (const [k, v] of Object.entries(todayData)) {
    if (k === "_pomodoros") continue;
    blockedToday += v;
    topSites.push({ domain: k, count: v });
  }
  topSites.sort((a, b) => b.count - a.count);

  document.getElementById("stats-blocked-today").textContent = blockedToday;
  document.getElementById("stats-pom-today").textContent = todayData._pomodoros || 0;
  document.getElementById("stats-pom-total").textContent = stats.pomodoroCompleted || 0;

  const topEl = document.getElementById("top-sites");
  if (topSites.length === 0) {
    topEl.innerHTML = '<div style="color:var(--text-dim);font-size:12px;padding:8px 0">No blocked attempts today</div>';
  } else {
    topEl.innerHTML = topSites.slice(0, 8).map(s => `
      <div class="top-site">
        <span class="domain-name">${escHtml(s.domain)}</span>
        <span class="count">${s.count}</span>
      </div>
    `).join("");
  }

  // 7-day chart
  const chartEl = document.getElementById("chart-7d");
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const dayData = stats.daily[key] || {};
    let total = 0;
    for (const [k, v] of Object.entries(dayData)) {
      if (k !== "_pomodoros") total += v;
    }
    days.push({ label: ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getDay()], count: total });
  }

  const max = Math.max(1, ...days.map(d => d.count));
  chartEl.innerHTML = days.map(d => {
    const h = Math.max(2, (d.count / max) * 60);
    return `
      <div class="chart-bar-wrap">
        <div style="flex:1;display:flex;align-items:flex-end;width:100%">
          <div class="chart-bar" style="height:${h}px" title="${d.count} blocks"></div>
        </div>
        <div class="chart-label">${d.label}</div>
      </div>
    `;
  }).join("");
}

// --- Event Listeners ---
function setupListeners() {
  // Tab switching
  document.querySelectorAll(".tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
      document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById("panel-" + tab.dataset.tab).classList.add("active");
    });
  });

  // Focus toggle
  document.getElementById("focus-enabled").addEventListener("change", async (e) => {
    if (config.strictMode && config.pomodoro.active && config.pomodoro.phase === "work" && !e.target.checked) {
      e.target.checked = true;
      return;
    }
    config.enabled = e.target.checked;
    await saveConfig();
    renderFocusTab();
  });

  // Schedule toggle
  document.getElementById("schedule-enabled").addEventListener("change", async (e) => {
    config.schedule.enabled = e.target.checked;
    await saveConfig();
    renderFocusTab();
  });

  // Schedule time
  document.getElementById("schedule-start").addEventListener("change", async (e) => {
    const [h, m] = e.target.value.split(":").map(Number);
    config.schedule.startHour = h;
    config.schedule.startMinute = m;
    await saveConfig();
    renderFocusTab();
  });

  document.getElementById("schedule-end").addEventListener("change", async (e) => {
    const [h, m] = e.target.value.split(":").map(Number);
    config.schedule.endHour = h;
    config.schedule.endMinute = m;
    await saveConfig();
    renderFocusTab();
  });

  // Day buttons
  document.querySelectorAll(".day-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const day = Number(btn.dataset.day);
      const idx = config.schedule.days.indexOf(day);
      if (idx >= 0) config.schedule.days.splice(idx, 1);
      else config.schedule.days.push(day);
      await saveConfig();
      renderFocusTab();
    });
  });

  // Strict mode
  document.getElementById("strict-mode").addEventListener("change", async (e) => {
    config.strictMode = e.target.checked;
    await saveConfig();
  });

  // Notifications
  document.getElementById("notifications-enabled").addEventListener("change", async (e) => {
    config.notifications = e.target.checked;
    await saveConfig();
  });

  // Pomodoro start/stop/skip
  document.getElementById("pom-start").addEventListener("click", async () => {
    config.pomodoro.active = true;
    config.pomodoro.phase = "work";
    config.pomodoro.currentSession = 1;
    config.pomodoro.startedAt = Date.now();
    await saveConfig();
    renderPomodoroTab();
    renderFocusTab();
  });

  document.getElementById("pom-stop").addEventListener("click", async () => {
    config.pomodoro.active = false;
    config.pomodoro.phase = "idle";
    config.pomodoro.startedAt = null;
    config.pomodoro.currentSession = 0;
    await saveConfig();
    renderPomodoroTab();
    renderFocusTab();
  });

  document.getElementById("pom-skip").addEventListener("click", async () => {
    await advancePomodoro();
  });

  // Stepper buttons
  document.querySelectorAll(".step-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const target = btn.dataset.target;
      const dir = Number(btn.dataset.dir);
      const map = {
        "pom-work": ["workMinutes", 5, 90],
        "pom-break": ["breakMinutes", 1, 30],
        "pom-long": ["longBreakMinutes", 5, 60],
        "pom-count": ["sessionsBeforeLong", 1, 10],
      };
      const [key, min, max] = map[target];
      config.pomodoro[key] = Math.min(max, Math.max(min, config.pomodoro[key] + dir));
      await saveConfig();
      renderPomodoroTab();
    });
  });

  // Block during break
  document.getElementById("pom-block-break").addEventListener("change", async (e) => {
    config.pomodoro.blockDuringBreak = e.target.checked;
    await saveConfig();
  });

  // Add site
  const addSiteInput = document.getElementById("add-site-input");
  document.getElementById("add-site-btn").addEventListener("click", () => addSite(addSiteInput));
  addSiteInput.addEventListener("keydown", (e) => { if (e.key === "Enter") addSite(addSiteInput); });

  // Add allow
  const addAllowInput = document.getElementById("add-allow-input");
  document.getElementById("add-allow-btn").addEventListener("click", () => addAllow(addAllowInput));
  addAllowInput.addEventListener("keydown", (e) => { if (e.key === "Enter") addAllow(addAllowInput); });

  // Remove site (delegated)
  document.getElementById("site-list").addEventListener("click", async (e) => {
    const btn = e.target.closest(".remove-btn");
    if (!btn) return;
    const domain = btn.dataset.domain;
    config.blocklist = config.blocklist.filter(d => d !== domain);
    config.customBlocklist = config.customBlocklist.filter(d => d !== domain);
    await saveConfig();
    renderSitesTab();
  });

  document.getElementById("allow-list").addEventListener("click", async (e) => {
    const btn = e.target.closest(".remove-btn");
    if (!btn) return;
    config.allowlist = config.allowlist.filter(d => d !== btn.dataset.domain);
    await saveConfig();
    renderSitesTab();
  });

  // Reset defaults
  document.getElementById("reset-defaults").addEventListener("click", async () => {
    config.blocklist = [...DEFAULT_BLOCKLIST];
    config.customBlocklist = [];
    await saveConfig();
    renderSitesTab();
  });

  // Clear stats
  document.getElementById("clear-stats").addEventListener("click", async () => {
    stats = { daily: {}, blocked: {}, pomodoroCompleted: 0 };
    await chrome.storage.local.set({ [STATS_KEY]: stats });
    renderStatsTab();
  });
}

async function addSite(input) {
  let domain = input.value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  if (!domain) return;
  if (!config.customBlocklist.includes(domain) && !config.blocklist.includes(domain)) {
    config.customBlocklist.push(domain);
    await saveConfig();
    renderSitesTab();
  }
  input.value = "";
}

async function addAllow(input) {
  let domain = input.value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  if (!domain) return;
  if (!config.allowlist.includes(domain)) {
    config.allowlist.push(domain);
    await saveConfig();
    renderSitesTab();
  }
  input.value = "";
}

// --- Pomodoro tick ---
function startPomodoroTick() {
  if (pomTimer) clearInterval(pomTimer);
  pomTimer = setInterval(() => {
    if (config && config.pomodoro.active) {
      updatePomodoroDisplay();
    }
  }, 500);
}

// --- Helpers ---
function pad(n) { return String(n).padStart(2, "0"); }
function escHtml(s) { return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
