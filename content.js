const STORAGE_ENABLED_KEY = "dialupEnabled";
const STORAGE_VOLUME_KEY = "dialupVolume";
const STORAGE_WAIT_SECONDS_KEY = "dialupWaitSeconds";
const STORAGE_WAIT_SINCE_KEY = "dialupWaitSince";
const AUDIO_CANDIDATES = [
  "dialup.mp3",
  "dialup_sound.mp3",
  "dialup-sound.mp3",
  "dialup.wav",
  "assets/dialup.mp3",
  "assets/dialup.wav"
];

const CHECK_INTERVAL_MS = 300;
/** After DOM says "not generating", wait this long before stopping audio (flicker-safe). */
const STOP_DEBOUNCE_MS = 900;

let dialupEnabled = true;
let dialupVolume = 0.6;

let audioEl;
let monitorTimer;
let pendingGestureHandler;
/** One-shot timer: pause only after generating stays false for STOP_DEBOUNCE_MS. */
let stopDebounceTimer = null;
/** Best-effort mirror of whether we believe audio is actively playing. */
let dialupAudioPlaying = false;
let lastGenerating = false;
let generationStartedAtMs;
let generationWaitFlushDone = false;

function flushPartialGenerationWait() {
  if (generationWaitFlushDone) return;
  if (!lastGenerating || !generationStartedAtMs) return;
  generationWaitFlushDone = true;
  const elapsedSec = Math.round((Date.now() - generationStartedAtMs) / 1000);
  addWaitedSeconds(elapsedSec);
  generationStartedAtMs = undefined;
  lastGenerating = false;
}

