// main.js — the entry point: canvas setup, the fixed-timestep loop, and
// the wiring between the race, the renderer, the HUD, input and audio.
// It owns no game rules itself; it just keeps every other module fed.

import { createRenderer, drawFrame, addSkid, burst, puff } from './render.js';
import {
  createRace,
  startCountdown,
  updateRace,
  pauseRace,
  resumeRace,
  quitToTitle,
  PHASE,
  TOTAL_LAPS,
} from './race.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { createHud } from './hud.js';
import { stepAI, aiInput } from './car.js';

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas);
const audio = createAudio();
const input = createInput();

const params = new URLSearchParams(location.search);
// ?demo=1 lets the car drive itself — handy for watching the race and
// for taking screenshots without holding the keys down.
const DEMO = params.get('demo') === '1';

let race = createRace('comet');
let hud = null;
let muted = false;
let lastBeepLight = -1;

const callbacks = {
  onStart(carId) {
    audio.ensure();
    race = createRace(carId);
    hud = createHud(race, callbacks);
    hud.setMuted(muted);
    hud.showRace();
    startCountdown(race);
    lastBeepLight = -1;
  },
  onRestart() {
    audio.ensure();
    const carId = hud ? hud.selectedCar() : race.playerDef.id;
    race = createRace(carId);
    hud = createHud(race, callbacks);
    hud.setMuted(muted);
    hud.showRace();
    startCountdown(race);
    lastBeepLight = -1;
  },
  onResume() {
    resumeRace(race);
    hud.hidePause();
  },
  onQuit() {
    quitToTitle(race);
    hud.showTitle();
  },
  onMute() {
    muted = !muted;
    audio.setMuted(muted);
    hud.setMuted(muted);
  },
};

hud = createHud(race, callbacks);
hud.showTitle();

input.onPause = () => {
  if (race.phase === PHASE.RACING || race.phase === PHASE.COUNTDOWN) {
    pauseRace(race);
    hud.showPause();
  } else if (race.phase === PHASE.PAUSED) {
    callbacks.onResume();
  }
};
input.onRestart = () => {
  if (race.phase === PHASE.RACING || race.phase === PHASE.FINISHED || race.phase === PHASE.PAUSED) {
    callbacks.onRestart();
  }
};
input.onMute = () => callbacks.onMute();
input.onAnyKey = () => {
  audio.ensure();
  if (race.phase === PHASE.TITLE && (input.keys.has('Enter') || input.keys.has('Space'))) {
    callbacks.onStart(hud.selectedCar());
  }
};

/* ------------------------------------------------------------------ */
/* canvas sizing                                                       */
/* ------------------------------------------------------------------ */

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

/* ------------------------------------------------------------------ */
/* fixed-timestep loop                                                 */
/* ------------------------------------------------------------------ */

const STEP = 1 / 60;
let last = performance.now();
let accumulator = 0;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.25) dt = 0.25; // tab was in the background: don't spiral
  accumulator += dt;

  while (accumulator >= STEP) {
    accumulator -= STEP;
    tick(STEP);
  }
  drawFrame(renderer, race, dt);
  hud.update();
}

function tick(dt) {
  const phase = race.phase;

  if (phase === PHASE.COUNTDOWN) {
    updateRace(race, { throttle: 0, brake: 0, steer: 0 }, dt);
    // One beep per light, a higher one for GO.
    const light = race.countdownLight;
    if (light !== lastBeepLight && light > 0) {
      audio.countdownBeep(light);
      lastBeepLight = light;
    }
    return;
  }

  if (phase !== PHASE.RACING) {
    audio.setEngine(0, false, false, false);
    if (phase === PHASE.FINISHED && !race.resultsShown) {
      race.resultsShown = true;
      audio.fanfare();
      hud.showResults();
    }
    return;
  }

  // Driving input: the player's keys, or the same AI that drives the
  // rivals in demo mode.
  const drive = DEMO
    ? aiInput(race.player, race.track, 0)
    : input.readDrive();
  updateRace(race, drive, dt);

  const player = race.player;
  const events = race.lastPlayerEvents || {};
  const speed01 = Math.min(Math.abs(player.speed) / player.def.topSpeed, 1);

  // Feel: skid marks and dust while drifting, sparks off the wall.
  if (events.drifted) {
    const bx = player.x - Math.cos(player.angle) * 14;
    const by = player.y - Math.sin(player.angle) * 14;
    addSkid(renderer, bx, by, player.angle);
    if (Math.random() < 0.5) puff(renderer, bx, by, 'rgba(200,200,200,0.5)');
  }
  if (events.scraped) {
    burst(renderer, player.x, player.y, '#ffb347', 10, 260);
    renderer.shake = 6;
  }
  if (events.offTrack && Math.abs(player.speed) > 60 && Math.random() < 0.4) {
    puff(renderer, player.x, player.y, 'rgba(120,160,90,0.6)');
  }
  audio.setEngine(speed01, player.drifting, player.scraping, true);
}

requestAnimationFrame(frame);

/* ------------------------------------------------------------------ */
/* debug handle for automated testing (screenshots, play-tests).      */
/* Exposes the live race so a test can watch laps and positions; the   */
/* game itself never reads it.                                         */
/* ------------------------------------------------------------------ */
window.__game = {
  get race() {
    return race;
  },
  get phase() {
    return race.phase;
  },
  /** Start a race from a test, as the START RACE button would. */
  start(carId) {
    callbacks.onStart(carId || 'comet');
  },
  /** Restart the current race from a test, as the R key would. */
  restart() {
    callbacks.onRestart();
  },
};
