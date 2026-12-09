// Focus Manager — site blocking, Pomodoro timer, usage stats.
// Pure storage + logic module, no UI. Consumed by background.js and popup.

const FOCUS_STORAGE_KEY = "ocic_focus_v1";
const FOCUS_STATS_KEY = "ocic_focus_stats_v1";
const FOCUS_SESSION_KEY = "ocic_focus_session_v1";

const DEFAULT_BLOCKLIST = [
  "reddit.com",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
  "twitch.tv",
  "9gag.com",
  "imgur.com",
  "buzzfeed.com",
  "tumblr.com",
  "pinterest.com",
  "snapchat.com",
  "discord.com",
];

const DEFAULT_CONFIG = {
  enabled: false,
  blocklist: [...DEFAULT_BLOCKLIST],
  customBlocklist: [],
  allowlist: [],
  schedule: {
    enabled: false,
    days: [1, 2, 3, 4, 5], // Mon-Fri
    startHour: 9,
    startMinute: 0,
    endHour: 17,
    endMinute: 0,
  },
  pomodoro: {
    active: false,
    workMinutes: 25,
    breakMinutes: 5,
    longBreakMinutes: 15,
    sessionsBeforeLong: 4,
    currentSession: 0,
    phase: "idle", // idle | work | break | longBreak
    startedAt: null,
    blockDuringBreak: false,
  },
  redirectUrl: chrome.runtime.getURL("focus/blocked.html"),
  strictMode: false, // can't disable during pomodoro work phase
  notifications: true,
};

let _config = null;
let _stats = null;
let _pomodoroTimer = null;

async function loadConfig() {
  if (_config) return _config;
  const stored = await chrome.storage.local.get(FOCUS_STORAGE_KEY);
  _config = { ...DEFAULT_CONFIG, ...(stored[FOCUS_STORAGE_KEY] || {}) };
  _config.blocklist = _config.blocklist || [...DEFAULT_BLOCKLIST];
  _config.customBlocklist = _config.customBlocklist || [];
  _config.allowlist = _config.allowlist || [];
  _config.pomodoro = { ...DEFAULT_CONFIG.pomodoro, ...(_config.pomodoro || {}) };
  _config.schedule = { ...DEFAULT_CONFIG.schedule, ...(_config.schedule || {}) };
  return _config;
}

async function saveConfig(cfg) {
  _config = cfg;
  await chrome.storage.local.set({ [FOCUS_STORAGE_KEY]: cfg });
  return cfg;
}

async function getConfig() {
  return await loadConfig();
}

async function updateConfig(partial) {
  const cfg = await loadConfig();
  Object.assign(cfg, partial);
  return await saveConfig(cfg);
}

function getAllBlockedDomains(cfg) {
  const all = new Set([...cfg.blocklist, ...cfg.customBlocklist]);
  for (const a of cfg.allowlist) all.delete(a);
  return all;
}

