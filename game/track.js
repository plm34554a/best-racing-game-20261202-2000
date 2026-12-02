// track.js — the Ember Circuit: its shape, its centreline, and every query
// the cars, the AI and the renderer need about where the road goes.
//
// The circuit is a closed Catmull-Rom spline through fourteen control
// points: a long start straight, a fast right kink, a hairpin, an S-curve
// and a sweeping final corner back onto the straight. Nothing here knows
// about racing rules — it only answers geometric questions.

export const TRACK_HALF_WIDTH = 46;
export const TRACK_SHOULDER = 24; // run-off between the white line and the wall

// Control points of the loop, in world units, y pointing down the screen.
// Listed in driving order (clockwise on screen).
const CONTROL_POINTS = [
  { x: 0, y: -440 },
  { x: 310, y: -450 },
  { x: 580, y: -375 },
  { x: 730, y: -190 },
  { x: 665, y: 40 },
  { x: 790, y: 230 },
  { x: 645, y: 440 },
  { x: 310, y: 490 },
  { x: 60, y: 395 },
  { x: -190, y: 450 },
  { x: -440, y: 355 },
  { x: -580, y: 125 },
  { x: -540, y: -165 },
  { x: -310, y: -330 },
];

const SAMPLES_PER_SEGMENT = 24;

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

/** Sample the spline into a dense polyline and measure it. */
export function buildTrack() {
  const n = CONTROL_POINTS.length;
  const points = [];
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL_POINTS[(i - 1 + n) % n];
    const p1 = CONTROL_POINTS[i];
    const p2 = CONTROL_POINTS[(i + 1) % n];
    const p3 = CONTROL_POINTS[(i + 2) % n];
    for (let s = 0; s < SAMPLES_PER_SEGMENT; s++) {
      points.push(catmullRom(p0, p1, p2, p3, s / SAMPLES_PER_SEGMENT));
    }
  }
  // Cumulative distance along the loop, plus a closing entry so that
  // cum[points.length] is the full lap length.
  const cum = [0];
  for (let i = 1; i <= points.length; i++) {
    const a = points[i - 1];
    const b = points[i % points.length];
    cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const length = cum[points.length];
  const track = {
    points,
    cum,
    length,
    halfWidth: TRACK_HALF_WIDTH,
    shoulder: TRACK_SHOULDER,
    count: points.length,
  };
  // The start/finish line sits on the long straight at sample 0, and the
  // grid forms up just behind it.
  track.start = pointAtDistance(track, 0);
  return track;
}

/** Position and heading at a distance along the loop (wraps). */
export function pointAtDistance(track, distance) {
  const d = ((distance % track.length) + track.length) % track.length;
  // Binary search the cumulative table.
  let lo = 0;
  let hi = track.cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (track.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const i = lo % track.count;
  const j = (i + 1) % track.count;
  const segLen = track.cum[lo + 1] - track.cum[lo] || 1;
  const t = (d - track.cum[lo]) / segLen;
  const a = track.points[i];
  const b = track.points[j];
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: Math.atan2(b.y - a.y, b.x - a.x),
    index: i,
    along: d,
  };
}

/** How sharply the road turns over the stretch ahead of `along`. */
export function turnAhead(track, along, lookAhead) {
  const a0 = pointAtDistance(track, along + 10).angle;
  const a1 = pointAtDistance(track, along + lookAhead).angle;
  let diff = a1 - a0;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return { dist: Math.hypot(px - cx, py - cy), cx, cy, t };
}

/**
 * Find where a world point sits relative to the road. `hint` is the sample
 * index found last frame, so the search stays local and a car can never
 * teleport across the infield to the far side of the loop.
 * Returns the nearest sample, the distance to the centreline, the closest
 * point on it, and the distance along the lap.
 */
export function nearestOnTrack(track, x, y, hint) {
  const count = track.count;
  const window = 34;
  let best = null;
  if (typeof hint !== 'number' || hint < 0) {
    // No hint (first frame): scan everything, coarsely.
    for (let i = 0; i < count; i += 2) {
      const p = track.points[i];
      const d = Math.hypot(x - p.x, y - p.y);
      if (!best || d < best.dist) best = { index: i, dist: d };
    }
  } else {
    for (let k = -window; k <= window; k++) {
      const i = (((hint + k) % count) + count) % count;
      const p = track.points[i];
      const d = Math.hypot(x - p.x, y - p.y);
      if (!best || d < best.dist) best = { index: i, dist: d };
    }
  }
  // Refine against the two segments touching the nearest sample.
  const i = best.index;
  const prev = track.points[(i - 1 + count) % count];
  const cur = track.points[i];
  const next = track.points[(i + 1) % count];
  const s1 = distanceToSegment(x, y, prev.x, prev.y, cur.x, cur.y);
  const s2 = distanceToSegment(x, y, cur.x, cur.y, next.x, next.y);
  const seg = s1.dist <= s2.dist ? s1 : s2;
  const segIndex = s1.dist <= s2.dist ? (i - 1 + count) % count : i;
  const along =
    (track.cum[segIndex] + seg.t * (track.cum[segIndex + 1] - track.cum[segIndex])) %
    track.length;
  // Signed lateral offset: positive means left of the driving direction.
  const heading = Math.atan2(next.y - prev.y, next.x - prev.x);
  const side = Math.sign(
    (x - seg.cx) * -Math.sin(heading) + (y - seg.cy) * Math.cos(heading),
  ) || 1;
  return {
    index: i,
    dist: seg.dist,
    signedOffset: seg.dist * side,
    cx: seg.cx,
    cy: seg.cy,
    along,
    heading,
  };
}

/** World bounds of the whole loop, for the camera and the minimap. */
export function trackBounds(track) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of track.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}
