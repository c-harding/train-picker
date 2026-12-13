import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { bias, disposeTree, mat, mesh } from '../../util';
import { stock } from '../../stock';
import { DB_RED } from '../liveries';
import { roundedRect, roundedRectGeo } from './parts';
import { DOT_CAP, DOT_DESCENT, dotGlyph } from './dotFont';

/**
 * Branding (the logo, the lettering) under g in a group of its own, built by `build` from the
 * stock's branding now, and again by rebrand whenever that changes, the vehicle round it left as
 * it is. `build` reads the branding itself, and adds only to the group it's given.
 */
export function branded(g: THREE.Object3D, build: (b: THREE.Group) => void): THREE.Group {
  const b = new THREE.Group();
  b.userData.brand = build;
  g.add(b);
  build(b);
  return b;
}

/** Rebuilds every branded group under root (but those inside another, rebuilt with it) for the stock's branding now. */
export function rebrand(root: THREE.Object3D): void {
  const groups: THREE.Object3D[] = [];
  const inside = new Set<THREE.Object3D>();
  root.traverse((o) => {
    if (inside.has(o)) return;
    if (o.userData.brand) {
      groups.push(o);
      o.traverse((q) => inside.add(q));
    }
  });
  // (what the rest of the vehicle uses too stays)
  const keep = new Set<unknown>();
  root.traverse((o) => {
    if (inside.has(o) || !(o instanceof THREE.Mesh)) return;
    keep.add(o.geometry);
    for (const m of [o.material].flat()) keep.add(m);
  });
  for (const b of groups) {
    for (const o of [...b.children]) {
      b.remove(o);
      disposeTree(o, keep);
    }
    (b.userData.brand as (b: THREE.Object3D) => void)(b);
  }
}

/** Lettering (geo) on both sides of a vehicle at (x, y), side * z out, each reading correctly from its side. */
export function addSideLetters(g: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, mirror = false): void {
  // (mirror: on the far side end for end, at −x)
  for (const side of [1, -1]) {
    const mm = mesh(geo, m, mirror && side < 0 ? -x : x, y, side * z);
    mm.rotation.y = side > 0 ? 0 : Math.PI;
    g.add(mm);
  }
}

/**
 * A dot-matrix (LED) destination display's text: `text` in its bitmap font (see dotFont), the
 * capitals `cap` high, on a grid of dots, those of the letters lit in `color`, the rest dark, half a
 * dot's border round them. Too long for `maxW`, set smaller to fit (as a display would choose a
 * smaller font). The grid as wide as the display (`fill`, at least the text's), the text centred on
 * it. A flat piece facing +z, the capitals centred on its origin; null with no text.
 * - bg, off: its ground and its unlit dots (a flip-dot or backlit plate: black on white)
 * - glow: how bright it shines of itself (an LED display's lit dots, a backlit plate's all of it)
 * - bold: the lit dots' width, as a share of the dots' spacing (dark dots on a pale ground: drawn near
 *   touching, so from a distance the letters read as solid strokes rather than fading to grey)
 */
