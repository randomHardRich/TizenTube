// Simple remote while watching.
//
// While a video plays full screen with the controls hidden:
//   OK          play / pause, nothing else appears on screen
//   Left/Right  skip back / forward 10 seconds, nothing appears on screen
//   Up/Down     unchanged: YouTube brings up the controls
// Once the controls are up, every key works as stock YouTube until they close.
//
// YouTube opens its controls by itself whenever playback pauses, so after
// pausing we close them again with a synthetic Back, sent only once the
// controls are confirmed open (a Back with them closed would leave the video).

import { configRead } from '../config.js';

const OK_KEYS = { 13: true, 32: true, 65376: true }; // Enter, Space, Tizen "Done"
const LEFT = 37, RIGHT = 39, BACK = 27;
const SKIP_SECONDS = 10;

// The press we took over. Its keypress/keyup must be swallowed too,
// otherwise YouTube still sees half a press and opens the controls.
let swallowing = false;
let sendingBack = false;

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

function isPaused() {
  const p = player();
  if (p && typeof p.getPlayerState === 'function') {
    const s = p.getPlayerState();
    return s === 2 || s === 0 || s === 5; // paused, ended, cued
  }
  const v = document.querySelector('video');
  return !v || v.paused || v.ended;
}

function sendBack() {
  sendingBack = true;
  try {
    for (const type of ['keydown', 'keyup']) {
      const evt = new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
      Object.defineProperty(evt, 'keyCode', { get: () => BACK });
      Object.defineProperty(evt, 'which', { get: () => BACK });
      (document.activeElement || document.body).dispatchEvent(evt);
    }
  } finally {
    sendingBack = false;
  }
}

// After a pause, close the controls YouTube opens, as soon as they appear.
function closeControlsAfterPause() {
  const started = Date.now();
  const tick = () => {
    if (!isPaused()) return;                          // user resumed meanwhile
    const watch = watchSurface();
    if (!watch) return;                               // left the video
    if (watch.getAttribute('hybridnavfocusable') === 'false') { sendBack(); return; }
    if (Date.now() - started < 1500) setTimeout(tick, 50);
  };
  setTimeout(tick, 50);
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

function skip(seconds) {
  const p = player();
  if (!p || typeof p.seekTo !== 'function' || typeof p.getCurrentTime !== 'function') return false;
  const duration = typeof p.getDuration === 'function' ? p.getDuration() : Infinity;
  const target = Math.max(0, Math.min(p.getCurrentTime() + seconds, (duration || Infinity) - 1));
  p.seekTo(target, true);
  return true;
}

function handler(evt) {
  if (sendingBack) return;
  const code = evt.keyCode;
  const isOk = !!OK_KEYS[code];
  const isSkip = code === LEFT || code === RIGHT;
  if (!isOk && !isSkip) return;

  if (evt.type === 'keydown') {
    if (evt.repeat && swallowing) {
      // Holding Left/Right keeps skipping; holding OK does nothing more.
      if (isSkip) skip(code === RIGHT ? SKIP_SECONDS : -SKIP_SECONDS);
      evt.preventDefault(); evt.stopImmediatePropagation();
      return;
    }
    swallowing = false;
    if (!configRead('enableOneClickPause')) return;
    if (!controlsHidden()) return;
    const handled = isOk ? togglePlayback() : skip(code === RIGHT ? SKIP_SECONDS : -SKIP_SECONDS);
    if (!handled) return;
    swallowing = true;
  }

  if (!swallowing) return;
  evt.preventDefault();
  evt.stopImmediatePropagation();
  if (evt.type === 'keyup') swallowing = false;
}

// Capture on window so this runs before YouTube's and TizenTube's own handlers.
window.addEventListener('keydown', handler, true);
window.addEventListener('keypress', handler, true);
window.addEventListener('keyup', handler, true);
