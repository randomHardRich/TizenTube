// Compact thumbnails: draws the browse screens (Home, Subscriptions, search...)
// smaller so more tiles fit on each row and more rows fit on screen.
//
// YouTube TV lays everything out for a fixed 1920x1080 stage, so making single
// tiles smaller would just leave gaps. Instead the whole app container is given
// a bigger virtual stage (e.g. 2400x1350 at 80%) and scaled back down to fit
// the screen. Full-screen playback is left alone so video stays edge to edge.

import { configRead, configChangeEmitter } from '../config.js';

const STYLE_ID = 'tt-compact-thumbnails';

function scale() {
  const pct = Number(configRead('thumbnailScale'));
  if (!pct || pct >= 100 || pct < 40) return 1;
  return pct / 100;
}

function isWatchPage() {
  return /^#\/watch/.test(window.location.hash) ||
    !!document.querySelector('ytlr-watch-default[hybridnavfocusable="true"]');
}

let applied = null;

function apply() {
  let style = document.getElementById(STYLE_ID);
  const s = (isWatchPage() ? 1 : scale());
  if (s === applied && style) return;
  applied = s;

  if (s === 1) {
    if (style) style.textContent = '';
    return;
  }

  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }

  const size = (100 / s).toFixed(3);
  style.textContent = `
    #container {
      transform: scale(${s}) !important;
      transform-origin: 0 0 !important;
      width: ${size}vw !important;
      height: ${size}vh !important;
    }
  `;
}

window.addEventListener('hashchange', apply);
configChangeEmitter.addEventListener('configChange', (evt) => {
  if (evt.detail && evt.detail.key === 'thumbnailScale') apply();
});

// Playback can start without a hash change (e.g. autoplay from a preview),
// so re-check now and then. This is a cheap selector lookup.
setInterval(apply, 1000);
apply();
