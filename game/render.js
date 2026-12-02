// render.js — everything the eye sees: grass, asphalt, curbs, cars,
// skid marks, sparks, speed lines and the camera that chases the player.
//
// The world is drawn in world units and the camera converts to screen
// space; the HUD itself lives in the DOM (hud.js) so the interface stays
// off the road. All textures are generated on offscreen canvases at
// load — the game loads no image files at all.

import { CAR_LENGTH, CAR_WIDTH } from './car.js';
import { pointAtDistance, trackBounds } from './track.js';

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const grassPattern = makeGrassPattern();
  const state = {
    canvas,
    ctx,
    grassPattern,
    camera: { x: 0, y: 0, zoom: 0.66 },
    shake: 0,
    skidMarks: [],
    particles: [],
  };
  return state;
}

/* ------------------------------------------------------------------ */
/* generated textures                                                  */
/* ------------------------------------------------------------------ */

function makeGrassPattern() {
  const tile = document.createElement('canvas');
  tile.width = 128;
  tile.height = 128;
  const g = tile.getContext('2d');
  g.fillStyle = '#3f8f3a';
  g.fillRect(0, 0, 128, 128);
  // Deterministic speckle: a fixed pseudo-random sequence, not Math.random,
  // so two runs paint the same grass.
  let seed = 1234567;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let i = 0; i < 900; i++) {
    const shade = rnd();
    g.fillStyle = shade < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.05)';
    g.fillRect(rnd() * 128, rnd() * 128, 2 + rnd() * 3, 2 + rnd() * 3);
  }
  // A few darker tufts.
  for (let i = 0; i < 40; i++) {
    g.fillStyle = 'rgba(20,70,20,0.18)';
    g.beginPath();
    g.arc(rnd() * 128, rnd() * 128, 3 + rnd() * 5, 0, Math.PI * 2);
    g.fill();
  }
  return tile;
}

/* ------------------------------------------------------------------ */
/* effects the race loop feeds in                                      */
/* ------------------------------------------------------------------ */

export function addSkid(renderer, x, y, angle) {
  renderer.skidMarks.push({ x, y, angle, life: 1 });
  if (renderer.skidMarks.length > 420) renderer.skidMarks.splice(0, renderer.skidMarks.length - 420);
}

export function burst(renderer, x, y, color, count, speed) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = (0.3 + Math.random() * 0.7) * speed;
    renderer.particles.push({
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      life: 0.5 + Math.random() * 0.4,
      maxLife: 0.9,
      color,
      size: 2 + Math.random() * 3,
    });
  }
}

export function puff(renderer, x, y, color) {
  renderer.particles.push({
    x: x + (Math.random() - 0.5) * 14,
    y: y + (Math.random() - 0.5) * 14,
    vx: (Math.random() - 0.5) * 24,
    vy: (Math.random() - 0.5) * 24,
    life: 0.7,
    maxLife: 0.7,
    color,
    size: 5 + Math.random() * 6,
  });
}

/* ------------------------------------------------------------------ */
/* drawing                                                             */
/* ------------------------------------------------------------------ */

function tracePath(ctx, track, offset) {
  // Trace the centreline, optionally shifted sideways by `offset` units
  // (positive = left of the driving direction).
  const pts = track.points;
  ctx.beginPath();
  for (let i = 0; i <= pts.length; i++) {
    const p = pts[i % pts.length];
    const q = pts[(i + 1) % pts.length];
    const r = pts[(i + 2) % pts.length];
    const dx = r.x - p.x;
    const dy = r.y - p.y;
    const len = Math.hypot(dx, dy) || 1;
    const x = p.x + (-dy / len) * offset;
    const y = p.y + (dx / len) * offset;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawTrack(ctx, track) {
  // Run-off: a wide pale apron, then the asphalt ribbon.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  tracePath(ctx, track, 0);
  ctx.strokeStyle = '#c9b18a';
  ctx.lineWidth = (track.halfWidth + track.shoulder) * 2 + 14;
  ctx.stroke();

  // Kerbs: red/white dashes hugging both edges, only where the road
  // turns — straights get a plain white line instead.
  drawKerbs(ctx, track);

  tracePath(ctx, track, 0);
  ctx.strokeStyle = '#3a3f4a';
  ctx.lineWidth = track.halfWidth * 2;
  ctx.stroke();

  // Asphalt speckle and tyre-worn centre.
  tracePath(ctx, track, 0);
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = track.halfWidth * 2 - 14;
  ctx.stroke();

  // Centre dashed line.
  ctx.setLineDash([26, 30]);
  tracePath(ctx, track, 0);
  ctx.strokeStyle = 'rgba(240,240,220,0.55)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.setLineDash([]);

  drawStartLine(ctx, track);
}

function drawKerbs(ctx, track) {
  const pts = track.points;
  const step = 2; // samples per kerb block
  for (let side = -1; side <= 1; side += 2) {
    let block = 0;
    for (let i = 0; i < pts.length; i += step) {
      const a = pts[i];
      const b = pts[(i + step) % pts.length];
      // Curvature here: compare headings a few samples apart.
      const c = pts[(i + 6) % pts.length];
      const turn = Math.abs(
        Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x),
      );
      if (turn < 0.02) continue; // straight: no kerb
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * side;
      const ny = (dx / len) * side;
      ctx.strokeStyle = block % 2 === 0 ? '#e33e2b' : '#f5f0e6';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(a.x + nx * (track.halfWidth + 2), a.y + ny * (track.halfWidth + 2));
      ctx.lineTo(b.x + nx * (track.halfWidth + 2), b.y + ny * (track.halfWidth + 2));
      ctx.stroke();
      block++;
    }
  }
}

function drawStartLine(ctx, track) {
  const start = pointAtDistance(track, 0);
  const nx = -Math.sin(start.angle);
  const ny = Math.cos(start.angle);
  const half = track.halfWidth;
  const rows = 2;
  const cols = 8;
  const cellW = (half * 2) / cols;
  const cellH = 7;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const lateral = -half + c * cellW;
      const forward = r * cellH - cellH;
      const cx = start.x + nx * lateral + Math.cos(start.angle) * forward;
      const cy = start.y + ny * lateral + Math.sin(start.angle) * forward;
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f5f0e6' : '#141414';
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(start.angle);
      ctx.fillRect(-cellH / 2, -cellW / 2, cellH, cellW);
      ctx.restore();
    }
  }
}

