// car.js — the cars: three player cars that play differently, five AI
// rivals, and the arcade physics every car shares.
//
// Physics are deliberately simple and readable: a scalar speed along the
// car's heading, steering that bites harder at low speed, grass that
// drags, and a wall that scrapes. Drift is a visual state (slip angle,
// skid marks, smoke) plus a small speed scrub, not a separate velocity
// vector — it reads as drift without ever letting a car slide sideways
// through a corner.

import { nearestOnTrack, pointAtDistance, turnAhead } from './track.js';

/**
 * The three cars the player can pick. Same size class, different
 * character: top speed vs acceleration vs grip, and a different
 * silhouette so each reads at a glance.
 * shape: 'wedge' (low nose), 'long' (long nose, short tail), 'box' (upright).
 */
export const CAR_DEFS = [
  {
    id: 'comet',
    name: 'Comet',
    blurb: 'Balanced — quick everywhere, forgiving in the hairpin.',
    color: '#ff4757',
    dark: '#c0392b',
    topSpeed: 395,
    accel: 305,
    grip: 1.0,
    shape: 'wedge',
  },
  {
    id: 'falcon',
    name: 'Falcon',
    blurb: 'Top speed — fastest on the straight, loose in the S-curves.',
    color: '#2ed573',
    dark: '#1e9e50',
    topSpeed: 445,
    accel: 255,
    grip: 0.82,
    shape: 'long',
  },
  {
    id: 'badger',
    name: 'Badger',
    blurb: 'Grip — plants itself in corners, slower flat out.',
    color: '#ffa502',
    dark: '#cc8400',
    topSpeed: 360,
    accel: 330,
    grip: 1.28,
    shape: 'box',
  },
];

/** The five AI rivals: distinct colours, silhouettes and pace. */
export const RIVAL_DEFS = [
  { id: 'r1', name: 'Vex', color: '#70a1ff', dark: '#4a7dd6', topSpeed: 402, accel: 300, grip: 1.0, shape: 'wedge', skill: 0.99, lane: -14 },
  { id: 'r2', name: 'Mira', color: '#eccc68', dark: '#b89a2e', topSpeed: 388, accel: 295, grip: 1.02, shape: 'box', skill: 0.97, lane: 12 },
  { id: 'r3', name: 'Juno', color: '#ff6b81', dark: '#d14a62', topSpeed: 396, accel: 305, grip: 0.98, shape: 'long', skill: 0.96, lane: 0 },
  { id: 'r4', name: 'Pip', color: '#a55eea', dark: '#7d3fc0', topSpeed: 380, accel: 290, grip: 1.05, shape: 'wedge', skill: 0.94, lane: -6 },
  { id: 'r5', name: 'Ash', color: '#7bed9f', dark: '#4fb96f', topSpeed: 372, accel: 285, grip: 1.08, shape: 'box', skill: 0.92, lane: 16 },
];

export const CAR_LENGTH = 40;
export const CAR_WIDTH = 20;

/** Fresh car state at a grid slot behind the start line. */
export function makeCar(def, x, y, angle, isPlayer) {
  return {
    def,
    name: def.name,
    isPlayer: !!isPlayer,
    x,
    y,
    angle,
    speed: 0,
    // Progress bookkeeping, filled in by race.js.
    along: 0,
    totalProgress: 0,
    maxProgress: 0,
    lap: 1,
    finished: false,
    finishTime: null,
    lapStartTime: 0,
    lapTimes: [],
    nearestIndex: -1,
    offTrack: false,
    drifting: false,
    scraping: false,
    slip: 0, // visual slip angle, radians
    finishedPlace: 0,
  };
}

/**
 * One physics step for a driven car.
 * input: { throttle 0..1, brake 0..1, steer -1..1 }.
 * Returns events the race loop turns into sparks, sound and skid marks:
 * { scraped, drifted, offTrack }.
 */
