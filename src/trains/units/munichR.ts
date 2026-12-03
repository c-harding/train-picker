import * as THREE from 'three';
import { box, flatOn, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CarSpec, DoorCar, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { lampMaterial, lampOn, roundedRect } from '../kit/parts';
import { addUnitPantograph } from '../kit/pantograph';
import { addDbLogo, dotMatrix } from '../kit/lettering';
import { EMU_SPECS, unitBody, unitRunningGear } from '../kit/units';
import { buildNose, type NoseCtx, noseDbLogo, type NoseFrame, type NoseType, roundedNosePanel, uprightOn } from '../kit/nose';

/**
 * Munich's R2.2 tram (the GT6N, modernised as the R2.2b): three sections, each on a bogie of its
 * own (1.85 m wheelbase), single-ended, its doors on its right only; 27.394 m over couplings
 * (estimates where marked). Heights above the rails; x from the front of each section.
 */
const R22 = {
  blue: 0x3d7ccf, black: 0x1a1c1e, skirt: 0x3a3e42, silver: 0xc8ccd0, roof: 0x9aa0a6, under: 0x2f3236, bellows: 0x45494d, glass: 0x5f7678, amber: 0xffa31a,
  /**
   * Measured off the drawing (side view, 0.0396 m/px: its 27.394 m over 691 px; heights from the
   * rails at y = 139, the floor's 0.36 m at the doors' foot): each section's length, nose tip or
   * gangway's middle to gangway's middle (227, 218.5 and 231.5 px), scaled so the whole is its length
   * over the bumpers (see rSections).
   */
  lengths: { front: 8.97, middle: 8.65, rear: 9.17 },
  /** Its bogies' wheelbase (MVG). */
  wheelbase: 1.85,
  /** The floor (MVG), the windows (bottom, top: y 102.5 and 78.5), their black band's reach beyond them, the doors' top (y 74). */
  floor: 0.36, win: [1.45, 2.4], band: 0.06, doorTop: 2.57,
  /** How far the sides lean in by the eaves, upright up to the windows' bottom (an estimate: "a little"). */
  lean: 0.07,
  /** The silver stripes along the window band's edges, touching it: under its bottom (the windows' band) and over its top (the doors' tops): their width (photos, an estimate). */
  stripe: 0.1,
  /** A double door's width (frame: 39–40 px), the gap to things beside a door or window; the windows' width and the pillars between (37–38 px, 4 px). */
  door: 1.56, gap: 0.12, window: 1.48, pillar: 0.16,
  /** From a door's windows to the passenger window beside it (the driver's and rear windows aside). */
  toDoorWindow: 0.3,
  /** Each door leaf's window: its width (11–12 px), bottom and top (y 112 and 80). */
  leafWindow: { w: 0.46, y: [1.07, 2.34] },
  /**
   * The cab: its sides narrowing in a straight line from the front door's frame (`from` behind the
   * tip) to where the nose's rounding in plan takes over (its half-width there: the drawing's plan,
   * an estimate); the windscreen carried on round onto them to `screenRear` behind the tip, then
   * `toWindow` on the driver's window (the drawing's windscreen to 0.47 m: x 712; the driver's
   * window starting a little further back than its 0.51 m, x 711, so its border, reaching as far
   * ahead of it as below it, leaves a strip of blue to the windscreen's; ending at 1.35 m, x 690), and
   * from its end `toDoor` to the door's frame.
   */
  cab: { from: 1.4, tip: 0.95, screenRear: 0.45, toWindow: 0.13, toDoor: 0.09 },
  /** The rear end (single-ended, no cab, but shaped as the front, photos): narrowing from just behind its door's frame, its rear window wrapping round as far. */
  rear: { from: 1.4, screenRear: 0.45 },
  /** Each section's ends at a gangway: narrowing in a straight line over `len` (the drawing's side view: 6 px at 0.0396 m/px) to the gangway, to its half-width `hw` (its plan: 53 px across). */
  joint: { len: 0.24, hw: 1.05 },
  /** The bumpers at both ends: how far they stand out beyond the nose (7 px); from the body's bottom up to halfway between the floor and the windows' black border's bottom (see makeRCar). */
  bumper: { out: 0.28 },
  /**
   * Each kind of section's doors (on its right), their middles from its front (x 668, 539.5; 325;
   * 103.5): the front section two, a middle one (and the rear) one each, towards their rear.
   */
  doors: { front: [2.22, 7.31], middle: [6.83], rear: [6.95] },
  /** The destination displays' capitals' height (dot matrix: see dotMatrix). */
  destCap: 0.085,
  /** The side destination displays (bottom, top), in the band between the windows' tops and the doors', over the window just behind the front section's first door and on the rear section. */
  dest: [2.42, 2.55],
  /** The pantograph's middle behind the front section's front (the drawing). */
  panto: 3.6,
  /**
   * The front (photos, estimates): upright up to `kink` (the windows' bottom, as the drawing has it; the windscreen's bottom level with them), then the windscreen raked back `rake` by
   * its top, rounding over onto the roof; its windscreen (bottom, top), the destination display
   * in its top (from `destBottom` up to the windscreen's top: halfway up it level with the sides'
   * top stripe's bottom, the doors' top 2.57, so the windscreen's top as far above that), its
   * lettering `destH` / 2 high; rounded in plan only at its corners (depth noseRound(), across the
   * outer `corner` of each half).
   */
  front: { kink: 1.45, rake: 0.32, screen: [1.45, 2 * 2.57 - 2.39], destBottom: 2.39, destH: 0.17, corner: 0.28, bow: 0.6 },
  /**
   * The lamps' housing in each front box, at both ends alike (see rLamps; measured off photos): its
   * share of the box's height, the gap between it and the box's inner side (a share of the box's
   * width), its corners' radius (of its height). Inside it, in its heights: the headlight (radius
   * `head`) at its inner end, as far from it as from its top and bottom; a `gap`; the indicator
   * (three LEDs one over another, `indicator` high, each `led` of as big as fits); as far again to
   * its outer end. At the rear, in the headlight's place, a tail light over a white light: their
   * radius, and how far apart their middles are.
   */
  lampBox: { h: 0.65, inner: 0.09, corner: 0.13, head: 0.4, gap: 0.12, indicator: 0.85, led: 0.8, rear: { r: 0.2, apart: 0.44 } },
};

/** The front boxes' outline (see rFront): its width. */
const BOX_LINE = 0.015;
/** The front boxes' top and bottom: the sides' lower silver stripe's bottom, the bumper's top. */
const boxSpan = () => [bumperTop(), R22.win[0] - R22.band - R22.stripe];
/** The bumpers' top: halfway between the floor and the windows' black border's bottom. */
const bumperTop = () => (R22.floor + R22.win[0] - R22.band) / 2;
/** Between the bumper and the windscreen's border (5 cm below its glass), in the middle: where the logo is centred. */
const frontMid = () => (bumperTop() + R22.front.screen[0] - 0.05) / 2;
/** A tram of n sections (default three: at least two): the front one with the cab and the pantograph, middle ones, the rear one (no cab behind: single-ended). */
function rSections(n: number, L: number): CarSpec[] {
  const k = Math.max(2, n);
  // (scaled to the length asked for, L each on average, over its bumpers: they stand out beyond its noses)
  const len = R22.lengths;
  const s = (k * L - 2 * R22.bumper.out) / (len.front + len.rear + (k - 2) * len.middle);
  return Array.from({ length: k }, (_, i) => ({
    len: (i === 0 ? len.front : i === k - 1 ? len.rear : len.middle) * s,
    cabFront: i === 0,
    // (the rear end shaped as a nose too, though it has no cab: see MUNICH_R.singleEnded)
    cabRear: i === k - 1,
    role: i === k - 1 ? 'tramRear' : undefined,
    pantoFront: i === 0 ? 'raised' : null,
    pantoRear: null,
  }));
}
/** Which kind of section a car is. */
const roleOf = (c: { cabFront: boolean; role?: string }): 'front' | 'middle' | 'rear' => (c.cabFront ? 'front' : c.role === 'tramRear' ? 'rear' : 'middle');

/** How many windows along a section's left (its side without doors) at its usual length: more or fewer as it's longer or shorter. */
const LEFT_WINDOWS = 4;
/** A section's doors (x along it, from its middle; on its right) and the windows filling the rest of each side. */
function rLayout(c: { len: number; cabFront: boolean; role?: string }): { doors: number[]; windows: (side: number) => { x: number; w: number }[] } {
  const [xa, xb] = unitBody(c as DoorCar);
  const scale = c.len / R22.lengths[roleOf(c)];
  const doors = R22.doors[roleOf(c)].map((d) => c.len / 2 - d * scale);
  // (each end: up to where its sides start narrowing, the window there drawn on them: see makeRCar)
  const front = c.cabFront ? c.len / 2 - R22.cab.from : xb - R22.gap;
  const back = (c as { cabRear?: boolean }).cabRear ? -c.len / 2 + R22.rear.from : xa + R22.gap;
  /** How far from a door's middle its leaves' windows reach (see makeRCar), and the windows beside it start: R22.toDoorWindow further. */
  const leafReach = R22.door / 2 - 0.04 - (R22.door - 0.11) / 4 + R22.leafWindow.w / 2;
  const besideDoor = leafReach + R22.toDoorWindow;
  /**
   * Windows between a and b (each a door's middle, if aDoor / bDoor, else an end): beside a door
   * starting R22.toDoorWindow from its windows, else the usual gap in; of their width, as many as
   * fit, from the door's side (between two doors, as many as fit, stretched to fill), centred with none.
   */
  const fill = (a: number, b: number, aDoor: boolean, bDoor: boolean) => {
    const [s0, s1] = [aDoor ? a + besideDoor : a + R22.gap, bDoor ? b - besideDoor : b - R22.gap];
    const span = s1 - s0;
    const step = R22.window + R22.pillar;
    if (aDoor && bDoor) {
      const n = Math.max(1, Math.round((span + R22.pillar) / step));
      const w = (span - (n - 1) * R22.pillar) / n;
      return w < 0.3 ? [] : Array.from({ length: n }, (_, i) => ({ x: s0 + w / 2 + i * (w + R22.pillar), w }));
    }
    const n = Math.floor((span + R22.pillar) / step);
    if (n < 1) return [];
    const run = n * R22.window + (n - 1) * R22.pillar;
    const x0 = aDoor ? s0 : bDoor ? s1 - run : (s0 + s1) / 2 - run / 2;
    return Array.from({ length: n }, (_, i) => ({ x: x0 + R22.window / 2 + i * step, w: R22.window }));
  };
  return {
    doors,
    windows: (side) => {
      // (on the left, no doors: four windows filling the section; the cab's extra one
      // on its narrowing side: see makeRCar)
      if (side < 0) {
        const span = front - back - 2 * R22.gap;
        // (as wide as a middle section's four at its usual length: as many of about that width as fit)
        const usual = (R22.lengths.middle - consist.dim.jointGap - 2 * R22.gap - (LEFT_WINDOWS - 1) * R22.pillar) / LEFT_WINDOWS;
        const n = Math.max(1, Math.round((span + R22.pillar) / (usual + R22.pillar)));
        const w = (span - (n - 1) * R22.pillar) / n;
        return Array.from({ length: n }, (_, i) => ({ x: back + R22.gap + w / 2 + i * (w + R22.pillar), w }));
      }
      const stops = [...doors].sort((u, v) => u - v);
      const out: { x: number; w: number }[] = [];
      let [at, atDoor] = [back, false];
      for (const d of stops) {
        out.push(...fill(at, d, atDoor, true));
        [at, atDoor] = [d, true];
      }
      out.push(...fill(at, front, atDoor, false));
      return out;
    },
  };
}

/** The roof's edges: rounded over by the roof's rise, the sides upright. */
const roofEdge = () => consist.dim.roofRise;
/** The body's half-width at height y: upright up to the windows' bottom, leaning in a little from there to the eaves. */
function rHalfWidth(y: number): number {
  const D = consist.dim;
  const hw = D.width / 2;
  const yk = RAIL_TOP + R22.win[0];
  if (y <= yk) return hw;
  const he = hw - R22.lean;
  if (y <= D.eaves) return hw - (R22.lean * (y - yk)) / (D.eaves - yk);
  // (above the eaves the roof's edges rounding over, as the body's section has them: see rSection)
  const R = roofEdge();
  const h = Math.min(y - D.eaves, R);
  return he - R + Math.sqrt(R * R - h * h);
}
/** The body's section: upright, leaning in above the windows' bottom (see rHalfWidth), the roof's edges rounded over. */
function rSection(): THREE.Shape {
  const D = consist.dim;
  const [hw, he, R, yk] = [D.width / 2, rHalfWidth(D.eaves), roofEdge(), RAIL_TOP + R22.win[0]];
  const s = new THREE.Shape();
  s.moveTo(-hw, D.bodyBottom);
  s.lineTo(hw, D.bodyBottom);
  s.lineTo(hw, yk);
  s.lineTo(he, D.eaves);
  s.absarc(he - R, D.eaves, R, 0, Math.PI / 2, false);
  s.lineTo(-he + R, D.eaves + R);
  s.absarc(-he + R, D.eaves, R, Math.PI / 2, Math.PI, false);
  s.lineTo(-hw, yk);
  s.closePath();
  return s;
}
/**
 * Where each end's rounded corners end and its flat narrowing sides begin: an upright line halfway
 * between the windscreen's border (wrapped round onto the corner) and the driver window's border behind it.
 */
const cornerEnd = () => R22.cab.screenRear + (R22.cab.toWindow - R22.band) / 2;
/** How deep the corners' rounding in plan is at height y: back to the upright line (see cornerEnd) from the profile there. */
const rPlanDepth = (y: number) => cornerEnd() - rSetback(y);
/** How far behind the tip the nose's profile is at height y (see rProfile: upright up to the kink, raked back above it). */
function rSetback(y: number): number {
  const D = consist.dim;
  const k = RAIL_TOP + R22.front.kink;
  if (y <= k) return 0;
  if (y <= D.eaves) return (R22.front.rake * (y - k)) / (D.eaves - k);
  // (rounding over onto the roof: see rProfile)
  const R = roofEdge();
  const h = Math.min(y - D.eaves, R);
  return R22.front.rake + R - Math.sqrt(R * R - h * h);
}
/** How narrow a section is s from its end at a gangway, against the full width (see R22.joint). */
function jointTaper(s: number): number {
  const hw = consist.dim.width / 2;
  const k = THREE.MathUtils.clamp(s / R22.joint.len, 0, 1);
  return (R22.joint.hw + (hw - R22.joint.hw) * k) / hw;
}
/** How narrow the cab's sides are, s behind its tip, against the full width (see R22.cab). */
function rTaper(s: number, from = R22.cab.from): number {
  const hw = consist.dim.width / 2;
  const sc = cornerEnd();
  const k = THREE.MathUtils.clamp((s - sc) / (from - sc), 0, 1);
  return (R22.cab.tip + (hw - R22.cab.tip) * k) / hw;
}

/** Height h above the rails. */
const yAt = (h: number) => RAIL_TOP + h;
/** A section as its parts are built on it: its group, materials, layout, ends and how its body narrows towards them. */
interface RCar {
  c: UnitCar;
  g: THREE.Group;
  onSide: ReturnType<typeof flatOn>;
  blue: THREE.Material;
  black: THREE.Material;
  silver: THREE.Material;
  glass: THREE.Material;
  skirt: THREE.Material;
  /** The body's ends (see unitBody). */
  xa: number;
  xb: number;
  L: ReturnType<typeof rLayout>;
  /** Its ends shaped as noses: the cab (+1) and the rear (−1): where each starts narrowing (see rTaper) and how far its glass wraps round. */
  ends: { e: number; from: number; screenRear: number }[];
  /** Where along the section its sides bend: where each end's narrowing starts. */
  kinks: number[];
  /** How narrow the body is at x along the section (towards either end: see rTaper). */
  narrowAt: (x: number) => number;
}

function makeRCar(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const onSide = flatOn(g, D.width / 2);
  const blue = mat(R22.blue, { roughness: 0.4 });
  const black = mat(R22.black, { roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const silver = mat(R22.silver, { roughness: 0.35, metalness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const glass = mat(R22.glass, { roughness: 0.15, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const skirt = mat(R22.skirt, { roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const [xa, xb] = unitBody(c);
  const ends = [...(c.cabFront ? [{ e: 1, ...R22.cab }] : []), ...(c.cabRear ? [{ e: -1, from: R22.rear.from, screenRear: R22.rear.screenRear }] : [])];
  /** Its ends at gangways (no nose there): +1 its front, −1 its rear; the body's end there. */
  const joints = [...(c.cabFront ? [] : [1]), ...(c.cabRear ? [] : [-1])];
  const kinks = [...ends.map(({ e, from }) => e * (c.len / 2 - from)), ...joints.map((e) => e * (c.len / 2 - D.jointGap / 2 - R22.joint.len))];
  const narrowAt = (x: number) => Math.min(1, ...ends.map(({ e, from }) => rTaper(c.len / 2 - e * x, from)), ...joints.map((e) => jointTaper(c.len / 2 - D.jointGap / 2 - e * x)));
  const k: RCar = { c, g, onSide, blue, black, silver, glass, skirt, xa, xb, L: rLayout(c), ends, kinks, narrowAt };
  rBody(k);
  for (const side of [-1, 1]) rSide(k, side);
  rSideDest(k);
  rLogos(k);
  rRoof(k);
  for (const { e, from } of ends) {
    noseFrom = from;
    buildNose(g, e, c.len / 2, { frontOfTrain: e > 0 && index === 0, rearOfTrain: e < 0 && lastOfTrain(index), bogieIn: consist.endBogie });
    rBumper(k, e);
  }
  return unitRunningGear(g, c, mat(R22.under, { roughness: 0.8 }));
}

/** The body: upright sides, the roof's edges rounded over, from end to end (to the nose's flanks at the cab). */
function rBody(k: RCar): void {
  const { c, g, narrowAt } = k;
  const D = consist.dim;
  const R = roofEdge();
  const he = rHalfWidth(D.eaves);
  const s = rSection();
  /** Narrows a geometry along the section as the body is, about its middle. */
  const narrowed = (geo: THREE.BufferGeometry) => {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * narrowAt(p.getX(i)));
  };
  // (at each nose, on to the upright line where its rounded corners start, see cornerEnd: its roof
  // over the flanks there too, which only rise along the profile)
  const x1 = c.cabFront ? c.len / 2 - cornerEnd() + 0.005 : k.xb;
  const x0 = c.cabRear ? -c.len / 2 + cornerEnd() - 0.005 : k.xa;
  // (in pieces: at each end, from where its sides start narrowing on, each narrowed to them)
  const cuts = [x0, ...k.kinks, x1].sort((u, v) => u - v);
  for (let i = 1; i < cuts.length; i++) {
    const [p0, p1] = [cuts[i - 1], cuts[i]];
    if (p1 - p0 < 1e-6) continue;
    const steps = narrowAt(p0) < 1 || narrowAt(p1) < 1 ? 8 : 1;
    const geo = new THREE.ExtrudeGeometry(s, { depth: p1 - p0, bevelEnabled: false, curveSegments: 6, steps }).rotateY(Math.PI / 2).translate(p0, 0, 0);
    const top = new THREE.BoxGeometry(p1 - p0, 0.01, 2 * (he - R), steps).translate((p0 + p1) / 2, D.eaves + R + 0.005, 0);
    for (const piece of [geo, top]) {
      narrowed(piece);
      piece.computeVertexNormals();
    }
    g.add(mesh(geo, k.blue));
    g.add(mesh(top, mat(R22.roof, { roughness: 0.6 })));
  }
}

/**
 * A panel on a side (as onSide) from x0 to x1, y0 to y1, standing out by `out`: held to the side,
 * leaning in above the windows' bottom, on the cab's narrowing sides narrowed with them; or of
 * the given shape (centred) in place of the rectangle.
 */
function rPanel(k: RCar, x0: number, x1: number, y0: number, y1: number, m: THREE.Material, side: number, out: number, shape?: THREE.Shape): void {
  const hw = consist.dim.width / 2;
  const [xc, yc] = [(x0 + x1) / 2, (y0 + y1) / 2];
  // (finely up its height, so where the sides start leaning in, at the windows' bottom, it bends with them)
  const cols = Math.max(1, Math.ceil((x1 - x0) / 0.2));
  const geo = shape ? new THREE.ShapeGeometry(shape, 4) : new THREE.PlaneGeometry(x1 - x0, y1 - y0, cols, Math.max(1, Math.ceil((y1 - y0) / 0.02)));
  const pp = geo.attributes.position;
  // (a column moved onto each bend in the sides, where they start narrowing: else it would cut inside there)
  if (!shape)
    for (const kx of k.kinks) {
      if (kx <= x0 || kx >= x1) continue;
      // (the geometry's own x for it: mirrored on the left, see onSide)
      const px = side > 0 ? kx - xc : xc - kx;
      const near = Math.round((px + (x1 - x0) / 2) / ((x1 - x0) / cols));
      if (near <= 0 || near >= cols) continue;
      for (let i = 0; i < pp.count; i++) if (i % (cols + 1) === near) pp.setX(i, px);
    }
  for (let i = 0; i < pp.count; i++) {
    const x = xc + (side > 0 ? pp.getX(i) : -pp.getX(i));
    pp.setZ(i, rHalfWidth(yc + pp.getY(i)) * k.narrowAt(x) - hw);
  }
  k.onSide(geo, m, xc, yc, side, out);
}

/** One side: the black window band and its silver stripes, the skirt, the windows, each end's driver's window, the doors (on the right). */
function rSide(k: RCar, side: number): void {
  const { c, L } = k;
  const D = consist.dim;
  const [w0, w1] = R22.win.map(yAt);
  // The black window band, the length of the body (at each end to its glass); the silver line under it
  // (at each end the band stopping short of the windscreen: as far ahead of the driver's window as
  // it reaches below it, its border there as thin as at its bottom)
  const nosed = R22.cab.screenRear + R22.cab.toWindow - R22.band;
  const band: [number, number] = [c.cabRear ? -c.len / 2 + nosed : k.xa + 0.01, c.cabFront ? c.len / 2 - nosed : k.xb - 0.01];
  // (the band up to the doors' tops, the stripe on them)
  const bandTop = yAt(R22.doorTop);
  rPanel(k, ...band, w0 - R22.band, bandTop, k.black, side, 0.006);
  // (the skirt: dark grey from the floor's height down to the body's bottom, the whole length of the
  // body, on to each nose's corner line; the noses' fronts carry it on: see rFront)
  const nosedSkirt = cornerEnd();
  rPanel(k, c.cabRear ? -c.len / 2 + nosedSkirt : k.xa + 0.01, c.cabFront ? c.len / 2 - nosedSkirt : k.xb - 0.01, D.bodyBottom + 0.002, yAt(R22.floor), k.skirt, side, 0.005);
  // (the bottom one broken by the doors, which reach down past it)
  rStripe(k, side, band, w0 - R22.band, -1, side > 0 ? L.doors.map((d): [number, number] => [d - R22.door / 2, d + R22.door / 2]) : []);
  rStripe(k, side, band, bandTop, 1);
  for (const w of L.windows(side)) rPanel(k, w.x - w.w / 2, w.x + w.w / 2, w0, w1, k.glass, side, 0.012);
  // (each end: the driver's window behind its windscreen, up to the door)
  for (const { e, from, screenRear } of k.ends) {
    const at = (s: number) => e * (c.len / 2 - s);
    const span = (a: number, b: number): [number, number] => [Math.min(at(a), at(b)), Math.max(at(a), at(b))];
    // (the front boxes' outer side, centred on the corner line: its half on the side here, see rFront)
    const [k0, k1] = boxSpan().map(yAt);
    rPanel(k, ...span(cornerEnd() + BOX_LINE / 2, cornerEnd() - 0.002), k0, k1, k.black, side, 0.006);
    // (the driver's window: from a pillar behind the windscreen back to a pillar ahead of the door
    // nearest this end, past where the sides start narrowing; on the left as on the right)
    const door = Math.min(...L.doors.map((d) => c.len / 2 - e * d)) - R22.door / 2;
    rPanel(k, ...span(Math.max(from - R22.gap, door - R22.cab.toDoor), screenRear + R22.cab.toWindow), w0, w1, k.glass, side, 0.012);
  }
  if (side > 0) rDoors(k);
}

/**
 * A silver stripe along the band (from band[0] to band[1]), its inner edge at yIn and its outer
 * R22.stripe beyond (out: up or down), missing over each break (x along the section); at each end
 * with a nose its outer corner rounded by its width, so it seems to run on into the nose's black:
 * as columns along it, so held to the narrowing side it bends with it (a shape's triangles would
 * span it end to end).
 */
function rStripe(k: RCar, side: number, [bandA, bandB]: [number, number], yIn: number, out: 1 | -1, breaks: [number, number][] = []): void {
  const { c } = k;
  const hw = consist.dim.width / 2;
  const S = R22.stripe;
  // (the world's +x end is the shape's +x end on its right, its −x end on its left)
  const [hiEnd, loEnd] = side > 0 ? [c.cabFront, c.cabRear] : [c.cabRear, c.cabFront];
  const hx = (bandB - bandA) / 2;
  const xs = new Set<number>();
  for (let x = -hx; x <= hx; x += 0.2) xs.add(x);
  // (and a column on each bend in the sides: see kinks)
  for (const kx of k.kinks) xs.add(side > 0 ? kx - (bandA + bandB) / 2 : (bandA + bandB) / 2 - kx);
  // (and at each break's ends: x along the section, as kinks)
  const local = (wx: number) => (side > 0 ? wx - (bandA + bandB) / 2 : (bandA + bandB) / 2 - wx);
  for (const [b0, b1] of breaks) xs.add(local(b0)).add(local(b1));
  const inBreak = (lx: number) => breaks.some(([b0, b1]) => lx > Math.min(local(b0), local(b1)) && lx < Math.max(local(b0), local(b1)));
  for (let i = 0; i <= 12; i++) for (const e of [-1, 1]) xs.add(e * (hx - (S * i) / 12));
  xs.add(hx);
  const cols = [...xs].filter((x) => x >= -hx - 1e-9 && x <= hx + 1e-9).sort((u, v) => u - v);
  /** How far out the outer edge reaches at local x: S, less towards a rounded end. */
  const reach = (x: number) => {
    const d = Math.min(loEnd ? x + hx : Infinity, hiEnd ? hx - x : Infinity);
    return d >= S ? S : Math.sqrt(Math.max(0, S * S - (S - d) ** 2));
  };
  const pos: number[] = [];
  const xc = (bandA + bandB) / 2;
  const yc = yIn + (out * S) / 2;
  for (const x of cols)
    for (const yy of [yIn, yIn + out * reach(x)]) {
      const wx = xc + (side > 0 ? x : -x);
      pos.push(x, yy - yc, rHalfWidth(yy) * k.narrowAt(wx) - hw);
    }
  const idx: number[] = [];
  for (let i = 1; i < cols.length; i++) {
    if (inBreak((cols[i - 1] + cols[i]) / 2)) continue;
    const [a0, b0, a1, b1] = [2 * i - 2, 2 * i - 1, 2 * i, 2 * i + 1];
    idx.push(...(out > 0 ? [a0, a1, b0, b0, a1, b1] : [a0, b0, a1, b0, b1, a1]));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  k.onSide(geo, k.silver, xc, yc, side, 0.006);
}

/** The doors (on the right): black frames, two glazed leaves. */
function rDoors(k: RCar): void {
  for (const dx of k.L.doors) {
    const [d0, d1] = [yAt(R22.floor), yAt(R22.doorTop)];
    rPanel(k, dx - R22.door / 2, dx + R22.door / 2, d0, d1, k.black, 1, 0.009);
    // (each leaf's window, centred on it: the drawing's, about)
    const lw = (R22.door - 0.08 - 0.03) / 2;
    for (const i of [0, 1]) {
      const lx = dx - R22.door / 2 + 0.04 + lw / 2 + i * (lw + 0.03);
      const [g0, g1] = R22.leafWindow.y.map(yAt);
      rPanel(k, lx - R22.leafWindow.w / 2, lx + R22.leafWindow.w / 2, g0, g1, k.glass, 1, 0.014);
    }
  }
}

/** The side destination displays: on the front section just behind its first door, on the rear section ahead of its door. */
function rSideDest(k: RCar): void {
  const { L } = k;
  const role = roleOf(k.c);
  if (role === 'middle') return;
  const ws = L.windows(1);
  const at = role === 'front' ? ws.find((w) => w.x < L.doors[0] && w.x > L.doors[1]) : ws.find((w) => w.x > L.doors[0]);
  if (!at) return;
  const [e0, e1] = R22.dest.map(yAt);
  const plate = mat(R22.black, { roughness: 0.5 });
  const dw = Math.min(1.2, at.w);
  for (const side of [-1, 1]) rPanel(k, at.x - dw / 2, at.x + dw / 2, e0, e1, plate, side, 0.012, roundedRect(dw, e1 - e0, 0.02) as THREE.Shape);
  // (drawn over the band and the board, which are themselves pulled forward in depth: else at a
  // glancing angle they would hide it, though it stands in front)
  const words = dotMatrix(stock.lettering, { cap: R22.destCap, maxW: dw - 0.08, color: R22.amber });
  if (words)
    for (const side of [1, -1]) {
      const m = words.clone();
      m.position.set(at.x, (e0 + e1) / 2, side * (rHalfWidth((e0 + e1) / 2) + 0.016));
      m.rotation.y = side > 0 ? 0 : Math.PI;
      k.g.add(m);
    }
}

/**
 * The operator's logo on each side of each section: over the middle of its longest run of windows
 * (between doors, on the right), halfway between the top silver stripe and the eaves, on the side
 * as it leans in there.
 */
function rLogos(k: RCar): void {
  const emblem = stock.emblem;
  if (!emblem) return;
  const D = consist.dim;
  for (const side of [1, -1]) {
    const runs: { x: number; w: number }[][] = [];
    for (const w of k.L.windows(side)) {
      const last = runs.at(-1)?.at(-1);
      if (last && w.x - w.w / 2 - (last.x + last.w / 2) < R22.pillar + 0.01) runs.at(-1)!.push(w);
      else runs.push([w]);
    }
    const span = (r: { x: number; w: number }[]) => [r[0].x - r[0].w / 2, r.at(-1)!.x + r.at(-1)!.w / 2];
    const run = runs.reduce<{ x: number; w: number }[] | null>((best, r) => (!best || span(r)[1] - span(r)[0] > span(best)[1] - span(best)[0] ? r : best), null);
    if (!run) continue;
    const ly = (yAt(R22.doorTop + R22.stripe) + D.eaves) / 2;
    const lean = R22.lean / (D.eaves - yAt(R22.win[0]));
    addDbLogo(k.g, new THREE.Vector3((span(run)[0] + span(run)[1]) / 2, ly, side * (rHalfWidth(ly) + 0.008)), new THREE.Vector3(0, lean, side), 0.2, emblem, 0.5, true);
  }
}

/** Roof equipment: boxes along each section's roof; the pantograph on the front section's. */
function rRoof(k: RCar): void {
  const { c, g } = k;
  const D = consist.dim;
  const top = D.eaves + D.roofRise;
  const boxMat = mat(0x5b6066, { roughness: 0.6 });
  const reach = (c.len - (c.cabFront ? 2.4 : 1.2)) / 2;
  const mid = c.cabFront ? -0.6 : 0;
  g.add(box(2 * reach, 0.22, 1.5, boxMat, mid, top + 0.11, 0));
  if (c.pantoFront) addUnitPantograph(g, c.len / 2 - R22.panto, -1, c.pantoFront === 'raised', top + 0.22);
}

/** The bumper standing out at an end (e: +1 the front), low down: blue as the body, the skirt's grey along its foot up to the floor's height. */
function rBumper(k: RCar, e: number): void {
  const D = consist.dim;
  const [u0, uf, u1] = [D.bodyBottom, yAt(R22.floor), yAt(bumperTop())];
  // (reaching back so its back corners touch the nose: there, below the windscreen, the face is
  // upright and as wide as at the corner line, its rounding in plan setting how far back it is)
  const bz = 2 * R22.cab.tip * 0.92;
  const back = rPlanDepth(u0) * rPlan(bz / 2 / R22.cab.tip, u0);
  // (its front parallel to the nose, R22.bumper.out ahead of it, for most of its width; turning back
  // at the corners to reach each back corner running along the tram, as its sides do: by
  // out·(1 − √(1 − t¹²)), whose slope at the corner is unbounded)
  const noseBack = (t: number) => rPlanDepth(u0) * rPlan((t * bz) / 2 / R22.cab.tip, u0);
  const setback = (t: number) => noseBack(t) + R22.bumper.out * (1 - Math.sqrt(Math.max(0, 1 - t ** 12)));
  const shape = new THREE.Shape();
  const N = 40;
  const tip = k.c.len / 2;
  shape.moveTo(e * (tip - back), -bz / 2);
  for (let i = 0; i <= N; i++) {
    // (fine near the corners, where it turns fast)
    const t = Math.sin((Math.PI / 2) * (-1 + (2 * i) / N));
    shape.lineTo(e * (tip + R22.bumper.out - setback(Math.abs(t))), (t * bz) / 2);
  }
  shape.lineTo(e * (tip - back), bz / 2);
  shape.closePath();
  const slab = (yb: number, yt: number, m: THREE.Material) => k.g.add(mesh(new THREE.ExtrudeGeometry(shape, { depth: yt - yb, bevelEnabled: false, curveSegments: 1 }).rotateX(Math.PI / 2).translate(0, yt, 0), m));
  slab(uf, u1, k.blue);
  slab(u0, uf, mat(R22.skirt, { roughness: 0.6 }));
}

/** The nose's profile down its middle: upright up to the kink, the windscreen raked back over it, rounding over onto the roof. */
function rProfile(f: NoseFrame): THREE.Curve<THREE.Vector2> {
  const { xF, bb, eavesN, dir } = f;
  const { kink, rake } = R22.front;
  const k = RAIL_TOP + kink;
  const R = roofEdge();
  const path = new THREE.CurvePath<THREE.Vector2>();
  const pts = [new THREE.Vector2(xF, bb), new THREE.Vector2(xF, k), new THREE.Vector2(xF - dir * rake, eavesN)];
  for (let i = 1; i <= 8; i++) {
    const a = (Math.PI / 2) * (i / 8);
    pts.push(new THREE.Vector2(xF - dir * (rake + R * (1 - Math.cos(a))), eavesN + R * Math.sin(a)));
  }
  for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve(pts[i - 1], pts[i]));
  return path;
}
/** Measuring round the nose's surface at height h: u where it's z across, the distance round it between two u, and u a distance d from u0 towards u1 (each by halving). */
function round(c: NoseCtx, h: number) {
  const { surf, tAtY } = c;
  const uAtZ = (z: number) => {
    let [a, b] = [0, 1];
    for (let i = 0; i < 30; i++) [a, b] = Math.abs(surf(tAtY((a + b) / 2, h), (a + b) / 2).z) < z ? [(a + b) / 2, b] : [a, (a + b) / 2];
    return (a + b) / 2;
  };
  const arc = (ua: number, ub: number) => {
    const n = 16;
    let d = 0;
    for (let i = 0; i < n; i++) {
      const [p, q] = [ua + ((ub - ua) * i) / n, ua + ((ub - ua) * (i + 1)) / n];
      d += surf(tAtY(p, h), p).distanceTo(surf(tAtY(q, h), q));
    }
    return d;
  };
  const uFrom = (u0: number, u1: number, d: number) => {
    let [a, b] = [u0, u1];
    for (let i = 0; i < 30; i++) [a, b] = arc(u0, (a + b) / 2) < d ? [(a + b) / 2, b] : [a, (a + b) / 2];
    return (a + b) / 2;
  };
  return { uAtZ, arc, uFrom };
}
/** The front boxes' inner side (u; their outer side the corner line, u = 1): a third of the width in from the side, at their middle's height. */
const boxInner = (c: NoseCtx) => round(c, RAIL_TOP + (boxSpan()[0] + boxSpan()[1]) / 2).uAtZ(consist.dim.width / 2 - consist.dim.width / 3);

/**
 * The lamps, in a black housing (a rounded rectangle) in each front box, centred up and down in it
 * and nearer its inner side (see R22.lampBox): at its inner end a headlight, then the indicator's
 * three LEDs one over another; at the rear, in the headlight's place, a tail light over a white
 * light.
 */
function rLamps(c: NoseCtx): void {
  const { g, o, surf, normal, tAtY } = c;
  const [b0, b1] = boxSpan().map((h) => RAIL_TOP + h);
  const hMid = (b0 + b1) / 2;
  const { arc, uFrom } = round(c, hMid);
  const L = R22.lampBox;
  const uIn = boxInner(c);
  // (inside the box's outline: its inner side's whole width, half its outer's, on the corner line)
  const inner = arc(uIn, 1) - 1.5 * BOX_LINE;
  const hh = (b1 - b0 - 2 * BOX_LINE) * L.h;
  // (the headlight's margin all round it; the indicator's LEDs' radius: each a third of its height, less)
  const margin = 0.5 - L.head;
  const ledR = (L.indicator / 6) * L.led;
  // (the housing's ends, measured round from the box's inner side's inside)
  const hIn = BOX_LINE + inner * L.inner;
  const hOut = hIn + (2 * margin + 2 * L.head + L.gap + 2 * ledR) * hh;
  const black = mat(0x111214, { roughness: 0.4 });
  const amber = mat(0x4a3208, { emissive: 0xffa31a, emissiveIntensity: 0.05 });
  for (const e of [-1, 1]) {
    /** u at distance d round from the box's inner side, on this side. */
    const at = (d: number) => e * uFrom(uIn, 1, d);
    const [ua, ub] = [at(hIn), at(hOut)].sort((p, q) => p - q);
    roundedNosePanel(c, ua, ub, hMid - hh / 2, hMid + hh / 2, L.corner * hh, 0.009, black);
    /** A round lamp of radius r (in housing heights), its middle `from` in from the housing's inner end and `up` from its middle; set in, so it stands only a little proud. */
    const lamp = (from: number, up: number, r: number, m: THREE.Material) => {
      const u = at(hIn + from * hh);
      const t = tAtY(u, hMid + up * hh);
      const n = normal(t, u);
      lampOn(g, surf(t, u).addScaledVector(n, -0.04), n, r * hh, m);
    };
    const head = margin + L.head;
    if (c.dir > 0) lamp(head, 0, L.head, lampMaterial('white', o.frontOfTrain));
    else {
      lamp(head, L.rear.apart / 2, L.rear.r, lampMaterial('red', o.rearOfTrain));
      lamp(head, -L.rear.apart / 2, L.rear.r, lampMaterial('white', o.frontOfTrain));
    }
    for (const k of [-1, 0, 1]) lamp(head + L.head + L.gap + ledR, (k * L.indicator) / 3, ledR, amber);
  }
}

/** The front: the windscreen in its black border, the destination display in its top, the lamps, the coat of arms' place left plain. */
function rFront(c: NoseCtx): void {
  const { g, tAtY, patch, normal, surf } = c;
  const y = (h: number) => RAIL_TOP + h;
  const [s0, s1] = R22.front.screen;
  const black = mat(R22.black, { roughness: 0.45 });
  const glass = mat(R22.glass, { roughness: 0.15, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  // (round the corners onto them, as far back as R22.cab.screenRear at the windscreen's middle:
  // u there found by halving)
  const ym = y((s0 + s1) / 2);
  const back = (u: number) => c.dir * (c.xF - surf(tAtY(u, ym), u).x);
  let [lo, hi] = [0, 1];
  // (its border out to R22.cab.screenRear round the sides: a gap of blue behind it, then the driver's window's border)
  for (let i = 0; i < 30; i++) [lo, hi] = back((lo + hi) / 2) < R22.cab.screenRear ? [(lo + hi) / 2, hi] : [lo, (lo + hi) / 2];
  const uEdge = (lo + hi) / 2;
  // (the destination display behind the windscreen's top: across it to its edges, up to its top and
  // as far again below; its lettering as before, half the display's height of old, in its middle)
  const [e0, e1] = [y(R22.front.destBottom), y(s1)];
  // The border's top corners rounded, radius its width and half the display's height; the glass's
  // and the display's (inside it) by as much less: measured round the surface from the edge
  const BORDER = 0.05;
  const rBorder = BORDER + (e1 - e0) / 2;
  const top = y(s1) + BORDER;
  /** How far round the surface (at the top) u is from the border's edge. */
  const fromEdge = (u: number) => {
    const n = 24;
    const [a, b] = [Math.abs(u), uEdge];
    let d = 0;
    for (let i = 0; i < n; i++) {
      const [p, q] = [a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n];
      d += surf(tAtY(p, top), p).distanceTo(surf(tAtY(q, top), q));
    }
    return d;
  };
  /** The top (dir −1) or bottom (+1) at u of something whose edge there is at y0, its corners rounded by radius r, inset `inset` from the border's edge. */
  const rounded = (y0: number, r: number, inset: number, dir = -1) => (u: number) => {
    const d = fromEdge(u) - inset;
    return tAtY(u, d >= r ? y0 : y0 + dir * (r - Math.sqrt(Math.max(0, r * r - (r - Math.max(0, d)) ** 2))));
  };
  /** The bottom corners: a third less round than twice the top's. */
  const rBottom = ((2 * 2) / 3) * rBorder;
  // (the glass the border's width in from its edge, round the surface: u there found by halving)
  let [a, b] = [0, uEdge];
  for (let i = 0; i < 30; i++) [a, b] = fromEdge((a + b) / 2) > BORDER ? [(a + b) / 2, b] : [a, (a + b) / 2];
  const uIn = (a + b) / 2;
  patch(rounded(y(s0) - BORDER, rBottom, 0, 1), rounded(top, rBorder, 0), -uEdge, uEdge, 0.006, black);
  // (the skirt round the front, from the floor's height down: see makeRCar)
  patch(() => 0, (u) => tAtY(u, y(R22.floor)), -1, 1, 0.005, mat(R22.skirt, { roughness: 0.6 }));
  // A box outlined on each corner of the front, below the windscreen: from the sides' lower silver
  // stripe's bottom down to the bumper's top, from the corner line (where the nose meets the sides,
  // halfway between the windscreen's border and the driver window's) in to a third of the width
  // from that side; its outline a thin black line, measured round the surface
  {
    const LINE = BOX_LINE;
    const [b0, b1] = boxSpan().map(y);
    const hMid = (b0 + b1) / 2;
    const { uFrom } = round(c, hMid);
    const [uOut, uInner] = [1, boxInner(c)];
    // (the outer side centred on the corner line: half of it here, half on the flat side, see makeRCar)
    const [uOut2, uInner2] = [uFrom(uOut, uInner, LINE / 2), uFrom(uInner, uOut, LINE)];
    const line = mat(R22.black, { roughness: 0.5 });
    // (beside the bumper, from its back corner, where it touches the nose, out to the box's outer
    // side at the corner line: black as the box's outline, the bumper's height)
    const uBumper = (2 * R22.cab.tip * 0.92) / 2 / R22.cab.tip;
    for (const e of [-1, 1]) patch((u) => tAtY(u, consist.dim.bodyBottom), (u) => tAtY(u, b0), ...((e > 0 ? [uBumper, 1] : [-1, -uBumper]) as [number, number]), 0.007, line);
    for (const e of [-1, 1]) {
      const span = (a: number, b: number): [number, number] => (e > 0 ? [a, b] : [-b, -a]);
      // (top and bottom, across; inner and outer, up)
      patch((u) => tAtY(u, b1 - LINE), (u) => tAtY(u, b1), ...span(uInner, uOut), 0.007, line);
      patch((u) => tAtY(u, b0), (u) => tAtY(u, b0 + LINE), ...span(uInner, uOut), 0.007, line);
      patch((u) => tAtY(u, b0), (u) => tAtY(u, b1), ...span(uInner, uInner2), 0.007, line);
      patch((u) => tAtY(u, b0), (u) => tAtY(u, b1), ...span(uOut2, uOut), 0.007, line);
    }
  }
  // (the glass and the display behind it flush with the border's face, not standing proud of it: a
  // millimetre out, drawn in front of it by depth offsets)
  patch(rounded(y(s0), rBottom - BORDER, BORDER, 1), rounded(y(s1), rBorder - BORDER, BORDER), -uIn, uIn, 0.007, glass);
  patch((u) => tAtY(u, e0), rounded(e1, rBorder - BORDER, BORDER), -uIn, uIn, 0.008, mat(0x0d0e0f, { roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
  const m = dotMatrix(stock.lettering, { cap: R22.destCap, maxW: 0.6 * consist.dim.width - 0.1, color: R22.amber });
  if (m) {
    const t = tAtY(0, (e0 + e1) / 2);
    const n = normal(t, 0);
    m.position.copy(surf(t, 0)).addScaledVector(n, 0.015);
    uprightOn(m, n);
    g.add(m);
  }
}
/**
 * In plan, at height y: curved right across (nothing straight in front of the upright line, see
 * cornerEnd), level at the middle and as steep as the narrowing sides where it meets them, so no
 * kink. A bow right across (a·u², a = R22.front.bow) and a sharper curve taking over at the corners
 * (|u|ᵐ): its slope at the side, (2a + (1 − a)·m)·depth/halfWidth, the sides' (along per inward),
 * which gives m.
 */
const rPlan = (u: number, y: number) => {
  const sides = (R22.cab.from - cornerEnd()) / (consist.dim.width / 2 - R22.cab.tip);
  const n = (sides * R22.cab.tip) / rPlanDepth(y);
  const a = R22.front.bow;
  const m = Math.max(2, (n - 2 * a) / (1 - a));
  const t = Math.abs(u);
  return a * t * t + (1 - a) * t ** m;
};
/**
 * Where the nose being built starts narrowing (see rTaper): the cab's or the rear's, set before each
 * is built, since the kit's halfWidth is told nothing of which end it is building.
 */
let noseFrom = R22.cab.from;
const R_NOSE: NoseType = {
  body: () => R22.blue,
  // (its sides as narrow as the cab's are there: see rTaper)
  halfWidth: (y, s) => rHalfWidth(y) * rTaper(s, noseFrom),
  plan: rPlan,
  planDepth: rPlanDepth,
  // (heights as the profile has them)
  lift: (_f, yy) => yy,
  profile: rProfile,
  roof: () => 1,
  front: rFront,
  // (centred between the bumper and the windscreen)
  logo: (c) => noseDbLogo(c, RAIL_TOP + frontMid(), 0.01, 0.16, 0.5, true),
  lamps: rLamps,
  coupler: () => {},
  couplerY: () => RAIL_TOP + 0.5,
};

/**
 * A section's half-width s back from an end (its widest, low down: below the windows the sides are
 * upright, see rHalfWidth): at a nose its taper, its rounding in plan and, ahead of its tip, its
 * bumper; at a gangway its short taper, and between the bodies the bellows (see jointTaper).
 */
function rPlanHalfWidth(nose: boolean, s: number): number {
  const D = consist.dim;
  const hw = D.width / 2;
  /** The u (0–1) at which f(u), rising from 0, reaches v (by halving). */
  const solve = (f: (u: number) => number, v: number) => {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 40; i++) [lo, hi] = f((lo + hi) / 2) < v ? [(lo + hi) / 2, hi] : [lo, (lo + hi) / 2];
    return (lo + hi) / 2;
  };
  if (!nose) return s < D.jointGap / 2 ? hw * jointTaper(0) : hw * jointTaper(s - D.jointGap / 2);
  if (s >= cornerEnd()) return hw * rTaper(s);
  const yb = D.bodyBottom;
  if (s >= 0) return R22.cab.tip * solve((u) => rPlanDepth(yb) * rPlan(u, yb), s);
  // (ahead of the tip: the bumper, its front parallel to the nose's, turning back at its corners)
  const bz = 2 * R22.cab.tip * 0.92;
  const out = R22.bumper.out;
  const front = (t: number) => rPlanDepth(yb) * rPlan((t * bz) / 2 / R22.cab.tip, yb) + out * (1 - Math.sqrt(Math.max(0, 1 - t ** 12)));
  return Math.max(0, (bz / 2) * solve(front, out + s));
}

export const MUNICH_R: UnitType = {
  powerSupply: 'overhead',
  nose: R_NOSE,
  spec: EMU_SPECS.munichr,
  build: makeRCar,
  // (its sections: a carriage each, the front and the rear and any number between)
  form: (n, L) => rSections(n, L),
  endWheelbase: R22.wheelbase,
  jointColor: R22.bellows,
  tramStops: true,
  stopBarrier: true,
  singleEnded: true,
  singleSided: true,
  // (for the track's clearances: its noses, bumpers and gangway ends narrower than its full width)
  plan: (c) => ({
    narrower: (front, s) => consist.dim.width / 2 - rPlanHalfWidth(front ? c.cabFront : c.cabRear, s),
    beyond: [c.cabFront ? R22.bumper.out : 0, c.cabRear ? R22.bumper.out : 0],
  }),
  // (Munich's existing network: track centres at least 2.75 m for its 2.30 m trams)
  bodyGap: 2.75 - 2.3,
  driverEye: R22.floor + 1.5,
  // (the gangways as narrow as the sections' ends there, see jointTaper: their widest folds, at
  // their ends, flush with them, the rest tucked in)
  halfWidth: (y) => rHalfWidth(y) * jointTaper(0),
  jointInset: 0,
  doors: (c) => rLayout(c as DoorCar & { role?: string }).doors,
  // Each section on its own bogie, in its middle; the body carried level with its axles
  bogies: (_c, bogie) => {
    bogie(0);
    return { front: R22.wheelbase / 2, back: R22.wheelbase / 2 };
  },
};
