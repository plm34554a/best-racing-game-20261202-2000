// race.js — the race itself: countdown, laps, positions, timing and the
// results. It owns no drawing and no input; main.js feeds it a fixed
// timestep and the player's controls, and reads its state to render.

import { buildTrack, pointAtDistance } from './track.js';
import { CAR_DEFS, RIVAL_DEFS, makeCar, stepAI, stepCar } from './car.js';

export const TOTAL_LAPS = 3;
export const COUNTDOWN_STEP = 0.85; // seconds per light

export const PHASE = {
  TITLE: 'title',
  COUNTDOWN: 'countdown',
  RACING: 'racing',
  FINISHED: 'finished',
  PAUSED: 'paused',
};

/**
 * A lap only counts once the car has covered at least half of it since
 * the lap began — driving backwards over the line, or cutting the
 * infield, never banks a lap.
 */
const LAP_VALID_FRACTION = 0.5;

export function createRace(playerDefId) {
  const track = buildTrack();
  const def = CAR_DEFS.find((d) => d.id === playerDefId) || CAR_DEFS[0];
  const race = {
    track,
    phase: PHASE.TITLE,
    playerDef: def,
    cars: [],
    player: null,
    time: 0,
    raceTime: 0,
    countdown: 0,
    countdownLight: 0, // 0..3 lights lit, 4 = GO
    message: '',
    messageUntil: 0,
    results: null,
    bestLap: null,
    pausedFrom: null,
  };
  gridCars(race);
  return race;
}

/** Line the six cars up on the grid, player at the back for a fight. */
function gridCars(race) {
  const track = race.track;
  const start = pointAtDistance(track, 0);
  const rivals = [...RIVAL_DEFS];
  const cars = [];
  // Grid: two columns, rivals ahead, player last — coming through the
  // field is the fun of the first lap.
  const slots = [0, 1, 2, 3, 4, 5];
  for (let s = 0; s < 6; s++) {
    const back = 26 + Math.floor(s / 2) * 52;
    const side = s % 2 === 0 ? -20 : 20;
    const pose = pointAtDistance(track, -back);
    const nx = -Math.sin(pose.angle);
    const ny = Math.cos(pose.angle);
    const x = pose.x + nx * side;
    const y = pose.y + ny * side;
    if (s === 5) {
      const player = makeCar(race.playerDef, x, y, pose.angle, true);
      player.along = pose.along;
      race.player = player;
      cars.push(player);
    } else {
      const rival = makeCar(rivals[s], x, y, pose.angle, false);
      rival.along = pose.along;
      cars.push(rival);
    }
  }
  // Keep the array in grid order but remember each car's slot.
  race.cars = cars;
  for (const car of cars) {
    car.totalProgress = car.along - track.length; // behind the line
    car.maxProgress = car.totalProgress;
    car.lapStartProgress = car.totalProgress;
    car.lapFarthest = car.totalProgress;
    car.lap = 1;
  }
}

export function startCountdown(race) {
  gridCars(race);
  race.phase = PHASE.COUNTDOWN;
  race.countdown = 0;
  race.countdownLight = 0;
  race.raceTime = 0;
  race.results = null;
  race.bestLap = null;
  race.message = '';
  for (const car of race.cars) {
    car.speed = 0;
    car.finished = false;
    car.finishTime = null;
    car.lapTimes = [];
    car.lapStartTime = 0;
    car.finishedPlace = 0;
  }
}

function showMessage(race, text, seconds) {
  race.message = text;
  race.messageUntil = race.time + seconds;
}

function lapOf(car, track) {
  // Cars start behind the line (negative progress): that is still lap 1,
  // not lap 0 — flooring a negative progress would say otherwise.
  if (car.maxProgress < 0) return 1;
  return Math.floor(car.maxProgress / track.length) + 1;
}

/** Positions right now, best first, by furthest honest progress. */
export function positions(race) {
  return [...race.cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.maxProgress - a.maxProgress;
  });
}

export function playerPosition(race) {
  return positions(race).indexOf(race.player) + 1;
}

function formatTime(seconds) {
  if (seconds == null || !isFinite(seconds)) return '--:--.---';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}

export { formatTime };

