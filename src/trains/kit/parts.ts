import * as THREE from 'three';
import { bias, box, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';

/** The 423's passenger doors: total width (two leaves) and each leaf's window width. */
export const S423_DOOR = { w: 1.56, paneW: 0.42, r: 0.06 /* corner radius */ };
/** How much shorter the electric locos' buffers and draw hook are than the steam locos' (mounted on the foot of the nose). */
export const ELECTRIC_BUFFER_SHORTEN = 0.15;
/** Gap between carriage bodies, bridged by the gangways. */
export const CARRIAGE_GAP = 0.4;
/**
 * A carriage's front buffers stick out at most this far from its end: enough to
 * meet the locomotive's on the straight. They're sprung: they extend only as far as
 * the vehicle ahead allows, so on a curve the inside ones compress (see placeTrain).
 */
export const BUFFER_REACH = 0.472;
/** Its rear buffers stick out half the gap between carriages, meeting the next carriage's front ones. */
export const REAR_BUFFER_REACH = CARRIAGE_GAP / 2;
/** Draw hooks stick out this far from the ends; the screw coupling spans between them. */
export const HOOK_REACH = 0.12; // the hook's tip stays behind the buffer faces
/** Carriages' hooks are shorter, to fit the smaller gap between them. */
export const CARRIAGE_HOOK_REACH = 0.13;
export const COUPLING_Y = 1.558;

/** Full width of the carriages. */
export const TRAIN_WIDTH = 2.9;

/**
 * A row of windows filling a to b exactly: as many of about `target` wide as fit, `pillar` apart;
 * none if the gap is shorter than minSpan. Each pane's middle and width.
 */
export function fillWindows(a: number, b: number, target: number, pillar: number, minSpan = 0.6): { x: number; w: number }[] {
  const span = b - a;
  if (span < minSpan) return [];
  const n = Math.max(1, Math.round((span + pillar) / (target + pillar)));
  const w = (span - (n - 1) * pillar) / n;
  return Array.from({ length: n }, (_, i) => ({ x: a + w / 2 + i * (w + pillar), w }));
}

/** The wall either side of each door, from start to end: the doors doorW wide, the gaps kept `gap` clear of them. */
export function doorSpans(start: number, doors: number[], doorW: number, gap: number, end: number): [number, number][] {
  const edges = [start, ...doors.flatMap((x) => [x - doorW / 2 - gap, x + doorW / 2 + gap]), end];
  return Array.from({ length: edges.length / 2 }, (_, i) => [edges[2 * i], edges[2 * i + 1]]);
}

/**
 * A polygon with its corners rounded off to radius r (less where its sides are short): each corner
 * cut back along its two edges as far as a circle of radius r touches them, joined by a curve
 * through the corner (as roundedRect's).
 */
export function roundedPolygon(pts: THREE.Vector2[], r: number): THREE.Shape {
  const n = pts.length;
  const cuts = pts.map((p, i) => {
    const a = pts[(i + n - 1) % n].clone().sub(p);
    const b = pts[(i + 1) % n].clone().sub(p);
    const angle = Math.acos(Math.max(-1, Math.min(1, a.dot(b) / (a.length() * b.length()))));
    const d = Math.min(r / Math.tan(angle / 2), a.length() / 2, b.length() / 2);
    return [p.clone().addScaledVector(a.normalize(), d), p.clone().addScaledVector(b.normalize(), d)];
  });
  const s = new THREE.Shape();
  s.moveTo(cuts[0][1].x, cuts[0][1].y);
  for (let k = 1; k <= n; k++) {
    const i = k % n;
    s.lineTo(cuts[i][0].x, cuts[i][0].y);
    s.quadraticCurveTo(pts[i].x, pts[i].y, cuts[i][1].x, cuts[i][1].y);
  }
  return s;
}

/** A flat rounded rectangle centred on the origin, facing +z: each corner `segments` steps round. */
export function roundedRectGeo(w: number, h: number, r: number, segments = 6): THREE.ShapeGeometry {
  return new THREE.ShapeGeometry(roundedRect(w, h, r) as THREE.Shape, segments);
}

/** Rounded rectangle centred on the origin. */
export function roundedRect(w: number, h: number, r: number, path: THREE.Path = new THREE.Shape()): THREE.Path {
  const x = -w / 2;
  const y = -h / 2;
  path.moveTo(x + r, y);
  path.lineTo(x + w - r, y);
  path.quadraticCurveTo(x + w, y, x + w, y + r);
  path.lineTo(x + w, y + h - r);
  path.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  path.lineTo(x + r, y + h);
  path.quadraticCurveTo(x, y + h, x, y + h - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
  return path;
}
/** Bottom edge of the coaches' body sides: the wheel arches, just above the 0.92 m wheels. */
export const BODY_BOTTOM = 1.394;
export const SKIRT = {
  top: BODY_BOTTOM,
  bottom: RAIL_TOP + 0.43, // middle panel, between the bogies
  endBottom: RAIL_TOP + 0.58, // end panels, a little below the doors
  lean: 0.5,
};

/**
 * Seen from above, the noses' corners are rounded by the roof's own arch, all the way
 * down: at position u across (−1 to 1) the surface is set back by rise·(1 − √(1−u²)).
 */
export const archRound = (u: number) => 1 - Math.sqrt(Math.max(0, 1 - u * u));
/** Rounding in plan by a quarter circle at each corner, a fraction k of the half-width across (and as deep), flat between. */
export const cornerArcs = (k: number) => (u: number) => {
  const a = Math.abs(u) - (1 - k);
  return a <= 0 ? 0 : 1 - Math.sqrt(Math.max(0, 1 - (a / k) ** 2));
};
/**
 * A roof arching across the car, along x: a half-cylinder len long, halfW across, flattened to rise
 * (or shaped to section: height as a fraction of rise at u across). As a stripe along its crown
 * instead: just the shell, out to ±u across, `out` clear of the roof all round. Its ends at a cab
 * (front: +x, rear: −x) follow the nose's rounded top, `setback` far back in the middle (see curveRoofEnd).
 */
export function archedRoof(
  len: number,
  halfW: number,
  rise: number,
  o: { segments?: number; section?: (u: number) => number; stripe?: { u: number; out: number }; front?: boolean; rear?: boolean; setback?: number; round?: (u: number) => number } = {},
): THREE.BufferGeometry {
  const { segments = 48, section, stripe, front = false, rear = false, setback = rise, round } = o;
  const out = stripe?.out ?? 0;
  const r = halfW + out;
  const th0 = stripe ? Math.acos(stripe.u) : 0;
  const geo = new THREE.CylinderGeometry(r, r, len, segments, 1, !!stripe, th0, Math.PI - 2 * th0)
    .rotateZ(Math.PI / 2)
    .scale(1, (rise + out) / r, 1);
  if (section) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 1e-6) pos.setY(i, rise * section(pos.getZ(i) / halfW));
    geo.computeVertexNormals();
  }
  if (front) curveRoofEnd(geo, len / 2, -1, halfW, setback, false, round);
  if (rear) curveRoofEnd(geo, -len / 2, 1, halfW, setback, false, round);
  return geo;
}

