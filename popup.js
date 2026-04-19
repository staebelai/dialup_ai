const STORAGE_ENABLED_KEY = "dialupEnabled";
const STORAGE_VOLUME_KEY = "dialupVolume";
const STORAGE_WAIT_SECONDS_KEY = "dialupWaitSeconds";
const STORAGE_WAIT_SINCE_KEY = "dialupWaitSince";

/** Optional: your Ko-fi, Buy Me a Coffee, PayPal.me, or Stripe Payment Link. Leave empty to hide. */
const TIP_JAR_URL = "https://ko-fi.com/trevorstaebel";

function parseStoredNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function readSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get(
      [
        STORAGE_ENABLED_KEY,
        STORAGE_VOLUME_KEY,
        STORAGE_WAIT_SECONDS_KEY,
        STORAGE_WAIT_SINCE_KEY
      ],
      (result) => {
        if (chrome.runtime.lastError) {
          resolve({
            enabled: true,
            volume: 0.6,
            waitedSeconds: 0,
            waitedSince: Date.now()
          });
          return;
        }
        resolve({
          enabled: STORAGE_ENABLED_KEY in result
            ? Boolean(result[STORAGE_ENABLED_KEY])
            : true,
          volume: STORAGE_VOLUME_KEY in result
            ? clamp01(parseStoredNumber(result[STORAGE_VOLUME_KEY], 0.6))
            : 0.6,
          waitedSeconds:
            STORAGE_WAIT_SECONDS_KEY in result
              ? Math.max(
                  0,
                  Math.floor(
                    parseStoredNumber(result[STORAGE_WAIT_SECONDS_KEY], 0)
                  )
                )
              : 0,
          waitedSince:
            STORAGE_WAIT_SINCE_KEY in result
              ? parseStoredNumber(result[STORAGE_WAIT_SINCE_KEY], Date.now())
              : Date.now()
        });
      }
    );
  });
}

function writeSettings(patch) {
  return new Promise((resolve) => {
    chrome.storage.local.set(patch, () => resolve());
  });
}

const DIALUP_TAB_URL_MARKERS = [
  "://chatgpt.com",
  "://chat.openai.com",
  "://claude.ai",
  "://gemini.google.com"
];

/** Push settings to every tab where this extension is active (fixes wrong focused tab). */
function notifyAllDialupTabs(patch) {
  try {
    chrome.tabs.query({}, (tabs) => {
      if (chrome.runtime.lastError) return;
      for (const tab of tabs) {
        const u = tab.url || "";
        if (!DIALUP_TAB_URL_MARKERS.some((m) => u.includes(m))) continue;
        if (patch.enabled !== undefined) {
          chrome.tabs.sendMessage(
            tab.id,
            { type: "dialup-set-enabled", enabled: patch.enabled },
            () => {
              void chrome.runtime.lastError;
            }
          );
        }
        if (patch.volume !== undefined) {
          chrome.tabs.sendMessage(
            tab.id,
            { type: "dialup-set-volume", volume: patch.volume },
            () => {
              void chrome.runtime.lastError;
            }
          );
        }
      }
    });
  } catch {
    // ignore
  }
}

function clamp01(value) {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function statusLabel({ enabled, volume }) {
  if (!enabled) return "Sound is disabled.";
  const pct = Math.round(clamp01(volume) * 100);
  return `Sound will play while AI is generating. Volume ${pct}%.`;
}

function formatDuration(totalSeconds) {
  let remaining = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const units = [
    { name: "day", seconds: 86400 },
    { name: "hour", seconds: 3600 },
    { name: "minute", seconds: 60 },
    { name: "second", seconds: 1 }
  ];

  const parts = [];
  for (const unit of units) {
    if (remaining < unit.seconds) continue;
    const value = Math.floor(remaining / unit.seconds);
    remaining -= value * unit.seconds;
    const label = value === 1 ? unit.name : `${unit.name}s`;
    parts.push(`${value} ${label}`);
  }

  if (parts.length === 0) return "0 seconds";
  return parts.join(" ");
}

function formatSince(ts) {
  const date = new Date(Number(ts) || Date.now());
  if (Number.isNaN(date.getTime())) return "unknown date";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric"
  });
}

function waitedLabel({ waitedSeconds, waitedSince }) {
  return `You have waited ${formatDuration(waitedSeconds)} on AI since ${formatSince(
    waitedSince
  )}.`;
}

async function init() {
  const toggle = document.getElementById("enabledToggle");
  const volumeRange = document.getElementById("volumeRange");
  const status = document.getElementById("statusText");
  const waited = document.getElementById("waitedText");
  const resetBtn = document.getElementById("resetStatsBtn");

  const settings = await readSettings();
  toggle.checked = settings.enabled;
  volumeRange.value = String(Math.round(clamp01(settings.volume) * 100));
  status.textContent = statusLabel(settings);
  waited.textContent = waitedLabel(settings);

  const refreshAll = async () => {
    const latest = await readSettings();
    status.textContent = statusLabel(latest);
    waited.textContent = waitedLabel(latest);
  };

  toggle.addEventListener("change", async () => {
    await writeSettings({ [STORAGE_ENABLED_KEY]: toggle.checked });
    notifyAllDialupTabs({ enabled: toggle.checked });
    await refreshAll();
  });

  volumeRange.addEventListener("input", async () => {
    const vol = clamp01(Number(volumeRange.value) / 100);
    await writeSettings({ [STORAGE_VOLUME_KEY]: vol });
    notifyAllDialupTabs({ volume: vol });
    await refreshAll();
  });

  resetBtn.addEventListener("click", async () => {
    await writeSettings({
      [STORAGE_WAIT_SECONDS_KEY]: 0,
      [STORAGE_WAIT_SINCE_KEY]: Date.now()
    });
    await refreshAll();
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (
      changes[STORAGE_WAIT_SECONDS_KEY] ||
      changes[STORAGE_WAIT_SINCE_KEY] ||
      changes[STORAGE_ENABLED_KEY] ||
      changes[STORAGE_VOLUME_KEY]
    ) {
      refreshAll();
    }
  });

  setInterval(() => {
    refreshAll();
  }, 1000);

  const tipFooter = document.getElementById("tipFooter");
  const tipLink = document.getElementById("tipLink");
  if (TIP_JAR_URL && tipFooter && tipLink) {
    try {
      new URL(TIP_JAR_URL);
      tipLink.href = TIP_JAR_URL;
      tipFooter.hidden = false;
    } catch {
      tipFooter.remove();
    }
  } else if (tipFooter) {
    tipFooter.remove();
  }
}

init();