function clamp01(value) {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function isExtensionContextValid() {
  try {
    return Boolean(chrome?.runtime?.id && chrome?.storage?.local);
  } catch {
    return false;
  }
}

function safeStorageSet(patch, callback) {
  if (!isExtensionContextValid()) return;
  try {
    chrome.storage.local.set(patch, () => {
      if (callback) callback();
    });
  } catch {
    // Extension was reloaded/unloaded; ignore stale script errors.
  }
}

/** Read exact keys from storage (no default-merge quirks with `undefined`). */
function safeStorageGetKeys(keys, callback) {
  if (!isExtensionContextValid()) return;
  try {
    chrome.storage.local.get(keys, (result) => {
      if (chrome.runtime.lastError) return;
      if (!isExtensionContextValid()) return;
      callback(result || {});
    });
  } catch {
    // Extension was reloaded/unloaded; ignore stale script errors.
  }
}

function parseStoredNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function ensureStatsInitialized() {
  safeStorageGetKeys(
    [STORAGE_WAIT_SECONDS_KEY, STORAGE_WAIT_SINCE_KEY],
    (result) => {
      const patch = {};
      if (!Object.prototype.hasOwnProperty.call(result, STORAGE_WAIT_SECONDS_KEY)) {
        patch[STORAGE_WAIT_SECONDS_KEY] = 0;
      }
      if (!Object.prototype.hasOwnProperty.call(result, STORAGE_WAIT_SINCE_KEY)) {
        patch[STORAGE_WAIT_SINCE_KEY] = Date.now();
      }
      if (Object.keys(patch).length > 0) {
        safeStorageSet(patch);
      }
    }
  );
}

function addWaitedSeconds(deltaSeconds) {
  const add = Math.max(0, Math.floor(Number(deltaSeconds)) || 0);
  if (!add) return;

  safeStorageGetKeys([STORAGE_WAIT_SECONDS_KEY], (result) => {
    const current = Math.max(
      0,
      Math.floor(
        parseStoredNumber(result[STORAGE_WAIT_SECONDS_KEY], 0)
      )
    );
    safeStorageSet({ [STORAGE_WAIT_SECONDS_KEY]: current + add });
  });
}

/**
 * Only refresh volume from storage on each tick.
 * Do NOT re-read `dialupEnabled` here: a stale async `get` can return `true` right
 * after the user unchecks the popup, flipping the flag back on and un-pausing audio.
 * `dialupEnabled` is updated from initial load, `storage.onChanged`, and `runtime.onMessage`.
 */
function refreshVolumeFromStorageThen(fn) {
  safeStorageGetKeys([STORAGE_VOLUME_KEY], (result) => {
    if (Object.prototype.hasOwnProperty.call(result, STORAGE_VOLUME_KEY)) {
      dialupVolume = clamp01(
        parseStoredNumber(result[STORAGE_VOLUME_KEY], dialupVolume)
      );
      if (audioEl) audioEl.volume = clamp01(dialupVolume);
    }
    fn();
  });
}

function loadInitialPrefs(done) {
  safeStorageGetKeys([STORAGE_ENABLED_KEY, STORAGE_VOLUME_KEY], (result) => {
    dialupEnabled = Object.prototype.hasOwnProperty.call(
      result,
      STORAGE_ENABLED_KEY
    )
      ? Boolean(result[STORAGE_ENABLED_KEY])
      : true;
    dialupVolume = Object.prototype.hasOwnProperty.call(
      result,
      STORAGE_VOLUME_KEY
    )
      ? clamp01(parseStoredNumber(result[STORAGE_VOLUME_KEY], 0.6))
      : 0.6;
    if (audioEl) audioEl.volume = clamp01(dialupVolume);
    if (done) done();
  });
}

async function resolveAudioUrl() {
  if (!isExtensionContextValid()) return AUDIO_CANDIDATES[0];
  for (const name of AUDIO_CANDIDATES) {
    let url;
    try {
      url = chrome.runtime.getURL(name);
    } catch {
      continue;
    }
    try {
      const res = await fetch(url, { method: "GET" });
      if (res.ok) return url;
    } catch {
      // ignore and try next
    }
  }

  try {
    return chrome.runtime.getURL(AUDIO_CANDIDATES[0]);
  } catch {
    return AUDIO_CANDIDATES[0];
  }
}

async function ensureAudioElement() {
  if (audioEl) return;
  const url = await resolveAudioUrl();
  audioEl = new Audio(url);
  audioEl.loop = true;
  audioEl.preload = "auto";
  audioEl.volume = clamp01(dialupVolume);
}

function clearStopDebounceTimer() {
  if (stopDebounceTimer) {
    clearTimeout(stopDebounceTimer);
    stopDebounceTimer = null;
  }
}

/** Immediate pause; clears pending debounced stop. */
function pauseDialupAudioImmediate() {
  clearStopDebounceTimer();
  if (!audioEl) {
    dialupAudioPlaying = false;
    return;
  }
  try {
    audioEl.pause();
    audioEl.currentTime = 0;
  } catch {
    // ignore
  }
  dialupAudioPlaying = false;
}

/**
 * Single audio instance + debounced stop:
 * - Play as soon as DOM says generating (and extension enabled).
 * - Stop only after generating has been false for STOP_DEBOUNCE_MS (avoids flicker).
 * - Disable / tab hidden: stop immediately.
 */
function updateDialupAudio(domSaysGenerating) {
  if (!dialupEnabled || document.hidden) {
    pauseDialupAudioImmediate();
    return;
  }

  if (domSaysGenerating) {
    clearStopDebounceTimer();
    void startDialupPlayback();
    return;
  }

  if (!dialupAudioPlaying || stopDebounceTimer) return;

  stopDebounceTimer = window.setTimeout(() => {
    stopDebounceTimer = null;
    pauseDialupAudioImmediate();
  }, STOP_DEBOUNCE_MS);
}

async function startDialupPlayback() {
  if (!dialupEnabled || document.hidden) return;
  await ensureAudioElement();
  audioEl.volume = clamp01(dialupVolume);
  try {
    if (!audioEl.paused) {
      dialupAudioPlaying = true;
      return;
    }
    await audioEl.play();
    dialupAudioPlaying = true;
  } catch {
    dialupAudioPlaying = false;
    installOneTimeGestureResume();
  }
}

function installOneTimeGestureResume() {
  if (pendingGestureHandler) return;
  const handler = async () => {
    document.removeEventListener("pointerdown", handler, true);
    document.removeEventListener("keydown", handler, true);
    pendingGestureHandler = undefined;
    updateDialupAudio(isGeneratingNow());
  };
  pendingGestureHandler = handler;
  document.addEventListener("pointerdown", handler, true);
  document.addEventListener("keydown", handler, true);
}

function buttonLooksLikeStop(button) {
  const text = ((button.textContent || "") + " " + (button.ariaLabel || ""))
    .toLowerCase()
    .trim();
  return (
    text.includes("stop generating") ||
    text.includes("stop response") ||
    text.includes("stop output")
  );
}

function buttonLooksLikeBareStop(button) {
  const text = ((button.textContent || "") + " " + (button.ariaLabel || ""))
    .toLowerCase()
    .trim();
  return text === "stop";
}

function isElementVisible(el) {
  if (!el) return false;
  if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
  const style = window.getComputedStyle(el);
  if (!style) return false;
  if (style.display === "none" || style.visibility === "hidden") return false;
  if (Number(style.opacity) === 0) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/** Stale composer nodes can sit off-screen but still have size; ignore those. */
function isInViewport(el) {
  if (!el || !isElementVisible(el)) return false;
  const r = el.getBoundingClientRect();
  const pad = 4;
  return (
    r.bottom >= -pad &&
    r.top <= window.innerHeight + pad &&
    r.right >= -pad &&
    r.left <= window.innerWidth + pad
  );
}

function isInteractableButton(btn) {
  if (!btn) return false;
  if (!isElementVisible(btn)) return false;
  if (btn.disabled) return false;
  const ariaDisabled = btn.getAttribute && btn.getAttribute("aria-disabled");
  if (ariaDisabled === "true") return false;
  return true;
}

function isInteractableInViewport(btn) {
  return isInteractableButton(btn) && isInViewport(btn);
}

function hostIs(hostname) {
  return window.location.hostname === hostname;
}

function isChatGPTHost() {
  const h = window.location.hostname;
  return h === "chatgpt.com" || h === "chat.openai.com";
}

function getChatGPTComposerRoot() {
  const unified = document.querySelector('form[data-type="unified-composer"]');
  if (unified) return unified;

  const byTestId = document.querySelector('[data-testid="composer"]');
  if (byTestId) return byTestId.closest("form") || byTestId;

  const ta =
    document.querySelector('textarea[name="prompt-textarea"]') ||
    document.querySelector("textarea[data-id]") ||
    document.querySelector("textarea#prompt-textarea") ||
    document.querySelector("textarea[placeholder]");
  if (ta) {
    return (
      ta.closest('[data-testid="composer"]') ||
      ta.closest("form") ||
      ta.closest('div[class*="composer"]')
    );
  }

  const ce = document.querySelector(
    'div[contenteditable="true"][role="textbox"]'
  );
  if (ce) {
    return (
      ce.closest('[data-testid="composer"]') ||
      ce.closest("form")
    );
  }

  return null;
}

/**
 * Idle UI (chatgpt.html): scroll container is `[data-scroll-root]` without
 * `data-stream-active`. While the model streams, that attribute is set (see
 * `group-data-stream-active/scroll-root` classes in the same file).
 */
function chatGptScrollRootStreaming() {
  const root = document.querySelector("[data-scroll-root]");
  if (!root || !root.hasAttribute("data-stream-active")) return false;
  const v = root.getAttribute("data-stream-active");
  if (v === "false" || v === "0") return false;
  return true;
}

/** `.result-streaming` can stay in DOM off-screen; require visibility + viewport. */
function chatGptMainStreaming() {
  const nodes = document.querySelectorAll("main .result-streaming");
  return Array.from(nodes).some(
    (n) => isElementVisible(n) && isInViewport(n)
  );
}

/** Any visible, enabled stop control inside the unified composer form. */
function chatGptComposerStopActive(form) {
  if (!form) return false;

  const candidates = form.querySelectorAll("button, [role='button']");
  for (const el of candidates) {
    if (!isInteractableInViewport(el)) continue;
    const label = (
      (el.getAttribute("aria-label") || "") +
      " " +
      (el.textContent || "")
    )
      .toLowerCase()
      .trim();
    if (
      label.includes("stop generating") ||
      label.includes("stop response") ||
      label.includes("stop output") ||
      label.includes("stop streaming") ||
      (label.includes("stop") && label.includes("generat"))
    ) {
      return true;
    }
  }

  return Array.from(form.querySelectorAll('[data-testid="stop-button"]')).some(
    isInteractableInViewport
  );
}

/**
 * ChatGPT often turns the round send FAB into a Stop control while streaming.
 */
function chatGptComposerSubmitIsStop(form) {
  const btn =
    form.querySelector('[data-testid="send-button"]') ||
    form.querySelector("#composer-submit-button") ||
    form.querySelector("button.composer-submit-btn");
  if (!btn || !isInteractableInViewport(btn)) return false;
  const label = (
    (btn.getAttribute("aria-label") || "") +
    " " +
    (btn.textContent || "")
  )
    .toLowerCase()
    .trim();
  if (!label.includes("stop")) return false;
  return (
    label.includes("generat") ||
    label.includes("stream") ||
    label.includes("response") ||
    label.includes("output") ||
    label === "stop" ||
    label.startsWith("stop ")
  );
}

function hasGenericStreamingIndicators() {
  const selectors = [
    "[aria-busy='true']",
    "[data-is-streaming='true']",
    "[data-testid='streaming']",
    "[data-testid*='stream']",
    ".result-streaming",
    ".typing",
    ".cursor",
    ".loading",
    ".is-generating",
    ".is-streaming",
    "[role='progressbar']"
  ];

  if (document.querySelector(selectors.join(","))) return true;

  const stopButtons = Array.from(document.querySelectorAll("button"));
  if (stopButtons.some(buttonLooksLikeStop)) return true;

  return false;
}

function isChatGPTGenerating() {
  const form = getChatGPTComposerRoot();
  const scrollRoot = chatGptScrollRootStreaming();
  const stream = chatGptMainStreaming();
  const stop = chatGptComposerStopActive(form);
  const sendAsStop = chatGptComposerSubmitIsStop(form);
  const generating = Boolean(scrollRoot || stream || stop || sendAsStop);

  return generating;
}

function isClaudeGenerating() {
  const stopBtn =
    document.querySelector("button[aria-label*='Stop']") ||
    Array.from(document.querySelectorAll("button")).find(buttonLooksLikeStop);
  if (isInteractableButton(stopBtn)) return true;

  const bareStop = Array.from(document.querySelectorAll("button")).find(
    buttonLooksLikeBareStop
  );
  if (isInteractableButton(bareStop)) return true;

  const busy = document.querySelector("[aria-busy='true']");
  if (isElementVisible(busy)) return true;

  return hasGenericStreamingIndicators();
}

function isGeminiGenerating() {
  const stopBtn = Array.from(document.querySelectorAll("button")).find(
    buttonLooksLikeStop
  );
  if (isInteractableButton(stopBtn)) return true;

  return false;
}

function isGeneratingNow() {
  if (isChatGPTHost()) return isChatGPTGenerating();
  if (hostIs("claude.ai")) return isClaudeGenerating();
  if (hostIs("gemini.google.com")) return isGeminiGenerating();
  return hasGenericStreamingIndicators();
}

function tick() {
  refreshVolumeFromStorageThen(() => {
    const rawGenerating = isGeneratingNow();

    if (rawGenerating && !lastGenerating) {
      generationWaitFlushDone = false;
      generationStartedAtMs = Date.now();
    } else if (!rawGenerating && lastGenerating && generationStartedAtMs) {
      const elapsedSec = Math.round((Date.now() - generationStartedAtMs) / 1000);
      addWaitedSeconds(elapsedSec);
      generationStartedAtMs = undefined;
    }

    lastGenerating = rawGenerating;
    updateDialupAudio(rawGenerating);
  });
}

function startMonitoring() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
  }

  monitorTimer = window.setInterval(tick, CHECK_INTERVAL_MS);
}