/** Shift the vertices at one end of a roof arch (local x = endX) back by the same rounding, so its end follows the nose. */
export function curveRoofEnd(geo: THREE.BufferGeometry, endX: number, back: number, halfW: number, rise: number, fromCorners = false, round: (u: number) => number = archRound): void {
  // fromCorners: the end stays put at the corners and is shifted in the middle instead
  // round: how far back the nose's top is rounded at u across (as a fraction of rise)
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(pos.getX(i) - endX) > 1e-3) continue;
    const r = round(pos.getZ(i) / halfW);
    pos.setX(i, pos.getX(i) + back * rise * (fromCorners ? 1 - r : r));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * Lamp materials: lit, or off (dim, so they still read as lamps); tagged with their kind (see setEndLamps).
 * Lit, far brighter than any lit surface (as a lamp is), so fog dims them only once it's thick
 * enough to hide them, rather than greying them as it greys the white paint round them. Biased as far
 * forward as the decals they sit on (rings, panels: up to bias(4)), so seen from afar, where a decal's
 * bias pulls it forward by more than a lamp stands proud, the decal doesn't cover the lamp.
 */
export const lampMaterial = (kind: 'white' | 'red', lit: boolean, dual = false) => {
  const m =
    kind === 'white'
      ? mat(lit ? 0xfff6d8 : 0x3a3936, { emissive: 0xfff0c0, emissiveIntensity: lit ? 12 : 0.12, ...bias(4) })
      : mat(lit ? 0xb5121b : 0x2a0c0e, { emissive: 0x5a0000, emissiveIntensity: lit ? 8 : 0.08, ...bias(4) });
  m.userData.lamp = kind;
  m.userData.dual = dual;
  return m;
};
/** One lamp that's either: a headlight (lit white) at the front of the train, a tail lamp (lit red) at its back, else white and off. */
export const dualLampMaterial = (front: boolean, rear: boolean) => (rear ? lampMaterial('red', true, true) : lampMaterial('white', front, true));

