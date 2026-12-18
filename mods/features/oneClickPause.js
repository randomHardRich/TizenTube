// Simple remote while watching.
//
// While a video plays full screen with the controls hidden:
//   OK          play / pause, nothing else appears on screen
//   Left/Right  YouTube's scrub bar (the remote's rewind / fast-forward mode),
//               already moved one 10 second step. More presses move it further;
//               it jumps 1.5 s after the last press, or at once on OK.
//   Up/Down     unchanged: YouTube brings up the controls
// Once the controls are up, every key works as stock YouTube until they close.
//
// Why the scrub bar: every jump makes the TV reload the video (a short freeze,
// or black on a jump back). The scrub bar shows a preview thumbnail while you
// choose, and does a single jump at the end however many presses you make.
//
// YouTube opens its controls by itself whenever playback pauses, so after
// pausing we close them again with a synthetic Back, sent only once the
// controls are confirmed open (a Back with them closed would leave the video).

import { configRead } from '../config.js';

const OK_KEYS = { 13: true, 32: true, 65376: true }; // Enter, Space, Tizen "Done"
const LEFT = 37, RIGHT = 39, BACK = 27, ENTER = 13;
const MEDIA_REWIND = 227, MEDIA_FAST_FORWARD = 228; // open YouTube's scrub bar
const COMMIT_AFTER_MS = 1500;

// The press we took over. Its keypress/keyup must be swallowed too,
// otherwise YouTube still sees half a press and opens the controls.
let swallowing = false;
let sendingSynthetic = false;

// Scrub bar we opened: when to jump, and whether to stay paused afterwards.
let scrub = null; // { timer, keepPaused }

function player() {
  return document.querySelector('.html5-video-player');
}

function watchSurface() {
  return document.querySelector('ytlr-watch-default');
}

// Full screen watch with no controls, menu or panel showing. YouTube marks the
// watch surface focusable exactly then (the clock feature uses the same flag).
function controlsHidden() {
  const watch = watchSurface();
  if (!watch || watch.getAttribute('hybridnavfocusable') !== 'true') return false;
  const tt = document.querySelector('.ytaf-ui-container');
  if (tt && tt.style.display !== 'none') return false;
  return true;
}

function scrubBarFocused() {
  const a = document.activeElement;
  return !!a && a.tagName.toLowerCase() === 'ytlr-progress-bar';
}

function isPaused() {
  const p = player();
  if (p && typeof p.getPlayerState === 'function') {
    const s = p.getPlayerState();
    return s === 2 || s === 0 || s === 5; // paused, ended, cued
  }
  const v = document.querySelector('video');
  return !v || v.paused || v.ended;
}

function sendKey(code) {
  sendingSynthetic = true;
  try {
    for (const type of ['keydown', 'keyup']) {
      const evt = new KeyboardEvent(type, { bubbles: true, cancelable: true });
      Object.defineProperty(evt, 'keyCode', { get: () => code });
      Object.defineProperty(evt, 'which', { get: () => code });
      (document.activeElement || document.body).dispatchEvent(evt);
    }
  } finally {
    sendingSynthetic = false;
  }
}

// Wait (briefly) for a condition, then run fn. Gives up after `limit` ms.
function when(cond, fn, limit = 1500) {
  const started = Date.now();
  const tick = () => {
    if (cond()) return fn();
    if (Date.now() - started < limit) setTimeout(tick, 50);
  };
  setTimeout(tick, 50);
}

// After a pause, close the controls YouTube opens, as soon as they appear.
function closeControlsAfterPause() {
  when(
    () => !isPaused() || !watchSurface() || watchSurface().getAttribute('hybridnavfocusable') === 'false',
    () => {
      const watch = watchSurface();
      if (isPaused() && watch && watch.getAttribute('hybridnavfocusable') === 'false') sendKey(BACK);
    }
  );
}

function togglePlayback() {
  const p = player();
  if (!p || typeof p.playVideo !== 'function' || typeof p.pauseVideo !== 'function') return false;
  if (isPaused()) {
    p.playVideo();
  } else {
    p.pauseVideo();
    closeControlsAfterPause();
  }
  return true;
}