export function dotMatrix(text: string, o: { cap: number; maxW: number; color: number; fill?: number; bg?: number; off?: number; glow?: number; bold?: number }): THREE.Mesh | null {
  if (!text.trim()) return null;
  const glyphs = [...text].map(dotGlyph);
  const rows = DOT_CAP + DOT_DESCENT;
  // (a dot's gap between letters)
  const cols = glyphs.reduce((n, gl) => n + gl[0].length, 0) + glyphs.length - 1;
  const pitch = Math.min(o.cap / DOT_CAP, o.maxW / (cols + 1));
  // (the grid's columns, the text's first: as many either side, the odd one after)
  const all = Math.max(cols, Math.floor((o.fill ?? 0) / pitch) - 1);
  const first = Math.floor((all - cols) / 2);
  // (the dots drawn PX to a dot)
  const PX = 16;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [(all + 1) * PX, (rows + 1) * PX];
  const cg = canvas.getContext('2d')!;
  const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  cg.fillStyle = o.bg !== undefined ? hex(o.bg) : '#0d0e0f';
  cg.fillRect(0, 0, canvas.width, canvas.height);
  const dot = (k: number, r: number, style: string, w = 0.72) => {
    cg.fillStyle = style;
    cg.beginPath();
    cg.arc((k + 1) * PX, (r + 1) * PX, (PX * w) / 2, 0, 2 * Math.PI);
    cg.fill();
  };
  // Every dot unlit, then the letters' lit over them
  for (let r = 0; r < rows; r++) for (let k = 0; k < all; k++) dot(k, r, o.off !== undefined ? hex(o.off) : '#26221c');
  let k0 = first;
  for (const gl of glyphs) {
    for (let r = 0; r < rows; r++) for (let k = 0; k < gl[0].length; k++) if (gl[r][k]) dot(k0 + k, r, hex(o.color), o.bold);
    k0 += gl[0].length + 1;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: o.glow ?? 0.5, roughness: 0.4, ...bias(8) });
  // (the capitals' middle DOT_CAP / 2 + ½ down from its top, its middle (rows + 1) / 2)
  const piece = mesh(new THREE.PlaneGeometry((all + 1) * pitch, (rows + 1) * pitch).translate(0, ((DOT_CAP + 1) / 2 - (rows + 1) / 2) * pitch, 0), m);
  piece.castShadow = false;
  return piece;
}

/** The lettering centred in the span a..b on both sides, centred on height mid; shrunk to fit, left off below minCap. */
export function addFittedLetters(g: THREE.Object3D, a: number, b: number, o: { cap: number; minCap: number; tracking: number; mid: number; z: number; m: THREE.Material }, mirror = false): void {
  branded(g, (bg) => {
    const geo = letterGeometry(letterFont(), stock.lettering, { capHeight: o.cap, depth: 0.004, tracking: o.tracking, maxWidth: Infinity });
    if (!geo) return;
    geo.computeBoundingBox();
    const fit = Math.min(1, (b - a) / (geo.boundingBox!.max.x - geo.boundingBox!.min.x));
    if (o.cap * fit < o.minCap) return geo.dispose();
    if (fit < 1) geo.scale(fit, fit, 1);
    addSideLetters(bg, geo, o.m, (a + b) / 2, o.mid - (o.cap * fit) / 2, o.z, mirror);
  });
}

/** The emblem on both side tanks, centred at (x, y) on faces at z = ±face. */
export function addLocoEmblem(g: THREE.Group, x: number, y: number, face: number): void {
  for (const side of [1, -1]) {
    // On each side, reading correctly from that side
    addEmblemAt(g, new THREE.Vector3(x, y, side * face), new THREE.Vector3(0, 0, side));
  }
}

/** The emblem's capitals' height, the gap between them and its outline, and the outline's thickness (at scale 1). */
const EMBLEM = { cap: 0.451, pad: 0.072, stroke: 0.072 };
/** The emblem's height, outline and all, at scale 1. */
export const EMBLEM_H = EMBLEM.cap + 2 * (EMBLEM.pad + EMBLEM.stroke);
/** The emblem (stock.emblem in a rounded-rectangle outline) at p, facing along n (upright, so it reads level). */
export function addEmblemAt(g: THREE.Group, p: THREE.Vector3, n: THREE.Vector3, scale = 1, color = 0xf3ecd2): void {
  branded(g, (b) => emblemAt(b, p, n, scale, color));
}
function emblemAt(g: THREE.Group, p: THREE.Vector3, n: THREE.Vector3, scale: number, color: number): void {
  const white = mat(color, { roughness: 0.5 }); // default: the carriage lettering's cream-white
  const { cap, pad, stroke } = EMBLEM;
  // No width limit here: the fitting below handles it
  const text = letterGeometry(letterFont(), stock.emblem, { capHeight: cap, depth: 0.004, tracking: 0.12, maxWidth: 1e9 });
  if (!text) return;
  text.computeBoundingBox();
  const tb0 = text.boundingBox!;
  // The frame keeps one height (capitals plus padding): letters reaching beyond it (umlaut dots,
  // a J's tail) shrink the text to fit, as does a word wider than MAX_TEXT_W
  const MAX_TEXT_W = 1.64;
  const fit = Math.min(1, cap / (tb0.max.y - tb0.min.y), MAX_TEXT_W / (tb0.max.x - tb0.min.x));
  text.scale(fit, fit, 1);
  text.computeBoundingBox();
  const tb = text.boundingBox!;
  const innerW = tb.max.x - tb.min.x + 2 * pad;
  const innerH = cap + 2 * pad;
  const textY = -(tb.min.y + tb.max.y) / 2; // centred in the frame
  const outer = roundedRect(innerW + 2 * stroke, innerH + 2 * stroke, 0.144) as THREE.Shape;
  outer.holes.push(roundedRect(innerW, innerH, 0.082, new THREE.Path()));
  const frame = new THREE.ExtrudeGeometry(outer, { depth: 0.004, bevelEnabled: false, curveSegments: 8 }); // flat on the surface
  const e = new THREE.Group();
  e.add(mesh(frame, white));
  e.add(mesh(text, white, 0, textY, 0));
  e.scale.setScalar(scale);
  e.position.copy(p);
  e.lookAt(p.clone().add(n)); // local +z (the emblem's front) along n
  g.add(e);
}

