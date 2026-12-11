// Plan geometry. Points are [x, y] in metres; on screen x goes right and y goes down.
// A room is a closed polygon; edge i runs from points[i] to points[i + 1] (wrapping).

export const EPS = 1e-6;

export const round = (v, step) => Math.round(v / step) * step;
export const clean = (v) => Math.round(v * 1000) / 1000; // drop float noise (mm precision)

export function edge(points, i) {
  return [points[i], points[(i + 1) % points.length]];
}

export function edgeLength(points, i) {
  const [a, b] = edge(points, i);
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function area(points) {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const [a, b] = edge(points, i);
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

export function centroid(points) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < points.length; i++) {
    const [p, q] = edge(points, i);
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < EPS) {
    const n = points.length;
    return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

// A spot inside the polygon for the room label (the centroid of an L-shape can fall outside).
export function labelPoint(points) {
  const c = centroid(points);
  if (pointInPolygon(c, points)) return c;
  const [x0, y0, x1, y1] = bounds(points);
  // Scan a horizontal line through the middle and take the centre of the widest inside run.
  const y = (y0 + y1) / 2;
  const xs = [];
  for (let i = 0; i < points.length; i++) {
    const [a, b] = edge(points, i);
    if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
  }
  xs.sort((p, q) => p - q);
  let best = [(x0 + x1) / 2, y], w = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] - xs[i] > w) { w = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
  }
  return best;
}

export function bounds(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x; if (y < y0) y0 = y;
    if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

export function pointInPolygon([x, y], points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Axis-aligned rectangle with 4 corners?
export function isRect(points) {
  if (points.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const [a, b] = edge(points, i);
    if (Math.abs(a[0] - b[0]) > EPS && Math.abs(a[1] - b[1]) > EPS) return false;
  }
  return true;
}

export function rect(x, y, w, d) {
  return [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
}

// Resize an axis-aligned rectangle, keeping its top-left corner where it is.
export function resizeRect(points, w, d) {
  const [x0, y0] = bounds(points);
  const out = rect(x0, y0, w, d);
  // Keep the original winding/start corner so wall indices (and their windows) stay put.
  const start = points.findIndex((p) => Math.abs(p[0] - x0) < EPS && Math.abs(p[1] - y0) < EPS);
  const cw = isClockwise(points);
  const ordered = cw ? out : [out[0], out[3], out[2], out[1]];
  return points.map((_, i) => ordered[(i - start + 4) % 4].map(clean));
}

// Clockwise on screen (y down) = positive shoelace sum.
export function isClockwise(points) {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const [a, b] = edge(points, i);
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s > 0;
}

// Set the length of wall i by moving its end corner along the wall. On a square-cornered room
// the next wall moves along with it (both its corners), so the room stays square.
export function setEdgeLength(points, i, length) {
  const n = points.length;
  const [a, b] = edge(points, i);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < EPS || length <= 0) return points;
  const out = points.map((p) => [...p]);
  const j = (i + 1) % n, k = (i + 2) % n;
  const nb = [a[0] + (b[0] - a[0]) * length / len, a[1] + (b[1] - a[1]) * length / len];
  const dx = nb[0] - b[0], dy = nb[1] - b[1];
  out[j] = nb;
  // Move the following corner too when the next wall is perpendicular to this one.
  const c = points[k];
  const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
  const nx = c[0] - b[0], ny = c[1] - b[1];
  const nlen = Math.hypot(nx, ny);
  if (n > 3 && nlen > EPS && Math.abs(ux * nx + uy * ny) / nlen < 1e-3) {
    out[k] = [c[0] + dx, c[1] + dy];
  }
  return out.map((p) => p.map(clean));
}

// Distance (and position along the segment, 0..1) from point p to segment ab.
export function pointToSegment(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const l2 = vx * vx + vy * vy;
  let t = l2 < EPS ? 0 : ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2;
  t = Math.max(0, Math.min(1, t));
  const q = [a[0] + t * vx, a[1] + t * vy];
  return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), t };
}

export function formatM(v) {
  return (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, '') || '0';
}

// "3,25" or "3.25" -> 3.25. Returns NaN when it isn't a number.
export function parseNum(s) {
  if (typeof s === 'number') return s;
  const v = Number(String(s).trim().replace(',', '.'));
  return String(s).trim() === '' ? NaN : v;
}