function checkLap(race, car) {
  const track = race.track;
  const lap = lapOf(car, track);
  if (lap <= car.lap) {
    car.lapFarthest = Math.max(car.lapFarthest, car.maxProgress);
    return;
  }
  // A lap only banks once the car has covered at least half of it since
  // the lap began — driving backwards over the line, or cutting the
  // infield, never banks a lap. If the lap did not really happen, leave
  // the lap start alone so the next crossing is judged on its own merit.
  const covered = car.maxProgress - car.lapStartProgress;
  if (covered < track.length * LAP_VALID_FRACTION) return;
  const lapTime = race.raceTime - car.lapStartTime;
  car.lapTimes.push(lapTime);
  car.lapStartTime = race.raceTime;
  car.lapStartProgress = car.maxProgress;
  car.lapFarthest = car.maxProgress;
  car.lap = lap;
  if (car.isPlayer) {
    if (race.bestLap == null || lapTime < race.bestLap) race.bestLap = lapTime;
    if (lap > TOTAL_LAPS) {
      finishCar(race, car);
    } else if (lap === TOTAL_LAPS) {
      showMessage(race, 'FINAL LAP', 2.2);
    } else {
      showMessage(race, `LAP ${lap}`, 1.6);
    }
  } else if (lap > TOTAL_LAPS) {
    finishCar(race, car);
  }
}

function finishCar(race, car) {
  car.finished = true;
  car.finishTime = race.raceTime;
  car.finishedPlace = race.cars.filter((c) => c.finished).length;
  if (car.isPlayer) {
    showMessage(race, 'FINISH!', 3);
  }
}

/**
 * Advance the race one fixed step. `input` is the player's controls;
 * during the countdown and after finishing, cars hold still.
 */
export function updateRace(race, input, dt) {
  race.time += dt;
  if (race.phase === PHASE.COUNTDOWN) {
    race.countdown += dt;
    const lit = Math.min(3, Math.floor(race.countdown / COUNTDOWN_STEP) + 1);
    if (lit !== race.countdownLight) {
      race.countdownLight = lit;
    }
    if (race.countdown >= COUNTDOWN_STEP * 3 + 0.4) {
      race.phase = PHASE.RACING;
      race.countdownLight = 4; // GO
      race.raceTime = 0;
      for (const car of race.cars) car.lapStartTime = 0;
      showMessage(race, 'GO!', 1.2);
    }
    return;
  }
  if (race.phase !== PHASE.RACING) return;

  race.raceTime += dt;
  const player = race.player;

  // Player first, then rivals with a rubber band measured in seconds of
  // gap so the field never strings out.
  const playerEvents = stepCar(player, input, race.track, dt);
  race.lastPlayerEvents = playerEvents;
  checkLap(race, player);

  for (const car of race.cars) {
    if (car.isPlayer || car.finished) continue;
    const gapSeconds =
      (player.maxProgress - car.maxProgress) / Math.max(120, Math.abs(player.speed) || 200);
    stepAI(car, race.track, dt, gapSeconds);
    checkLap(race, car);
  }

  // Finished rivals cruise on; a finished player coasts to a stop.
  // (The player was already stepped above, so skip it here — stepping
  // it twice would double its speed for a frame.)
  for (const car of race.cars) {
    if (!car.finished || car.isPlayer) continue;
    stepCar(car, { throttle: 0.25, brake: 0, steer: 0 }, race.track, dt);
  }

  // Everyone home: build the results table.
  if (race.cars.every((c) => c.finished) || (player.finished && race.raceTime - player.finishTime > 25)) {
    finishRace(race);
  }
}

function finishRace(race) {
  if (race.phase === PHASE.FINISHED) return;
  race.phase = PHASE.FINISHED;
  const order = positions(race);
  race.results = order.map((car, i) => ({
    place: i + 1,
    name: car.name,
    isPlayer: car.isPlayer,
    color: car.def.color,
    totalTime: car.finishTime,
    bestLap: car.lapTimes.length ? Math.min(...car.lapTimes) : null,
    laps: car.lapTimes,
  }));
}

export function pauseRace(race) {
  if (race.phase === PHASE.RACING || race.phase === PHASE.COUNTDOWN) {
    race.pausedFrom = race.phase;
    race.phase = PHASE.PAUSED;
  }
}

export function resumeRace(race) {
  if (race.phase === PHASE.PAUSED) race.phase = race.pausedFrom || PHASE.RACING;
}

export function quitToTitle(race) {
  race.phase = PHASE.TITLE;
  gridCars(race);
}
