// One-click pause: pressing OK while a video plays with the controls hidden
// pauses/resumes right away, instead of the stock behaviour where the first
// press only brings up the controls and a second press is needed to pause.

import { configRead } from '../config.js';

const OK_KEYS = { 13: true, 32: true, 65376: true }; // Enter, Space, Tizen "Done"

// The press we took over. Its keypress/keyup must be swallowed too,
// otherwise YouTube still sees half a press and opens the controls.
let swallowing = false;

function isWatchingWithControlsHidden() {
  // YouTube TV marks the watch surface as focusable while the video plays
  // full screen with no overlay (the clock feature relies on the same flag).
  const watch = document.querySelector('ytlr-watch-default');
  if (!watch || watch.getAttribute('hybridnavfocusable') !== 'true') return false;

  // Popups and menus take focus away from the watch surface, which clears the
  // flag above. The old TizenTube colour panel doesn't, so check it directly.
  const tt = document.querySelector('.ytaf-ui-container');
  if (tt && tt.style.display !== 'none') return false;

  return true;
}

function togglePlayback() {
  const player = document.querySelector('.html5-video-player');
  const video = document.querySelector('video');
  if (!video) return false;

  const paused = video.paused || video.ended;
  if (player && typeof player.playVideo === 'function' && typeof player.pauseVideo === 'function') {
    paused ? player.playVideo() : player.pauseVideo();
  } else {
    paused ? video.play() : video.pause();
  }
  return true;
}

function handler(evt) {
  if (!OK_KEYS[evt.keyCode]) return;

  if (evt.type === 'keydown') {
    if (evt.repeat) {
      // Holding OK: keep swallowing if we own this press, else let long-press work.
      if (swallowing) { evt.preventDefault(); evt.stopImmediatePropagation(); }
      return;
    }
    swallowing = false;
    if (!configRead('enableOneClickPause')) return;
    if (!isWatchingWithControlsHidden()) return;
    if (!togglePlayback()) return;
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