/** A round lamp sitting on a curved surface: a short disc at p, facing along normal n, lifted clear of it. */
export function lampOn(g: THREE.Group, p: THREE.Vector3, n: THREE.Vector3, r: number, material: THREE.Material): void {
  const geo = new THREE.CylinderGeometry(r, r, 0.05, 20)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.clone().normalize()));
  const at = p.clone().addScaledVector(n.clone().normalize(), 0.03); // proud of the surface (it curves away under the lamp)
  const m = mesh(geo, material, at.x, at.y, at.z);
  m.castShadow = false;
  g.add(m);
}

/** An unused screw coupling hanging down from a draw hook's tip at (x, COUPLING_Y), as at the front of a train. */
export function addHangingCoupling(g: THREE.Group, tipX: number, dir: number): void {
  const iron = mat(0x2a2d31, { metalness: 0.4, roughness: 0.6 });
  const drop = 0.34;
  for (const dz of [-0.072, 0.072]) {
    const link = box(0.041, drop, 0.051, iron, tipX - dir * 0.03, COUPLING_Y - drop / 2, dz);
    link.rotation.z = dir * 0.12; // swinging back slightly under the buffer beam
    g.add(link);
  }
  g.add(mesh(new THREE.CylinderGeometry(0.057, 0.057, 0.164, 12), iron, tipX - dir * 0.05, COUPLING_Y - drop * 0.55, 0)); // turnbuckle
}

/**
 * Snowplough: two blades meeting in the middle in a V (its point forwards, in line
 * with the foot of the nose), leaning back, from top down to just above the rails.
 */
export function addSnowplough(g: THREE.Group, frontX: number, dir: number, top: number, width: number, material: THREE.Material): void {
  const bottom = RAIL_TOP + 0.12;
  const h = top - bottom;
  const lean = h * 0.35; // how far the top edge is set back
  const sweep = (width / 2) * 0.33; // how far the sides are set back from the point
  const x = (back: number) => frontX - dir * back;
  const pos: number[] = [];
  for (const side of [-1, 1]) {
    const z = (side * width) / 2;
    const cb = [x(0), bottom, 0];
    const ct = [x(lean), top, 0];
    const sb = [x(sweep), bottom, z];
    const st = [x(sweep + lean), top, z];
    pos.push(...cb, ...sb, ...ct, ...ct, ...sb, ...st);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const m = material as THREE.MeshStandardMaterial;
  const plough = mesh(geo, new THREE.MeshStandardMaterial({ color: m.color, roughness: m.roughness, side: THREE.DoubleSide }));
  plough.castShadow = false; // double-sided: casting would make it shade itself in stripes (shadow acne)
  g.add(plough);
}

/**
 * (ICE 2) The skirt's cross-section, for its end plates: from the body's bottom (top) across
 * its width (half-width hw), each side curving in on a quarter circle of radius rr down to
 * the level underside. In (z across, height) coordinates, laid on the plane x = 0.
 */
export function iceSkirtSection(hw: number, top: number, rr: number): THREE.BufferGeometry {
  const sh = new THREE.Shape();
  sh.moveTo(-hw, top);
  sh.lineTo(hw, top);
  for (let k = 1; k <= 10; k++) {
    const th = (k / 10) * (Math.PI / 2);
    sh.lineTo(hw - rr * (1 - Math.cos(th)), top - rr * Math.sin(th));
  }
  sh.lineTo(-(hw - rr), top - rr);
  for (let k = 9; k >= 0; k--) {
    const th = (k / 10) * (Math.PI / 2);
    sh.lineTo(-(hw - rr * (1 - Math.cos(th))), top - rr * Math.sin(th));
  }
  return new THREE.ShapeGeometry(sh).rotateY(Math.PI / 2);
}