export function stepCar(car, input, track, dt) {
  const def = car.def;
  const events = { scraped: false, drifted: false, offTrack: false };

  const near = nearestOnTrack(track, car.x, car.y, car.nearestIndex);
  car.nearestIndex = near.index;
  const onGrass = near.dist > track.halfWidth + 2;
  const onWall = near.dist > track.halfWidth + track.shoulder;
  car.offTrack = onGrass;
  events.offTrack = onGrass;

  // --- longitudinal ---
  const grassCap = 150;
  const top = onGrass ? Math.min(def.topSpeed, grassCap) : def.topSpeed;
  if (input.throttle > 0) {
    car.speed += def.accel * input.throttle * dt * (car.speed < 0 ? 2.2 : 1);
  }
  if (input.brake > 0) {
    if (car.speed > 5) car.speed -= 520 * input.brake * dt;
    else car.speed -= 150 * input.brake * dt; // reverse
  }
  // Drag and rolling resistance; grass drags much harder.
  car.speed -= car.speed * (onGrass ? 0.85 : 0.22) * dt;
  if (onGrass) car.speed -= 60 * dt;
  if (car.speed > top) car.speed = Math.max(top, car.speed - 600 * dt);
  if (car.speed < -130) car.speed = -130;
  if (Math.abs(car.speed) < 2 && input.throttle === 0 && input.brake === 0) car.speed = 0;

  // --- steering ---
  const speed01 = Math.min(Math.abs(car.speed) / 130, 1);
  const highSpeedBleed = 1 - Math.min(Math.abs(car.speed) / def.topSpeed, 1) * 0.38;
  const turnRate = 2.7 * def.grip * speed01 * highSpeedBleed;
  const steerSign = car.speed >= 0 ? 1 : -1;
  car.angle += input.steer * turnRate * steerSign * dt;

  // --- drift: hard steering at speed scrubs speed and slides the tail ---
  const hardSteer = Math.abs(input.steer) > 0.72 && Math.abs(car.speed) > 210;
  car.drifting = hardSteer;
  if (hardSteer) {
    car.speed -= car.speed * 0.12 * dt;
    events.drifted = true;
  }
  const targetSlip = hardSteer ? -input.steer * 0.22 : 0;
  car.slip += (targetSlip - car.slip) * Math.min(1, dt * 8);

  // --- move ---
  car.x += Math.cos(car.angle) * car.speed * dt;
  car.y += Math.sin(car.angle) * car.speed * dt;

  // --- wall: clamp back to the run-off edge, scrape speed off ---
  const after = nearestOnTrack(track, car.x, car.y, car.nearestIndex);
  car.nearestIndex = after.index;
  if (after.dist > track.halfWidth + track.shoulder) {
    const excess = after.dist - (track.halfWidth + track.shoulder);
    const nx = (car.x - after.cx) / after.dist;
    const ny = (car.y - after.cy) / after.dist;
    car.x -= nx * excess;
    car.y -= ny * excess;
    if (Math.abs(car.speed) > 60) {
      events.scraped = true;
      car.scraping = true;
    }
    car.speed *= 0.62;
  } else {
    car.scraping = false;
  }

  // --- progress along the lap (unwrap the loop crossing) ---
  const delta = unwrapDelta(after.along - car.along, track.length);
  car.along = after.along;
  car.totalProgress += delta;
  if (car.totalProgress > car.maxProgress) car.maxProgress = car.totalProgress;
  return events;
}

/** Shortest signed step between two `along` readings across the wrap. */
export function unwrapDelta(delta, length) {
  if (delta < -length / 2) return delta + length;
  if (delta > length / 2) return delta - length;
  return delta;
}

/**
 * The AI's decision: what throttle, brake and steering it wants this
 * step. Kept separate from the physics step so demo mode can drive the
 * player car through the same code the rivals use.
 * rubberBand: signed seconds of gap to the player; positive = rival ahead.
 */
export function aiInput(car, track, rubberBand) {
  const def = car.def;
  const lookAhead = 70 + Math.abs(car.speed) * 0.5;
  const target = pointAtDistance(track, car.along + lookAhead);
  // Aim at the racing line: the target point shifted sideways by the
  // rival's preferred lane.
  const nx = -Math.sin(target.angle);
  const ny = Math.cos(target.angle);
  const tx = target.x + nx * (def.lane || 0);
  const ty = target.y + ny * (def.lane || 0);
  const want = Math.atan2(ty - car.y, tx - car.x);
  let diff = want - car.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const steer = Math.max(-1, Math.min(1, diff * 2.4));

  // Brake early: if the road turns hard in the next stretch, shed speed
  // before the corner instead of in it.
  const turn = Math.abs(turnAhead(track, car.along, 150));
  let targetSpeed = def.topSpeed * (def.skill || 1);
  if (turn > 0.35) targetSpeed = Math.min(targetSpeed, 235);
  else if (turn > 0.18) targetSpeed = Math.min(targetSpeed, 310);
  // Rubber band: a rival far ahead lifts slightly, one far behind pushes.
  const band = Math.max(-0.07, Math.min(0.09, -rubberBand * 0.02));
  targetSpeed *= 1 + band;

  const input = { throttle: 0, brake: 0, steer };
  if (car.speed < targetSpeed) input.throttle = 1;
  else if (car.speed > targetSpeed + 12) input.brake = 0.85;
  // Unstick: if barely moving and pointing the wrong way, reverse briefly.
  if (Math.abs(car.speed) < 8 && Math.abs(diff) > 1.2) {
    input.throttle = 0;
    input.brake = 1;
    input.steer = -steer;
  }
  return input;
}

/**
 * Drive a rival one step: decide, then run the shared physics.
 */
export function stepAI(car, track, dt, rubberBand) {
  return stepCar(car, aiInput(car, track, rubberBand), track, dt);
}