function initRuntimeMessageListener() {
  if (!isExtensionContextValid()) return;
  try {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "dialup-set-enabled") {
        dialupEnabled = Boolean(msg.enabled);
        if (!dialupEnabled) {
          pauseDialupAudioImmediate();
          sendResponse({ ok: true });
          return true;
        }
        updateDialupAudio(isGeneratingNow());
        sendResponse({ ok: true });
        return true;
      }
      if (msg.type === "dialup-set-volume") {
        dialupVolume = clamp01(Number(msg.volume));
        if (audioEl) audioEl.volume = clamp01(dialupVolume);
        updateDialupAudio(isGeneratingNow());
        sendResponse({ ok: true });
        return true;
      }
      return undefined;
    });
  } catch {
    // Extension context invalidated.
  }
}

function initStorageListener() {
  if (!isExtensionContextValid()) return;
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (!isExtensionContextValid()) return;
      if (areaName !== "local") return;

      if (changes[STORAGE_ENABLED_KEY]) {
        dialupEnabled = Boolean(changes[STORAGE_ENABLED_KEY].newValue);
        if (!dialupEnabled) {
          pauseDialupAudioImmediate();
        }
      }

      if (changes[STORAGE_VOLUME_KEY]) {
        dialupVolume = clamp01(Number(changes[STORAGE_VOLUME_KEY].newValue));
        if (audioEl) audioEl.volume = clamp01(dialupVolume);
      }

      if (dialupEnabled) {
        updateDialupAudio(isGeneratingNow());
      }
    });
  } catch {
    // Extension context invalidated; stale script can safely no-op.
  }
}

setTimeout(() => {
  ensureStatsInitialized();
}, 300);

initRuntimeMessageListener();
initStorageListener();
loadInitialPrefs(() => {
  startMonitoring();
  tick();
});

window.addEventListener("pagehide", flushPartialGenerationWait);
window.addEventListener("beforeunload", flushPartialGenerationWait);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    pauseDialupAudioImmediate();
    return;
  }
  updateDialupAudio(isGeneratingNow());
});