/** The logo in DB's style: the emblem's text in red in a red-outlined white rounded rectangle, at p facing n, height h (none with no text). */
export function addDbLogo(g: THREE.Group, p: THREE.Vector3, n: THREE.Vector3, h: number, maxW: number, reversed = false, ink = 0xffffff): void {
  branded(g, (b) => dbLogo(b, p, n, h, stock.emblem, maxW, reversed, ink));
}
/** addDbLogo's logo, with `label` for its text, not branded (for a caller that brands it itself); reversed, in `ink` alone. */
export function dbLogo(g: THREE.Group, p: THREE.Vector3, n: THREE.Vector3, h: number, label: string, maxW: number, reversed = false, ink = 0xffffff): void {
  if (!label) return;
  const red = mat(DB_RED, { roughness: 0.45, side: THREE.DoubleSide });
  const white = mat(reversed ? ink : 0xffffff, { roughness: 0.5, side: THREE.DoubleSide });
  // Orientation from the normal directly: local +z along n, local +y as upright as possible
  const zAxis = n.clone().normalize();
  const xAxis = new THREE.Vector3(0, 1, 0).cross(zAxis).normalize();
  const yAxis = zAxis.clone().cross(xAxis);
  const e = new THREE.Group();
  e.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));
  e.position.copy(p);
  g.add(e);
  // The plate keeps its height and grows with the text (at least DB-logo proportions);
  // past maxW the text is squeezed to fit instead
  const pad = h * 0.22;
  const text = letterGeometry(letterFont(), label, { capHeight: h * 0.6, depth: 0.003, tracking: 0.02, maxWidth: maxW - 2 * pad });
  if (!text) return;
  text.computeBoundingBox();
  const tb = text.boundingBox!;
  const w = THREE.MathUtils.clamp(tb.max.x - tb.min.x + 2 * pad, h * 1.45, maxW);
  // (reversed: the frame and the letters in the ink, nothing between them, the body showing through)
  if (reversed) {
    const frame = roundedRect(w, h, h * 0.18) as THREE.Shape;
    frame.holes.push(roundedRect(w - h * 0.14, h * 0.86, h * 0.12) as THREE.Path);
    e.add(mesh(new THREE.ShapeGeometry(frame, 8), white));
    e.add(mesh(text, white, 0, -(tb.min.y + tb.max.y) / 2, 0.006));
    return;
  }
  e.add(mesh(roundedRectGeo(w, h, h * 0.18, 8), red));
  e.add(mesh(roundedRectGeo(w - h * 0.14, h * 0.86, h * 0.12, 8), white, 0, 0, 0.006));
  e.add(mesh(text, red, 0, -(tb.min.y + tb.max.y) / 2, 0.012));
}
