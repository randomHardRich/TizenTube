// Simple remote while watching.
//
// While a video plays full screen with the controls hidden:
//   OK          play / pause, nothing else appears on screen
//   Left/Right  YouTube's scrub bar (the remote's rewind / fast-forward mode),
//               already moved one 10 second step. More presses move it further;
//               it jumps 1.5 s after the last press (keeping play / pause as it
//               was), or at once on OK (and then plays).
//   Up/Down     unchanged: YouTube brings up the controls
// Once the controls are up, every key works as stock YouTube until they close.
//
// Why the scrub bar: every jump makes the TV reload the video (a short freeze,
// or black on a jump back). The scrub bar shows a preview thumbnail while you
// choose, and does a single jump at the end however many presses you make.
//
// YouTube opens its controls by itself when playback pauses and after some
// jumps. After each action we "settle": drive playback to the wanted state and
// close whatever YouTube opened, until the screen has stayed clean for a moment.
// While settling, OK still means play / pause, so a press during a jump's reload
// is never handed to YouTube's controls.

import { configRead } from '../config.js';

const OK_KEYS = { 13: true, 32: true, 65376: true }; // Enter, Space, Tizen "Done"
const LEFT = 37, RIGHT = 39, BACK = 27, ENTER = 13;
const MEDIA_REWIND = 227, MEDIA_FAST_FORWARD = 228; // open YouTube's scrub bar
const COMMIT_AFTER_MS = 1500;
const SETTLE_CLEAN_MS = 1500; // screen must stay clean this long to finish settling
const SETTLE_LIMIT_MS = 8000; // give up after this (slow reloads on big videos)

// The press we took over. Its keypress/keyup must be swallowed too,
// otherwise YouTube still sees half a press and opens the controls.
let swallowing = false;
let sendingSynthetic = false;

let scrub = null;  // scrub bar we opened: { timer, target }
let settle = null; // { target: 'play' | 'pause', committing, timer, started, cleanSince, lastBack }

function player() {
  return document.querySelector('.html5-video-player');
}

function watchSurface() {
  return document.querySelector('ytlr-watch-default');
}

function playerState() {
  const p = player();
  return p && typeof p.getPlayerState === 'function' ? p.getPlayerState() : null;
}

// YouTube marks the watch surface focusable exactly when the video is full
// screen with no controls, menu or panel showing.
function surfaceClean() {
  const watch = watchSurface();
  return !!watch && watch.getAttribute('hybridnavfocusable') === 'true';
}

function tizenTubeMenuOpen() {
  const tt = document.querySelector('.ytaf-ui-container');
  return !!tt && tt.style.display !== 'none';
}

function controlsHidden() {
  return surfaceClean() && !tizenTubeMenuOpen();
}

function scrubBarFocused() {
  const a = document.activeElement;
  return !!a && a.tagName.toLowerCase() === 'ytlr-progress-bar';
}

function isPaused() {
  const s = playerState();
  if (s !== null) return s === 2 || s === 0 || s === 5; // paused, ended, cued
  const v = document.querySelector('video');
  return !v || v.paused || v.ended;
}