function extractDomain(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function domainMatches(pageDomain, blockedDomain) {
  if (!pageDomain || !blockedDomain) return false;
  const pd = pageDomain.toLowerCase();
  const bd = blockedDomain.toLowerCase();
  return pd === bd || pd.endsWith("." + bd);
}

function isInSchedule(cfg) {
  if (!cfg.schedule.enabled) return true; // no schedule = always active
  const now = new Date();
  const day = now.getDay(); // 0=Sun
  if (!cfg.schedule.days.includes(day)) return false;
  const mins = now.getHours() * 60 + now.getMinutes();
  const start = cfg.schedule.startHour * 60 + cfg.schedule.startMinute;
  const end = cfg.schedule.endHour * 60 + cfg.schedule.endMinute;
  return mins >= start && mins < end;
}

function isPomodoroBlocking(cfg) {
  if (!cfg.pomodoro.active) return false;
  if (cfg.pomodoro.phase === "work") return true;
  if (cfg.pomodoro.phase === "break" || cfg.pomodoro.phase === "longBreak") {
    return cfg.pomodoro.blockDuringBreak;
  }
  return false;
}

async function shouldBlock(url) {
  const cfg = await loadConfig();
  if (!cfg.enabled && !cfg.pomodoro.active) return false;

  const domain = extractDomain(url);
  if (!domain) return false;

  // Skip extension pages and chrome internal
  if (url.startsWith("chrome") || url.startsWith("about:") || url.startsWith("chrome-extension://")) return false;

  const blocked = getAllBlockedDomains(cfg);
  const isBlocked = [...blocked].some((bd) => domainMatches(domain, bd));
  if (!isBlocked) return false;

  // Pomodoro takes priority
  if (cfg.pomodoro.active) return isPomodoroBlocking(cfg);

  // Schedule check
  if (cfg.schedule.enabled && !isInSchedule(cfg)) return false;

  return cfg.enabled;
}

// --- Usage Stats ---
async function loadStats() {
  if (_stats) return _stats;
  const stored = await chrome.storage.local.get(FOCUS_STATS_KEY);
  _stats = stored[FOCUS_STATS_KEY] || { daily: {}, blocked: {}, pomodoroCompleted: 0 };
  return _stats;
}

async function saveStats() {
  if (!_stats) return;
  await chrome.storage.local.set({ [FOCUS_STATS_KEY]: _stats });
}

async function recordBlock(domain) {
  const stats = await loadStats();
  const today = new Date().toISOString().slice(0, 10);
  if (!stats.daily[today]) stats.daily[today] = {};
  stats.daily[today][domain] = (stats.daily[today][domain] || 0) + 1;
  stats.blocked[domain] = (stats.blocked[domain] || 0) + 1;
  await saveStats();
}

async function recordPomodoroComplete() {
  const stats = await loadStats();
  stats.pomodoroCompleted = (stats.pomodoroCompleted || 0) + 1;
  const today = new Date().toISOString().slice(0, 10);
  if (!stats.daily[today]) stats.daily[today] = {};
  stats.daily[today]._pomodoros = (stats.daily[today]._pomodoros || 0) + 1;
  await saveStats();
}

async function getStats() {
  return await loadStats();
}

async function clearStats() {
  _stats = { daily: {}, blocked: {}, pomodoroCompleted: 0 };
  await saveStats();
  return _stats;
}

// --- Pomodoro ---
async function startPomodoro() {
  const cfg = await loadConfig();
  cfg.pomodoro.active = true;
  cfg.pomodoro.phase = "work";
  cfg.pomodoro.currentSession = 1;
  cfg.pomodoro.startedAt = Date.now();
  await saveConfig(cfg);
  return cfg.pomodoro;
}

async function stopPomodoro() {
  const cfg = await loadConfig();
  cfg.pomodoro.active = false;
  cfg.pomodoro.phase = "idle";
  cfg.pomodoro.startedAt = null;
  cfg.pomodoro.currentSession = 0;
  await saveConfig(cfg);
  return cfg.pomodoro;
}

async function pomodoroTick() {
  const cfg = await loadConfig();
  if (!cfg.pomodoro.active || !cfg.pomodoro.startedAt) return cfg.pomodoro;

  const now = Date.now();
  const elapsed = (now - cfg.pomodoro.startedAt) / 1000 / 60; // minutes

  let phaseDuration;
  if (cfg.pomodoro.phase === "work") phaseDuration = cfg.pomodoro.workMinutes;
  else if (cfg.pomodoro.phase === "longBreak") phaseDuration = cfg.pomodoro.longBreakMinutes;
  else phaseDuration = cfg.pomodoro.breakMinutes;

  if (elapsed >= phaseDuration) {
    // Phase complete
    if (cfg.pomodoro.phase === "work") {
      await recordPomodoroComplete();
      if (cfg.pomodoro.currentSession >= cfg.pomodoro.sessionsBeforeLong) {
        cfg.pomodoro.phase = "longBreak";
        cfg.pomodoro.currentSession = 0;
      } else {
        cfg.pomodoro.phase = "break";
      }
    } else {
      // Break over, next work
      cfg.pomodoro.phase = "work";
      cfg.pomodoro.currentSession++;
    }
    cfg.pomodoro.startedAt = Date.now();
    await saveConfig(cfg);
  }

  return {
    ...cfg.pomodoro,
    remainingMs: Math.max(0, (phaseDuration * 60 * 1000) - (now - cfg.pomodoro.startedAt)),
  };
}

function getPomodoroTimeLeft(pomodoro) {
  if (!pomodoro.active || !pomodoro.startedAt) return null;
  let phaseDuration;
  if (pomodoro.phase === "work") phaseDuration = pomodoro.workMinutes;
  else if (pomodoro.phase === "longBreak") phaseDuration = pomodoro.longBreakMinutes;
  else phaseDuration = pomodoro.breakMinutes;

  const elapsed = (Date.now() - pomodoro.startedAt) / 1000 / 60;
  const remaining = Math.max(0, phaseDuration - elapsed);
  return { minutes: Math.floor(remaining), seconds: Math.floor((remaining % 1) * 60) };
}

// Prune stats older than 30 days
async function pruneOldStats() {
  const stats = await loadStats();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  for (const day of Object.keys(stats.daily)) {
    if (day < cutoffStr) delete stats.daily[day];
  }
  await saveStats();
}

export {
  loadConfig,
  saveConfig,
  getConfig,
  updateConfig,
  getAllBlockedDomains,
  shouldBlock,
  extractDomain,
  domainMatches,
  recordBlock,
  getStats,
  clearStats,
  startPomodoro,
  stopPomodoro,
  pomodoroTick,
  getPomodoroTimeLeft,
  pruneOldStats,
  DEFAULT_BLOCKLIST,
};