function drawCar(ctx, car) {
  const def = car.def;
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.angle + car.slip);
  // Soft shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(2, 4, CAR_LENGTH / 2 + 1, CAR_WIDTH / 2 + 2, 0, 0, Math.PI * 2);
  ctx.fill();
  // Body silhouette, per shape.
  ctx.fillStyle = def.color;
  ctx.strokeStyle = def.dark;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (def.shape === 'wedge') {
    ctx.moveTo(CAR_LENGTH / 2, 0);
    ctx.lineTo(CAR_LENGTH / 2 - 10, -CAR_WIDTH / 2);
    ctx.lineTo(-CAR_LENGTH / 2 + 6, -CAR_WIDTH / 2 + 1);
    ctx.lineTo(-CAR_LENGTH / 2, 0);
    ctx.lineTo(-CAR_LENGTH / 2 + 6, CAR_WIDTH / 2 - 1);
    ctx.lineTo(CAR_LENGTH / 2 - 10, CAR_WIDTH / 2);
  } else if (def.shape === 'long') {
    ctx.moveTo(CAR_LENGTH / 2 + 4, -3);
    ctx.lineTo(CAR_LENGTH / 2 - 14, -CAR_WIDTH / 2 + 2);
    ctx.lineTo(-CAR_LENGTH / 2 + 10, -CAR_WIDTH / 2 + 2);
    ctx.lineTo(-CAR_LENGTH / 2, -CAR_WIDTH / 2 + 6);
    ctx.lineTo(-CAR_LENGTH / 2, CAR_WIDTH / 2 - 6);
    ctx.lineTo(-CAR_LENGTH / 2 + 10, CAR_WIDTH / 2 - 2);
    ctx.lineTo(CAR_LENGTH / 2 - 14, CAR_WIDTH / 2 - 2);
  } else {
    // box: upright, squared-off.
    ctx.moveTo(CAR_LENGTH / 2 - 2, -CAR_WIDTH / 2 + 2);
    ctx.lineTo(CAR_LENGTH / 2 - 2, CAR_WIDTH / 2 - 2);
    ctx.lineTo(-CAR_LENGTH / 2 + 2, CAR_WIDTH / 2 - 2);
    ctx.lineTo(-CAR_LENGTH / 2 + 2, -CAR_WIDTH / 2 + 2);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Cabin and windscreen.
  ctx.fillStyle = 'rgba(20,24,32,0.85)';
  const cabinX = def.shape === 'long' ? -2 : -4;
  ctx.beginPath();
  ctx.roundRect(cabinX - 7, -CAR_WIDTH / 2 + 5, 13, CAR_WIDTH - 10, 3);
  ctx.fill();
  // Racing stripe and number for the player.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(-CAR_LENGTH / 2 + 4, -2, CAR_LENGTH - 14, 4);
  if (car.isPlayer) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-CAR_LENGTH / 2 + 8, 0, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('1', -CAR_LENGTH / 2 + 8, 0.5);
  }
  // Headlights.
  ctx.fillStyle = '#fff8c9';
  ctx.fillRect(CAR_LENGTH / 2 - 3, -CAR_WIDTH / 2 + 3, 3, 4);
  ctx.fillRect(CAR_LENGTH / 2 - 3, CAR_WIDTH / 2 - 7, 3, 4);
  ctx.restore();
}

