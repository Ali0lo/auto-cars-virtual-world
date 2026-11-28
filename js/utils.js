/**
 * Linearly interpolates between a and b by factor t.
 */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Clamps a numeric value between min and max.
 */
export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Deterministic 32-bit seeded PRNG (Mulberry32) returning values in [0, 1).
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a standard normal random variable N(0, 1) via Box-Muller transform.
 */
export function gaussianRandom() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

/**
 * Normalizes an angle difference into [-PI, PI].
 */
export function normalizeAngle(rad) {
  while (rad > Math.PI) rad -= Math.PI * 2;
  while (rad < -Math.PI) rad += Math.PI * 2;
  return rad;
}

/**
 * Computes the intersection between line segment AB and line segment CD.
 * Returns { x, y, offset } where offset is in [0, 1] along AB, or null.
 */
export function getIntersection(A, B, C, D) {
  const rX = B.x - A.x;
  const rY = B.y - A.y;
  const sX = D.x - C.x;
  const sY = D.y - C.y;

  const bottom = sY * rX - sX * rY;
  if (Math.abs(bottom) < 1e-9) {
    return null;
  }

  const acX = A.x - C.x;
  const acY = A.y - C.y;

  const tTop = sX * acY - sY * acX;
  const t = tTop / bottom;
  if (t < 0 || t > 1) {
    return null;
  }

  const uTop = acY * rX - acX * rY;
  const u = uTop / bottom;
  if (u < 0 || u > 1) {
    return null;
  }

  return {
    x: A.x + rX * t,
    y: A.y + rY * t,
    offset: t
  };
}

/**
 * Computes an axis-aligned bounding box for a polygon.
 */
export function getPolyBounds(poly) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  return { minX, minY, maxX, maxY };
}

/**
 * Fast AABB overlap check.
 */
export function boundsOverlap(a, b) {
  return !(
    a.maxX < b.minX ||
    a.minX > b.maxX ||
    a.maxY < b.minY ||
    a.minY > b.maxY
  );
}

/**
 * Checks whether a polygon intersects a line segment { p1, p2 }.
 */
export function polySegmentIntersect(poly, p1, p2) {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (getIntersection(a, b, p1, p2)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether two closed polygons intersect (edge crossing or containment).
 */
export function polysIntersect(poly1, poly2) {
  const n1 = poly1.length;
  const n2 = poly2.length;

  for (let i = 0; i < n1; i++) {
    const a = poly1[i];
    const b = poly1[(i + 1) % n1];
    for (let j = 0; j < n2; j++) {
      const c = poly2[j];
      const d = poly2[(j + 1) % n2];
      if (getIntersection(a, b, c, d)) {
        return true;
      }
    }
  }

  if (n1 > 0 && n2 > 0) {
    if (pointInPolygon(poly1[0], poly2) || pointInPolygon(poly2[0], poly1)) {
      return true;
    }
  }

  return false;
}

/**
 * Ray-casting point-in-polygon check.
 */
export function pointInPolygon(point, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Creates an offscreen canvas of `width x height` if supported by the runtime
 * (returns null safely in headless Node test environments without DOM canvas).
 */
function createBufferCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    if (c && typeof c.getContext === 'function') {
      c.width = width;
      c.height = height;
      return c;
    }
  }
  return null;
}

/**
 * Pre-renders a soft circular radial glow sprite once at startup so Night Mode
 * streetlamps and brake lights can be blitted via `drawImage()` with zero `shadowBlur`.
 */
export function createRadialGlowSprite(size, stops) {
  const buf = createBufferCanvas(size, size);
  if (!buf) return null;
  const gCtx = buf.getContext('2d');
  if (!gCtx || typeof gCtx.createRadialGradient !== 'function') return null;

  const half = size * 0.5;
  const grad = gCtx.createRadialGradient(half, half, 0, half, half, half);
  for (let i = 0; i < stops.length; i++) {
    grad.addColorStop(stops[i][0], stops[i][1]);
  }
  gCtx.fillStyle = grad;
  gCtx.fillRect(0, 0, size, size);
  return buf;
}

/**
 * Pre-renders a dual-beam tapered forward headlight cone sprite once at startup
 * (`width x length` px, car bumper at bottom edge y = length, beams projecting toward y = 0).
 */
export function createHeadlightBeamSprite({
  width = 96,
  length = 132,
  beamSpacing = 16,
  nearColor = 'rgba(240, 249, 255, 0.42)',
  midColor = 'rgba(186, 230, 253, 0.16)',
  farColor = 'rgba(56, 189, 248, 0)'
} = {}) {
  const buf = createBufferCanvas(width, length);
  if (!buf) return null;
  const gCtx = buf.getContext('2d');
  if (!gCtx || typeof gCtx.createLinearGradient !== 'function') return null;

  const cx = width * 0.5;
  const grad = gCtx.createLinearGradient(cx, length, cx, 0);
  grad.addColorStop(0, nearColor);
  grad.addColorStop(0.45, midColor);
  grad.addColorStop(1, farColor);

  gCtx.fillStyle = grad;

  // Left and right overlapping tapered light cones
  const offsets = [-beamSpacing * 0.5, beamSpacing * 0.5];
  for (let i = 0; i < offsets.length; i++) {
    const bx = cx + offsets[i];
    gCtx.beginPath();
    gCtx.moveTo(bx - 3.2, length);
    gCtx.lineTo(bx - width * 0.34, 0);
    gCtx.lineTo(bx + width * 0.34, 0);
    gCtx.lineTo(bx + 3.2, length);
    gCtx.closePath();
    gCtx.fill();
  }

  return buf;
}
