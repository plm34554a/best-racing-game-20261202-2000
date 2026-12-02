// hud.js — the interface that lives in the DOM, off the road: the top
// bar (lap, position, speed, best lap), the minimap, the countdown
// lights, the title screen with its car picker, and the results table.
// It never draws the world; render.js does that.

import { CAR_DEFS } from './car.js';
import { TOTAL_LAPS, formatTime, playerPosition } from './race.js';
import { drawMinimap } from './render.js';

const BEST_LAP_KEY = 'ember-circuit-best-lap';

export function createHud(race, callbacks) {
  const $ = (id) => document.getElementById(id);
  const els = {
    hud: $('hud'),
    lap: $('hud-lap'),
    pos: $('hud-pos'),
    speed: $('hud-speed'),
    time: $('hud-time'),
    best: $('hud-best'),
    offTrack: $('hud-offtrack'),
    minimap: $('minimap'),
    lights: $('lights'),
    lightDots: [...document.querySelectorAll('#lights .light')],
    message: $('message'),
    title: $('screen-title'),
    results: $('screen-results'),
    pause: $('screen-pause'),
    carPicker: $('car-picker'),
    resultsBody: $('results-body'),
    resultsTitle: $('results-title'),
    resultsBest: $('results-best'),
    muteBtn: $('btn-mute'),
    titleBest: $('title-best'),
  };

  let selectedCar = race.playerDef.id;
  let lastLight = -1;

  // --- car picker on the title screen (rebuilt if the HUD is recreated,
  // so clear any cards a previous build left behind) ---
  els.carPicker.innerHTML = '';
  for (const def of CAR_DEFS) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'car-card';
    card.dataset.car = def.id;
    card.innerHTML =
      `<span class="car-swatch" style="background:${def.color}"></span>` +
      `<span class="car-name">${def.name}</span>` +
      `<span class="car-blurb">${def.blurb}</span>` +
      `<span class="car-stats">Top ${Math.round(def.topSpeed * 0.55)} km/h · ` +
      `Accel ${def.accel >= 320 ? '★★★' : def.accel >= 290 ? '★★' : '★'} · ` +
      `Grip ${def.grip >= 1.2 ? '★★★' : def.grip >= 1 ? '★★' : '★'}</span>`;
    card.addEventListener('click', () => {
      selectedCar = def.id;
      for (const el of els.carPicker.querySelectorAll('.car-card')) {
        el.classList.toggle('selected', el.dataset.car === selectedCar);
      }
    });
    els.carPicker.appendChild(card);
  }
  els.carPicker
    .querySelector(`[data-car="${selectedCar}"]`)
    .classList.add('selected');

  // --- buttons ---
  $('btn-start').addEventListener('click', () => callbacks.onStart(selectedCar));
  $('btn-resume').addEventListener('click', () => callbacks.onResume());
  $('btn-restart-pause').addEventListener('click', () => callbacks.onRestart());
  $('btn-quit-pause').addEventListener('click', () => callbacks.onQuit());
  $('btn-again').addEventListener('click', () => callbacks.onRestart());
  $('btn-change-car').addEventListener('click', () => callbacks.onQuit());
  els.muteBtn.addEventListener('click', () => callbacks.onMute());

  const storedBest = Number(localStorage.getItem(BEST_LAP_KEY) || 'NaN');
  if (Number.isFinite(storedBest)) {
    els.titleBest.textContent = `Best lap: ${formatTime(storedBest)}`;
  }

  function showOnly(name) {
    for (const [key, el] of [
      ['title', els.title],
      ['results', els.results],
      ['pause', els.pause],
    ]) {
      el.classList.toggle('hidden', key !== name);
    }
    // name === null means "racing": every overlay hidden, HUD on.
    els.hud.classList.toggle('hidden', name === 'title');
    els.minimap.classList.toggle('hidden', name === 'title');
  }

  const hud = {
    selectedCar: () => selectedCar,

    showTitle() {
      showOnly('title');
      hud.setLights(0);
      hud.setMessage('');
    },

    /** Racing view: no screen overlay, HUD and minimap visible. */
    showRace() {
      showOnly(null);
      hud.setLights(0);
      hud.setMessage('');
    },

    showPause() {
      els.pause.classList.remove('hidden');
    },

    hidePause() {
      els.pause.classList.add('hidden');
    },

    showResults() {
      showOnly('results');
      const order = race.results || [];
      const playerRow = order.find((r) => r.isPlayer);
      els.resultsTitle.textContent =
        playerRow && playerRow.place === 1
          ? 'You win the Ember Grand Prix!'
          : playerRow
            ? `You finished P${playerRow.place} of ${order.length}`
            : 'Race over';
      els.resultsBody.innerHTML = order
        .map(
          (r) => `<tr class="${r.isPlayer ? 'me' : ''}">` +
            `<td>P${r.place}</td>` +
            `<td><span class="dot" style="background:${r.color}"></span>${r.name}${r.isPlayer ? ' (you)' : ''}</td>` +
            `<td>${formatTime(r.totalTime)}</td>` +
            `<td>${formatTime(r.bestLap)}</td></tr>`,
        )
        .join('');
      const best = playerRow?.bestLap ?? race.bestLap;
      els.resultsBest.textContent = best
        ? `Your best lap: ${formatTime(best)}`
        : '';
      if (race.bestLap && (!Number.isFinite(storedBest) || race.bestLap < storedBest)) {
        localStorage.setItem(BEST_LAP_KEY, String(race.bestLap));
      }
      hud.setLights(0);
      hud.setMessage('');
    },

    /** Three red lights, then all green for GO. */
    setLights(n) {
      if (n === lastLight) return;
      lastLight = n;
      els.lightDots.forEach((dot, i) => {
        dot.classList.toggle('on', i < Math.min(n, 3));
        dot.classList.toggle('go', n >= 4);
      });
      els.lights.classList.toggle('hidden', n === 0);
    },

    setMessage(text) {
      els.message.textContent = text;
      els.message.classList.toggle('hidden', !text);
    },

    setMuted(muted) {
      els.muteBtn.textContent = muted ? 'Sound off' : 'Sound on';
    },

    /** Fresh HUD numbers every frame while racing. */
    update() {
      const player = race.player;
      els.lap.textContent = `LAP ${Math.min(player.lap, TOTAL_LAPS)}/${TOTAL_LAPS}`;
      els.pos.textContent = `P${playerPosition(race)}/6`;
      els.speed.textContent = `${Math.max(0, Math.round(Math.abs(player.speed) * 0.55))}`;
      els.time.textContent = formatTime(race.raceTime);
      els.best.textContent = race.bestLap ? formatTime(race.bestLap) : '--:--.---';
      els.offTrack.classList.toggle('hidden', !player.offTrack);
      if (race.phase === 'racing' || race.phase === 'finished') {
        drawMinimap(els.minimap, race);
      }
      if (race.message && race.time < race.messageUntil) {
        hud.setMessage(race.message);
      } else if (race.message) {
        race.message = '';
        hud.setMessage('');
      }
      if (race.phase === 'countdown') {
        hud.setLights(race.countdownLight);
      } else if (race.phase === 'racing' && race.countdownLight === 4) {
        hud.setLights(4);
        // The green light fades once the GO message does.
        if (race.time > race.messageUntil) hud.setLights(0);
      }
    },
  };
  return hud;
}