// ---- scrub bar ----

function scheduleCommit() {
  if (!scrub) return;
  clearTimeout(scrub.timer);
  scrub.timer = setTimeout(commitScrub, COMMIT_AFTER_MS);
}

function endScrub() {
  if (scrub) clearTimeout(scrub.timer);
  scrub = null;
}

// The jump happens when OK is pressed on the scrub bar. From playing, YouTube
// carries on playing with the controls closed: nothing to do. From paused, it
// stays paused and opens the full controls once the jump has loaded, so we
// close them (or pause again, should it have started playing).
function afterCommit(keepPaused) {
  if (!keepPaused) return;
  const settled = () => {
    const p = player();
    const buffering = p && typeof p.getPlayerState === 'function' && p.getPlayerState() === 3;
    const watch = watchSurface();
    return !scrubBarFocused() && !buffering &&
      (!isPaused() || (watch && watch.getAttribute('hybridnavfocusable') === 'false'));
  };
  when(settled, () => {
    const p = player();
    const watch = watchSurface();
    if (!isPaused()) { if (p) { p.pauseVideo(); closeControlsAfterPause(); } }
    else if (watch && watch.getAttribute('hybridnavfocusable') === 'false' && !scrubBarFocused()) sendKey(BACK);
  }, 5000);
}

function commitScrub() {
  const s = scrub;
  endScrub();
  if (!s || !scrubBarFocused()) return; // user already confirmed or cancelled
  sendKey(ENTER);
  afterCommit(s.keepPaused);
}

function openScrub(forward) {
  scrub = { timer: null, keepPaused: isPaused() };
  sendKey(forward ? MEDIA_FAST_FORWARD : MEDIA_REWIND);
  // The bar opens at the current position; take the first 10 s step for this press.
  when(scrubBarFocused, () => {
    sendKey(forward ? RIGHT : LEFT);
    scheduleCommit();
  });
  return true;
}

// Keys pressed while our scrub bar is open go to YouTube as normal; we only
// watch them to push back the automatic jump, or to stop tracking it.
function watchScrubKeys(evt) {
  if (!scrub || evt.type !== 'keydown') return;
  const code = evt.keyCode;
  if (code === LEFT || code === RIGHT) { scheduleCommit(); return; }
  if (OK_KEYS[code]) {
    const keepPaused = scrub.keepPaused;
    endScrub();
    afterCommit(keepPaused);
    return;
  }
  endScrub(); // Back or anything else: YouTube handles it, we stop auto-jumping
}

function swallow(evt) {
  evt.preventDefault();
  evt.stopImmediatePropagation();
}

function handler(evt) {
  if (sendingSynthetic) return;
  const code = evt.keyCode;

  // The rest of a press we took over (keypress, keyup) never reaches YouTube,
  // or it would see half a press.
  if (swallowing && evt.type !== 'keydown') {
    swallow(evt);
    if (evt.type === 'keyup') swallowing = false;
    return;
  }
  // Holding OK after we toggled: ignore the repeats.
  if (swallowing && evt.repeat && OK_KEYS[code]) { swallow(evt); return; }

  // Scrub bar open: keys are YouTube's (holding Left/Right keeps moving it).
  if (scrub) { watchScrubKeys(evt); if (scrub) return; }

  if (evt.type !== 'keydown' || evt.repeat) return;
  const isOk = !!OK_KEYS[code];
  const isSkip = code === LEFT || code === RIGHT;
  if (!isOk && !isSkip) return;

  swallowing = false;
  if (!configRead('enableOneClickPause')) return;
  if (!controlsHidden()) return;
  const handled = isOk ? togglePlayback() : openScrub(code === RIGHT);
  if (!handled) return;
  swallowing = true;
  swallow(evt);
}

// Capture on window so this runs before YouTube's and TizenTube's own handlers.
window.addEventListener('keydown', handler, true);
window.addEventListener('keypress', handler, true);
window.addEventListener('keyup', handler, true);