// What the video is doing or about to do: buffering counts as playing.
function currentTarget() {
  return isPaused() ? 'pause' : 'play';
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

// ---- settling ----

function stopSettle() {
  if (settle) clearTimeout(settle.timer);
  settle = null;
}

// `committing`: a jump was just confirmed, so the scrub bar is still closing
// and must be left alone. Otherwise a focused progress bar means YouTube's full
// controls are up (e.g. after Back cancelled the scrub bar) and get closed.
function settleTo(target, committing = false) {
  stopSettle();
  settle = { target, committing, timer: null, started: Date.now(), cleanSince: 0, lastBack: 0 };
  applyTarget();
  settleTick();
}

function applyTarget() {
  const p = player();
  if (!settle || !p) return;
  const s = playerState();
  if (settle.target === 'play' && (s === 2 || s === 5)) p.playVideo();
  if (settle.target === 'pause' && (s === 1 || s === 3)) p.pauseVideo();
}

function settleTick() {
  if (!settle) return;
  const now = Date.now();
  if (!watchSurface() || tizenTubeMenuOpen() || now - settle.started > SETTLE_LIMIT_MS) {
    stopSettle();
    return;
  }
  if (settle.committing && (!scrubBarFocused() || now - settle.started > 1500)) settle.committing = false;
  if (!settle.committing) {
    applyTarget();
    const s = playerState();
    const loading = s === 3 || s === -1;
    if (!surfaceClean()) {
      settle.cleanSince = 0;
      // Close what YouTube opened. A Back is only ever sent while something is
      // open, so it can't take you out of the video.
      if (now - settle.lastBack > 500) {
        settle.lastBack = now;
        sendKey(BACK);
      }
    } else if (loading || currentTarget() !== settle.target) {
      settle.cleanSince = 0;
    } else if (!settle.cleanSince) {
      settle.cleanSince = now;
    } else if (now - settle.cleanSince >= SETTLE_CLEAN_MS) {
      stopSettle();
      return;
    }
  }
  settle.timer = setTimeout(settleTick, 100);
}

// ---- play / pause ----

function togglePlayback() {
  const p = player();
  if (!p || typeof p.playVideo !== 'function' || typeof p.pauseVideo !== 'function') return false;
  // While settling, flip what we are heading for rather than the momentary
  // state (a jump that is loading reads as neither playing nor paused).
  const from = settle ? settle.target : currentTarget();
  settleTo(from === 'play' ? 'pause' : 'play');
  return true;
}

// ---- scrub bar ----

function scheduleCommit() {
  if (!scrub) return;
  clearTimeout(scrub.timer);
  scrub.timer = setTimeout(() => commitScrub(scrub && scrub.target), COMMIT_AFTER_MS);
}

function endScrub() {
  if (scrub) clearTimeout(scrub.timer);
  scrub = null;
}

// Jump to the previewed spot, then end up in `target` with the screen clean.
function commitScrub(target) {
  endScrub();
  const onBar = scrubBarFocused();
  if (onBar) sendKey(ENTER);
  settleTo(target || 'play', onBar);
}

function openScrub(forward) {
  const target = settle ? settle.target : currentTarget();
  stopSettle();
  scrub = { timer: null, target };
  sendKey(forward ? MEDIA_FAST_FORWARD : MEDIA_REWIND);
  // The bar opens at the current position; take the first 10 s step for this press.
  const started = Date.now();
  const step = () => {
    if (!scrub) return;
    if (scrubBarFocused()) {
      sendKey(forward ? RIGHT : LEFT);
      scheduleCommit();
    } else if (Date.now() - started < 1500) {
      setTimeout(step, 50);
    } else {
      endScrub();
    }
  };
  setTimeout(step, 50);
  return true;
}

// ---- keys ----

function swallow(evt) {
  evt.preventDefault();
  evt.stopImmediatePropagation();
}

function takeOver(evt) {
  swallowing = true;
  swallow(evt);
}

function handler(evt) {
  if (sendingSynthetic) return;
  const code = evt.keyCode;
  const isOk = !!OK_KEYS[code];
  const isSkip = code === LEFT || code === RIGHT;

  // The rest of a press we took over (keypress, keyup) never reaches YouTube,
  // or it would see half a press.
  if (swallowing && evt.type !== 'keydown') {
    swallow(evt);
    if (evt.type === 'keyup') swallowing = false;
    return;
  }
  if (evt.type !== 'keydown') return;
  // Holding OK after we toggled: ignore the repeats.
  if (swallowing && evt.repeat && isOk) { swallow(evt); return; }
  swallowing = false;

  if (!configRead('enableOneClickPause')) return;

  // Our scrub bar is open.
  if (scrub) {
    if (isSkip) { scheduleCommit(); return; }           // YouTube moves the bar
    if (isOk) { takeOver(evt); commitScrub('play'); return; } // jump and play now
    const target = scrub.target;
    endScrub();
    if (code === BACK) { settleTo(target); }            // YouTube cancels; we tidy up
    return;                                             // any other key: YouTube's
  }

  // Settling after a play / pause / jump: OK and Left/Right stay ours even if
  // YouTube's controls are briefly up; any other key hands control back.
  if (settle) {
    if (isOk) { if (evt.repeat) { swallow(evt); return; } togglePlayback(); takeOver(evt); return; }
    if (isSkip && !evt.repeat) { openScrub(code === RIGHT); takeOver(evt); return; }
    if (!isSkip) stopSettle();
    if (code === BACK && !surfaceClean()) return;       // YouTube closes its controls
  }

  if (evt.repeat || (!isOk && !isSkip)) return;
  if (!controlsHidden()) return;
  const handled = isOk ? togglePlayback() : openScrub(code === RIGHT);
  if (handled) takeOver(evt);
}

// Capture on window so this runs before YouTube's and TizenTube's own handlers.
window.addEventListener('keydown', handler, true);
window.addEventListener('keypress', handler, true);
window.addEventListener('keyup', handler, true);