function drawSkids(ctx, renderer) {
  ctx.save();
  ctx.strokeStyle = 'rgba(15,15,15,0.4)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (const m of renderer.skidMarks) {
    ctx.globalAlpha = Math.max(0, m.life * 0.5);
    const dx = Math.cos(m.angle);
    const dy = Math.sin(m.angle);
    // Two rails, offset perpendicular to travel: (-dy, dx) * 7.
    ctx.beginPath();
    ctx.moveTo(m.x - dx * 8 - dy * 7, m.y - dy * 8 + dx * 7);
    ctx.lineTo(m.x + dx * 8 - dy * 7, m.y + dy * 8 + dx * 7);
    ctx.moveTo(m.x - dx * 8 + dy * 7, m.y - dy * 8 - dx * 7);
    ctx.lineTo(m.x + dx * 8 + dy * 7, m.y + dy * 8 - dx * 7);
    ctx.stroke();
  }
  ctx.restore();
}

function drawParticles(ctx, renderer, dt) {
  for (let i = renderer.particles.length - 1; i >= 0; i--) {
    const p = renderer.particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      renderer.particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSpeedLines(ctx, renderer, player) {
  const speed01 = Math.min(Math.abs(player.speed) / 430, 1);
  if (speed01 < 0.55) return;
  const w = renderer.canvas.width / renderer.camera.zoom;
  const h = renderer.canvas.height / renderer.camera.zoom;
  const cx = renderer.camera.x;
  const cy = renderer.camera.y;
  ctx.save();
  ctx.strokeStyle = `rgba(255,255,255,${0.25 * (speed01 - 0.5)})`;
  ctx.lineWidth = 2;
  let seed = 987654;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const n = Math.floor(14 * speed01);
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const r = (0.42 + rnd() * 0.25) * Math.max(w, h);
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    const len = 26 + speed01 * 60;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - Math.cos(player.angle) * len, y - Math.sin(player.angle) * len);
    ctx.stroke();
  }
  ctx.restore();
}

/** The whole frame: world in world units, camera following the player. */
export function drawFrame(renderer, race, dt) {
  const { ctx, canvas } = renderer;
  const player = race.player;
  const track = race.track;

  // Camera: chase the player with a lookahead in the direction of travel,
  // and a kick of shake at high speed or while scraping.
  const look = 90;
  const tx = player.x + Math.cos(player.angle) * look;
  const ty = player.y + Math.sin(player.angle) * look;
  const cam = renderer.camera;
  cam.x += (tx - cam.x) * Math.min(1, dt * 4.5);
  cam.y += (ty - cam.y) * Math.min(1, dt * 4.5);
  renderer.shake = Math.max(0, renderer.shake - dt * 3);
  if (player.scraping) renderer.shake = Math.min(7, renderer.shake + dt * 26);
  const shX = renderer.shake ? (Math.random() - 0.5) * renderer.shake : 0;
  const shY = renderer.shake ? (Math.random() - 0.5) * renderer.shake : 0;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // Grass.
  ctx.fillStyle = ctx.createPattern(renderer.grassPattern, 'repeat');
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.setTransform(
    cam.zoom, 0, 0, cam.zoom,
    canvas.width / 2 - (cam.x + shX) * cam.zoom,
    canvas.height / 2 - (cam.y + shY) * cam.zoom,
  );

  drawTrack(ctx, track);
  drawSkids(ctx, renderer);
  // Cars furthest back first so the player draws on top when overlapped.
  const ordered = [...race.cars].sort(
    (a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0),
  );
  for (const car of ordered) drawCar(ctx, car);
  drawParticles(ctx, renderer, dt);
  drawSpeedLines(ctx, renderer, player);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Minimap: the whole circuit and every car as a dot, drawn into a small canvas. */
export function drawMinimap(canvas, race) {
  const ctx = canvas.getContext('2d');
  const track = race.track;
  const b = trackBounds(track);
  const pad = 14;
  const w = canvas.width;
  const h = canvas.height;
  const scale = Math.min((w - pad * 2) / (b.maxX - b.minX), (h - pad * 2) / (b.maxY - b.minY));
  const ox = pad - b.minX * scale + ((w - pad * 2) - (b.maxX - b.minX) * scale) / 2;
  const oy = pad - b.minY * scale + ((h - pad * 2) - (b.maxY - b.minY) * scale) / 2;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(10,14,10,0.55)';
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, 8);
  ctx.fill();
  ctx.beginPath();
  for (let i = 0; i <= track.points.length; i++) {
    const p = track.points[i % track.points.length];
    const x = ox + p.x * scale;
    const y = oy + p.y * scale;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.strokeStyle = '#e8e8e8';
  ctx.lineWidth = Math.max(3, track.halfWidth * scale * 2);
  ctx.lineJoin = 'round';
  ctx.stroke();
  // Start line tick.
  const s = pointAtDistance(track, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(ox + s.x * scale - 3, oy + s.y * scale - 3, 6, 6);
  for (const car of race.cars) {
    ctx.fillStyle = car.def.color;
    ctx.strokeStyle = car.isPlayer ? '#ffffff' : 'rgba(0,0,0,0.6)';
    ctx.lineWidth = car.isPlayer ? 2 : 1;
    ctx.beginPath();
    ctx.arc(ox + car.x * scale, oy + car.y * scale, car.isPlayer ? 5 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}
