export interface CursorPose {
  x: number;
  y: number;
  rotationDeg: number;
  scale: number;
  pressed?: boolean;
  opacity?: number;
}

export interface CursorFrame {
  width: number;
  height: number;
  rgba: Uint8Array;
  hotspotX: number;
  hotspotY: number;
}

export interface DisplayOverlayFrame {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface DisplayOverlayOptions {
  accent?: readonly [number, number, number];
  borderWidth?: number;
  borderColor?: readonly [number, number, number];
  borderAlpha?: number;
  bannerWidth?: number;
  bannerHeight?: number;
  bannerMargin?: number;
  bannerColor?: readonly [number, number, number];
  bannerAlpha?: number;
  bannerRadius?: number;
}

type RGB = readonly [number, number, number];
type Polygon = readonly (readonly [number, number])[];

const DEFAULT_ACCENT: RGB = [52, 132, 255];
const DEFAULT_OUTLINE: RGB = [18, 22, 30];
const NORMAL_BODY_TOP: RGB = [252, 253, 255];
const NORMAL_BODY_BOTTOM: RGB = [186, 195, 207];
const PRESSED_BODY_TOP: RGB = [95, 175, 255];
const PRESSED_BODY_BOTTOM: RGB = [28, 105, 235];
const PRESSED_OUTLINE: RGB = [10, 45, 120];

const CURSOR_POLYGON: Polygon = [
  [0, 0],
  [0, 1.0],
  [0.27, 0.72],
  [0.43, 0.99],
  [0.57, 0.93],
  [0.41, 0.65],
  [0.68, 0.65],
];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function lerpColor(a: RGB, b: RGB, t: number): RGB {
  const u = clamp(t, 0, 1);
  return [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u,
    a[2] + (b[2] - a[2]) * u,
  ];
}

function blendPixel(
  rgba: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  color: RGB,
  alpha: number,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const srcA = clamp(alpha, 0, 1);
  if (srcA <= 0) return;
  const index = (y * width + x) * 4;
  const dstA = rgba[index + 3]! / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  const dstWeight = dstA * (1 - srcA);
  for (let c = 0; c < 3; c++) {
    const dst = rgba[index + c]!;
    const src = color[c]!;
    const out = (src * srcA + dst * dstWeight) / outA;
    rgba[index + c] = Math.round(clamp(out, 0, 255));
  }
  rgba[index + 3] = Math.round(clamp(outA * 255, 0, 255));
}

function pointInPolygon(x: number, y: number, polygon: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const xi = a[0];
    const yi = a[1];
    const xj = b[0];
    const yj = b[1];
    const crosses = yi > y !== yj > y;
    if (crosses && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function distanceToPolygonEdge(x: number, y: number, polygon: Polygon): number {
  let min = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const d = distanceToSegment(x, y, a[0], a[1], b[0], b[1]);
    if (d < min) min = d;
  }
  return min;
}

function roundedRectSdf(
  px: number,
  py: number,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  radius: number,
): number {
  const r = Math.min(radius, halfW, halfH);
  const qx = Math.abs(px - cx) - halfW + r;
  const qy = Math.abs(py - cy) - halfH + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}

/**
 * Render the artificial cursor sprite into a deterministic square RGBA frame.
 * The hotspot is the arrow tip at the frame center; the pose positions the
 * sprite when blitted to the desktop. `pose.x`/`pose.y` are desktop coords and
 * intentionally do not offset pixels inside the sprite frame.
 */
export function renderCursorFrame(pose: CursorPose, size = 96): CursorFrame {
  const dim = Math.max(1, Math.round(Number.isFinite(size) ? size : 96));
  const rgba = new Uint8Array(dim * dim * 4);
  const hotspotX = dim / 2;
  const hotspotY = dim / 2;
  const rotationDeg = Number.isFinite(pose.rotationDeg) ? pose.rotationDeg : 0;
  const radians = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const scale = Math.max(0.05, Number.isFinite(pose.scale) ? pose.scale : 1);
  const opacity = clamp(pose.opacity ?? 1, 0, 1);
  const pressed = pose.pressed === true;
  const geomScale = dim * 0.36;
  const fogCore = dim * 0.22;
  const fogOuter = dim * 0.4;
  const haloColor: RGB = pressed ? [52, 138, 255] : [120, 172, 255];
  const bodyTop = pressed ? PRESSED_BODY_TOP : NORMAL_BODY_TOP;
  const bodyBottom = pressed ? PRESSED_BODY_BOTTOM : NORMAL_BODY_BOTTOM;
  const outline = pressed ? PRESSED_OUTLINE : DEFAULT_OUTLINE;

  for (let py = 0; py < dim; py++) {
    for (let px = 0; px < dim; px++) {
      const dx = px + 0.5 - hotspotX;
      const dy = py + 0.5 - hotspotY;
      const dist = Math.hypot(dx, dy);

      // Radial fog/glow halo beneath the arrow.
      const fog =
        0.42 * Math.exp(-(dist * dist) / (fogCore * fogCore)) +
        0.12 * Math.exp(-(dist * dist) / (fogOuter * fogOuter));
      const haloAlpha = opacity * fog;
      if (haloAlpha > 0.002) {
        blendPixel(rgba, dim, dim, px, py, haloColor, haloAlpha);
      }

      // Inverse transform into sprite-local coordinates around the hotspot.
      const localX = (cos * dx + sin * dy) / scale;
      const localY = (-sin * dx + cos * dy) / scale;
      const ux = localX / geomScale;
      const uy = localY / geomScale;

      if (ux < -0.2 || ux > 0.85 || uy < -0.2 || uy > 1.75) continue;
      const inside = pointInPolygon(ux, uy, CURSOR_POLYGON);
      const edgeDist = distanceToPolygonEdge(ux, uy, CURSOR_POLYGON);
      const isOutline = edgeDist <= 0.065;
      if (!inside && !isOutline) continue;

      if (isOutline) {
        blendPixel(rgba, dim, dim, px, py, outline, opacity);
      } else {
        const shade = clamp(ux * 0.35 + uy * 0.55, 0, 1);
        blendPixel(rgba, dim, dim, px, py, lerpColor(bodyTop, bodyBottom, shade), opacity);
      }
    }
  }

  return { width: dim, height: dim, rgba, hotspotX, hotspotY };
}

/**
 * Render the display overlay (accent border + top banner pill shape) without
 * font rendering, suitable for a deterministic RGBA blit.
 */
export function renderDisplayOverlayFrame(
  width: number,
  height: number,
  options: DisplayOverlayOptions = {},
): DisplayOverlayFrame {
  const w = Math.max(0, Math.floor(Number.isFinite(width) ? width : 0));
  const h = Math.max(0, Math.floor(Number.isFinite(height) ? height : 0));
  const rgba = new Uint8Array(w * h * 4);
  if (w === 0 || h === 0) return { width: w, height: h, rgba };

  const accent = options.accent ?? DEFAULT_ACCENT;
  const borderColor = options.borderColor ?? accent;
  const borderWidth = Math.max(0, options.borderWidth ?? 3);
  const borderAlpha = clamp(options.borderAlpha ?? 0.92, 0, 1);
  const bannerColor = options.bannerColor ?? [18, 22, 30];
  const bannerAlpha = clamp(options.bannerAlpha ?? 0.82, 0, 1);
  const margin = Math.max(0, options.bannerMargin ?? 10);
  const bannerH = Math.max(0, Math.min(h, options.bannerHeight ?? Math.min(34, h)));
  const rawBannerW = options.bannerWidth ?? Math.min(360, w);
  const bannerW = Math.max(0, Math.min(w, rawBannerW));
  const bannerRadius = options.bannerRadius ?? bannerH / 2;
  const bannerLeft = (w - bannerW) / 2;
  const bannerTop = Math.min(margin, Math.max(0, h - bannerH));
  const bannerCx = bannerLeft + bannerW / 2;
  const bannerCy = bannerTop + bannerH / 2;

  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const cx = px + 0.5;
      const cy = py + 0.5;

      if (bannerW > 0 && bannerH > 0) {
        const sdf = roundedRectSdf(
          cx,
          cy,
          bannerCx,
          bannerCy,
          bannerW / 2,
          bannerH / 2,
          bannerRadius,
        );
        if (sdf <= 0) {
          blendPixel(rgba, w, h, px, py, bannerColor, bannerAlpha);
        }
        if (Math.abs(sdf) <= 0.75) {
          blendPixel(rgba, w, h, px, py, accent, borderAlpha * 0.85);
        }
      }

      if (borderWidth > 0) {
        const edgeDist = Math.min(cx, cy, w - cx, h - cy);
        if (edgeDist <= borderWidth) {
          blendPixel(rgba, w, h, px, py, borderColor, borderAlpha);
        }
      }
    }
  }

  return { width: w, height: h, rgba };
}
