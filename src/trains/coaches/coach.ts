import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { box, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import type { Car, CoachCar, CoachType } from '../types';
import { consist } from '../consist';
import { addSnowplough, archRound, BODY_BOTTOM, BUFFER_REACH, CARRIAGE_HOOK_REACH, COUPLING_Y, curveRoofEnd, lampMaterial, REAR_BUFFER_REACH, roundedRect, SKIRT, TRAIN_WIDTH } from '../kit/parts';
import { addSideLetters } from '../kit/lettering';
import { addRoundBuffers, type SideBuffer } from '../kit/buffers';
import { addWheels } from '../kit/wheels';
import { CARRIAGE_DOOR_W, CARRIAGE_WHEEL_R, endSlant, CARRIAGE_EAVES, GANGWAY, gangwayShape, doorCentre, carriageAxles } from '../kit/carriage';
import { buildCabNose, CAB_NOSE_LEN, noseCurve } from '../kit/cabNose';
import { RJ_STRIPE_H, RJ_STRIPE_Y, RJ_WINDOW_MARGIN } from '../liveries';

/**
 * One end of the carriage (dir ±1 along x, end wall at x = dir·endX), after a DB
 * UIC-X coach: a rubber gangway round an end door, tail lamps and a heating cable.
 */
function addCarriageEnd(
  g: THREE.Group,
  dir: number,
  endX: number,
  m: { floor: number; eaves: number; blue: THREE.Material; glass: THREE.Material; under: THREE.Material },
  /** Whether this end is the back of the train, with its red tail lamps lit. */
  tailOfTrain = false,
): void {
  const ec = consist.type.coaches?.livery;
  const face = dir * endX;
  const rubber = mat(0x141516, { roughness: 0.95 });
  const steel = mat(0x9aa0a6, { metalness: 0.6, roughness: 0.4 });

  // Lay a shape drawn in (across, up) onto the end wall, extruded outwards along dir
  const onEnd = (geo: THREE.BufferGeometry, y: number, out = 0) =>
    geo.rotateY(dir * (Math.PI / 2)).translate(face + dir * out, y, 0);

  // Gangway: a bevelled rubber roll framing the end door, GANGWAY.depth proud
  const bevel = 0.06;
  const surroundGeo = new THREE.ExtrudeGeometry(gangwayShape(), {
    depth: GANGWAY.depth - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: 0.05,
    bevelSegments: 3,
    curveSegments: 10,
  }).translate(0, 0, bevel); // back face on the end wall
  g.add(mesh(onEnd(surroundGeo, 0), rubber));
  // The end door fills the opening, set back behind the roll, with a window
  const openW = GANGWAY.w - 2 * GANGWAY.wall;
  const doorBottom = GANGWAY.bottom + 0.04;
  const doorTop = GANGWAY.top - GANGWAY.wall;
  const doorMat = mat(ec ? ec.endDoor : 0x14294a, { roughness: 0.5 });
  g.add(mesh(onEnd(new THREE.BoxGeometry(openW, doorTop - doorBottom, 0.02), (doorBottom + doorTop) / 2, 0.01), doorMat));
  g.add(mesh(onEnd(new THREE.BoxGeometry(0.55, 0.7, 0.02), doorTop - 0.62, 0.02), m.glass));

  // Red tail lamps at the lower corners of the end
  const lampMat = lampMaterial('red', tailOfTrain);
  for (const z of [-(TRAIN_WIDTH / 2 - 0.3), TRAIN_WIDTH / 2 - 0.3]) {
    g.add(mesh(onEnd(new THREE.CylinderGeometry(0.1, 0.1, 0.07, 16).rotateX(Math.PI / 2), 0, 0.035), lampMat, 0, m.floor + 0.35, z));
  }

  const beam = face; // the buffer beam's front is at the carriage end
  // Heating cable: its socket is on the buffer beam's front, beside the coupling,
  // and the cable hangs in a loop below the beam to a dummy socket further out
  const socketZ = -0.75;
  g.add(box(0.08, 0.16, 0.18, steel, beam + dir * 0.04, 1.42, socketZ));
  g.add(box(0.08, 0.16, 0.18, steel, beam + dir * 0.04, 1.42, socketZ - 0.22));
  const cable = new THREE.CatmullRomCurve3([
    new THREE.Vector3(beam + dir * 0.09, 1.36, socketZ),
    new THREE.Vector3(beam + dir * 0.12, 1.05, socketZ + 0.02),
    new THREE.Vector3(beam + dir * 0.13, 0.9, socketZ - 0.11),
    new THREE.Vector3(beam + dir * 0.12, 1.05, socketZ - 0.24),
    new THREE.Vector3(beam + dir * 0.09, 1.36, socketZ - 0.22),
  ]);
  g.add(mesh(new THREE.TubeGeometry(cable, 20, 0.045, 6), rubber));
}

/** The EC / Railjet plug doors' bottom edge, well below the wheels' tops. */
const SKIRT_DOOR_BOTTOM = RAIL_TOP + 0.7;

/** DB ocean blue / beige livery, as on the classic 1970s–80s coaches. */
const LIVERY = { blue: 0x1f3d6e, beige: 0xe6dcbc, cream: 0xf3ecd2, roof: 0x8a949c, under: 0x2a2d31, glass: 0x22302f };
/** Where on the cab nose's side profile (t) it reaches height y. */
function cabNoseT(xEnd: number, cabStart: number, y: number): number {
  const c = noseCurve(xEnd, cabStart, BODY_BOTTOM, CARRIAGE_EAVES);
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (c.getPoint(mid).y < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * A coach; as a (Railjet) driving trailer (Steuerwagen) its rear end (−x) is a driving
 * cab with a rounded nose like the locomotive's, and its rear door moves to just inside
 * the rear bogie (left out if there's no room).
 */
function makeCarriage({ offset, drivingTrailer: cab }: CoachCar): Car {
  const ec = consist.type.coaches?.livery;
  const g = new THREE.Group();
  let cabWindowLen: number | undefined;
  const L = consist.carriageLen;
  /** Length of the cab nose at the rear, and where the ordinary body starts. */
  const NOSE = cab ? CAB_NOSE_LEN : 0;
  const cabStart = -L / 2 + NOSE;
  const bodyL = L; // the body runs right to the ends
  const bodyW = TRAIN_WIDTH - 0.082;
  // Lower body, window band and the thin line along the lower body: classic DB
  // blue/beige/cream, or the modern EC light grey/mid grey/red
  const blue = mat(ec ? ec.lower : LIVERY.blue, { roughness: 0.45 });
  const beige = mat(ec ? ec.band : LIVERY.beige, { roughness: 0.5 });
  const cream = mat(ec ? ec.red : LIVERY.cream, { roughness: 0.5 });
  // Depth-biased a step further than the Railjet's black window surround, so it draws over it
  const glass = mat(ec?.glass ?? LIVERY.glass, { roughness: 0.15, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const seam = mat(0x15243d);
  const steelStep = mat(0x6d7378, { metalness: 0.6, roughness: 0.45 });

  // The roof's top (eaves + roofRise) lines up with the locomotive's cab roof
  const floor = 1.722;
  const beltline = 2.829;
  const eaves = CARRIAGE_EAVES;
  const roofRise = 0.574;

  const under = mat(ec ? ec.under : LIVERY.under);
  // Underframe, in sections that stop either side of the side doors so the step
  // wells beneath them show
  {
    const dX = consist.carriageDoorX;
    const dHalf = CARRIAGE_DOOR_W / 2;
    // The EC / Railjet coaches have plug doors, so their underframe is one piece
    const start = cab ? cabStart + roofRise : -L / 2;
    const cuts: [number, number][] = ec
      ? [[start, L / 2]]
      : [
          [start, -dX - dHalf],
          [-dX + dHalf, dX - dHalf],
          [dX + dHalf, L / 2],
        ];
    const uW = bodyW - 0.12; // hidden behind the body sides, which come down to the wheel arches
    for (const [a, b] of cuts) if (b - a > 0.01) g.add(box(b - a, 0.328, uW, under, (a + b) / 2, 1.558, 0));
    // A narrower spine runs through behind the step wells
    if (!ec) for (const x of [-dX, dX]) g.add(box(CARRIAGE_DOOR_W, 0.328, bodyW - 0.7, under, x, 1.558, 0));
  }
  // Buffer beams with round buffers and a draw hook at each end
  let buffers: SideBuffer[] | undefined;
  let rearBuffers: SideBuffer[] | undefined;
  // At a cab end there's no buffer beam: the buffers and hook mount straight onto the
  // foot of the nose (which leans back, so at buffer height it's this far in)
  const cabNoseX = cab ? noseCurve(-L / 2, cabStart, BODY_BOTTOM, CARRIAGE_EAVES).getPoint(cabNoseT(-L / 2, cabStart, COUPLING_Y)).x : 0;
  /** How far in from the end the (rounded) nose is at buffer height, at z across. */
  const cabNoseInAt = (z: number) => (cab ? cabNoseX + L / 2 + roofRise * archRound(z / (bodyW / 2)) + 0.02 : 0);
  const cabNoseIn = cabNoseInAt(0);
  if (cab) addSnowplough(g, -L / 2, -1, BODY_BOTTOM - 0.05, bodyW - 0.5, mat(0x2a2e31, { roughness: 0.8 }));
  for (const dir of [1, -1]) {
    const endX = dir * (L / 2);
    const cabEnd = cab && dir < 0;
    // A touch wider than the body and 6 mm proud of its end, so their faces don't fight
    if (!cabEnd) g.add(box(0.164, 0.533, TRAIN_WIDTH + 0.02, under, endX - dir * 0.076, 1.558, 0));
    const innerEnd = dir > 0 ? offset !== consist.carriageOffsets[0] : offset !== consist.lastCarriage;
    if (!(ec?.shortCoupled && innerEnd)) {
      // At a cab end the plungers start from the nose
      const ends = addRoundBuffers(g, dir, (z) => endX - dir * (cabEnd ? cabNoseInAt(z) : 0), endX + dir * (dir > 0 ? BUFFER_REACH : REAR_BUFFER_REACH), under);
      if (dir > 0) buffers = ends;
      else rearBuffers = ends;
    }
    const hookFrom = cabEnd ? endX + cabNoseIn : endX;
    const hookLen = CARRIAGE_HOOK_REACH + (cabEnd ? cabNoseIn : 0);
    g.add(box(hookLen, 0.123, 0.164, under, hookFrom + dir * hookLen / 2, COUPLING_Y, 0)); // draw hook
  }
  if (ec) {
    // Skirt panels along both sides: one between the bogies and one at each end taking in
    // the plug door; diagonal where a panel meets the wheels, square at the carriage ends
    const axles = carriageAxles(L).xs;
    const innerEdge = Math.min(...axles.filter((x) => x > 0)) - CARRIAGE_WHEEL_R - 0.12;
    const top = SKIRT.top;
    const bottom = SKIRT.bottom;
    // Silver on the Railjet; underframe grey on the EC coaches (end panels only)
    const skirtMat = mat(ec.skirt, { roughness: 0.5, side: THREE.DoubleSide });
    const slant = (top - bottom) * SKIRT.lean; // how far a diagonal end slants in at the bottom
    /** A skirt from x0 to x1, its ends next to wheels diagonal, others square. */
    const skirt = (x0: number, x1: number, diagLeft: boolean, diagRight: boolean, bot = bottom) => {
      const sl = slant * ((top - bot) / (top - bottom)); // keep the same angle at any height
      const shape = new THREE.Shape([
        new THREE.Vector2(x0, top),
        new THREE.Vector2(x1, top),
        new THREE.Vector2(x1 - (diagRight ? sl : 0), bot),
        new THREE.Vector2(x0 + (diagLeft ? sl : 0), bot),
      ]);
      // One piece across the coach, flush with both sides: closed at its ends and along the
      // bottom. Neither casting nor receiving shadows, or the body's shadow falling across it at
      // a grazing angle shows as stripes (shadow acne)
      const m = mesh(new THREE.ExtrudeGeometry(shape, { depth: bodyW - 0.004, bevelEnabled: false }).translate(0, 0, -(bodyW / 2 - 0.002)), skirtMat);
      m.castShadow = false;
      m.receiveShadow = false;
      g.add(m);
    };
    // Between the bogies (only if it's at least 2 m long): diagonal towards both bogies
    if (ec.midSkirt && 2 * innerEdge >= 2) skirt(-innerEdge, innerEdge, true, true);
    const endX = L / 2 - 0.05;
    const endBottom = SKIRT.endBottom;
    // The panel takes in the doorway: square at the coach end, its bottom edge starting
    // at the door's inner edge and the diagonal leaning out from there towards the wheels
    const panelStart = consist.carriageDoorX - CARRIAGE_DOOR_W / 2 - endSlant();
    skirt(panelStart, endX, true, false, endBottom);
    if (!cab) skirt(-endX, -panelStart, false, true, endBottom);
  }
  // Equipment boxes between the bogies, sized to the space (none if it's too short)
  const { innermost } = carriageAxles(L);
  const boxSpace = innermost - CARRIAGE_WHEEL_R - 0.15; // centre to the inner wheels' edge, less a margin
  const boxLen = Math.min(1.435, boxSpace - 0.1);
  if (boxLen > 0.4) for (const x of [-boxSpace / 2 - 0.05, boxSpace / 2 + 0.05]) g.add(box(boxLen, 0.328, 1.845, under, x, 1.23, 0));

  /** A window pane with rounded corners on one side of the body. */
  const pane = (w: number, h: number, x: number, y: number, side: number, out = 0.012) => {
    const geo = new THREE.ShapeGeometry(roundedRect(w, h, Math.min(0.14, w / 4, h / 4)) as THREE.Shape, 6);
    if (side < 0) geo.rotateY(Math.PI); // face outwards on the far side
    const m = mesh(geo, glass, x, y, side * (sideZ0 + out));
    m.castShadow = false;
    return m;
  };
  const sideZ0 = bodyW / 2;
  // EC: a grey window band 1.0–2.04 m above the floor, the windows centred in it
  const EC_BAND_BOTTOM = floor + 1.0;
  const EC_BAND_TOP = floor + 2.04;
  const windowH = ec ? 0.9 : 0.779;
  const windowY = ec ? (EC_BAND_BOTTOM + EC_BAND_TOP) / 2 : beltline + 0.595;
  if (ec) {
    // EC: light grey below the window band, and a stripe from the band up to the roof
    const bandBottom = EC_BAND_BOTTOM;
    const bandTop = EC_BAND_TOP;
    g.add(box(bodyL, bandBottom - floor, bodyW, blue, 0, (floor + bandBottom) / 2, 0));
    g.add(box(bodyL, bandTop - bandBottom, bodyW, beige, 0, (bandBottom + bandTop) / 2, 0));
    g.add(box(bodyL, eaves - bandTop, bodyW, blue, 0, (bandTop + eaves) / 2, 0)); // stripe below the roof
    if (ec.bands) {
      // The stripe sits just behind the black window surround, so it shows below and beyond it
      g.add(box(bodyL + 0.005, RJ_STRIPE_H, bodyW + 0.003, mat(ec.bands.stripe, { roughness: 0.45 }), 0, RJ_STRIPE_Y, 0));
      const greyTop = RJ_STRIPE_Y - RJ_STRIPE_H / 2;
      g.add(box(bodyL + 0.01, greyTop - BODY_BOTTOM, bodyW + 0.01, mat(ec.bands.below, { roughness: 0.5 }), 0, (BODY_BOTTOM + greyTop) / 2, 0));
    }
  } else {
    g.add(box(bodyL, beltline - floor, bodyW, blue, 0, (floor + beltline) / 2, 0)); // lower body
    g.add(box(bodyL, eaves - beltline, bodyW, beige, 0, (beltline + eaves) / 2, 0)); // window band
  }
  // The body sides come down below the floor to the wheel arches (BODY_BOTTOM), in the
  // lower body colour, hiding the underframe; on the classic coaches they stop either
  // side of the doors, where the step wells are
  {
    const lowerMat = mat(ec ? ec.bodyLower : LIVERY.blue, { roughness: 0.5 });
    const cuts: number[] = ec ? [] : [-consist.carriageDoorX, consist.carriageDoorX];
    const edges = [cab ? cabStart + roofRise : -bodyL / 2, ...cuts.flatMap((x) => [x - CARRIAGE_DOOR_W / 2, x + CARRIAGE_DOOR_W / 2]), bodyL / 2];
    for (let k = 0; k < edges.length; k += 2) {
      const a = edges[k];
      const b = edges[k + 1];
      if (b - a > 0.01) g.add(box(b - a, floor - BODY_BOTTOM + 0.01, bodyW, lowerMat, (a + b) / 2, (floor + BODY_BOTTOM - 0.01) / 2, 0));
    }
  }
  if (ec) {
    g.add(box(bodyL + 0.021, 0.2, bodyW + 0.021, cream, 0, BODY_BOTTOM + 0.1, 0)); // red stripe along the bottom of the body
  } else {
    g.add(box(bodyL + 0.021, 0.062, bodyW + 0.021, cream, 0, floor + 0.267, 0)); // cream line low on the blue
  }

  // Curved roof: a flattened half-cylinder exactly as wide and long as the body
  const roofGeo = new THREE.CylinderGeometry(bodyW / 2, bodyW / 2, bodyL, 24, 1, false, 0, Math.PI)
    .rotateZ(Math.PI / 2)
    .scale(1, roofRise / (bodyW / 2), 1);
  const roofMesh = mesh(roofGeo, mat(ec ? ec.roof : LIVERY.roof, { roughness: 0.6 }), 0, eaves, 0);
  g.add(roofMesh);
  let roofStripe: THREE.Mesh | null = null;
  if (ec?.bands) {
    const u = (bodyW / 2 - 0.28) / (bodyW / 2);
    const th0 = Math.acos(u);
    const r = bodyW / 2 + 0.004;
    const geo = new THREE.CylinderGeometry(r, r, bodyL, 24, 1, true, th0, Math.PI - 2 * th0)
      .rotateZ(Math.PI / 2)
      .scale(1, (roofRise + 0.004) / r, 1);
    roofStripe = mesh(geo, new THREE.MeshStandardMaterial({ color: ec.bands.roofStripe, roughness: 0.7, side: THREE.DoubleSide }), 0, eaves, 0);
    roofStripe.castShadow = false;
    g.add(roofStripe);
  }

  // Doors near each end, on both sides: outlined, with a tall narrow window
  const doorX = consist.carriageDoorX;
  const doorW = CARRIAGE_DOOR_W;
  const sideZ = bodyW / 2;
  const WINDOW_GAP = ec ? 0.65 : 0.246; // EC: wider windows with wider gaps
  const WINDOW_PITCH = ec ? 1.75 : 1.148; // nominal window + gap
  // On a driving trailer the rear door sits just inside the rear bogie, if there's room
  // for it and at least one window between it and the front door
  let rearDoorX: number | null = -doorX;
  let windowsFrom = -(doorX - doorW / 2 - WINDOW_GAP);
  if (cab) {
    const { innermost: inner } = carriageAxles(L);
    // Its outer edge in line with the bottom of the middle skirt panel's diagonal
    const midSlant = (SKIRT.top - SKIRT.bottom) * SKIRT.lean;
    const innerEdgeX = inner - CARRIAGE_WHEEL_R - 0.12; // where the middle panel's top starts
    const xd = -(innerEdgeX - midSlant) + doorW / 2;
    const from = xd + doorW / 2 + WINDOW_GAP;
    // Only if the middle skirt panel exists (at least 2 m between the bogies' inner
    // wheels) and there's room for a window between the doors
    const hasMiddleSkirt = 2 * innerEdgeX >= 2;
    if (hasMiddleSkirt && doorX - doorW / 2 - WINDOW_GAP - from >= 1.0) {
      rearDoorX = xd;
      windowsFrom = from;
    } else {
      rearDoorX = null;
      windowsFrom = cabStart + 0.5 + WINDOW_GAP;
    }
  }
  const doorXs = rearDoorX === null ? [doorX] : [rearDoorX, doorX];
  for (const x of doorXs) {
    for (const side of [-1, 1]) {
      const z = side * (sideZ + 0.012);
      if (ec) {
        // Flush plug door: an outline in the body side, so the bands carry on across it,
        // continuing below the floor as a panel; no external steps
        const doorTop = EC_BAND_TOP;
        const doorBottom = SKIRT_DOOR_BOTTOM;
        const outline = mat(0x2a2d31);
        const zf = side * (sideZ + 0.008);
        for (const dx of [-doorW / 2, doorW / 2]) g.add(box(0.03, doorTop - doorBottom, 0.012, outline, x + dx, (doorBottom + doorTop) / 2, zf));
        g.add(box(doorW, 0.03, 0.012, outline, x, doorTop, zf));
        g.add(box(doorW, 0.03, 0.012, outline, x, doorBottom, zf));
        // Below the floor: underframe grey, or on the Railjet the colour of its skirt panel
        g.add(box(doorW - 0.03, BODY_BOTTOM - doorBottom, 0.02, ec.doorSkirt !== undefined ? mat(ec.doorSkirt, { roughness: 0.5 }) : under, x, (doorBottom + BODY_BOTTOM) / 2, side * (bodyW / 2 + 0.002)));
        const dwH = 1.3;
        g.add(pane(0.29, dwH, x, doorTop - 0.32 - dwH / 2, side, 0.014));
        continue;
      } else {
        for (const dx of [-doorW / 2, doorW / 2]) g.add(box(0.041, eaves - floor - 0.164, 0.025, seam, x + dx, (floor + eaves) / 2, z));
        g.add(box(doorW, 0.041, 0.025, seam, x, eaves - 0.103, z));
        g.add(box(0.328, 0.861, 0.041, glass, x, beltline + 0.574, side * (sideZ + 0.021)));
      }
      // Step well below the door: blue side plates continuing the body down, a dark
      // recessed upper step, and a grated metal lower step
      const well = 0.26; // how far the well reaches in from the body side
      const wellZ = (d: number) => side * (sideZ - d); // d: distance in from the side
      const upperY = floor - 0.38;
      const lowerY = floor - 0.78;
      for (const dx of [-doorW / 2 + 0.015, doorW / 2 - 0.015]) {
        g.add(box(0.03, floor - lowerY + 0.05, well, blue, x + dx, (floor + lowerY - 0.05) / 2, wellZ(well / 2)));
      }
      const recess = mat(0x0d0f12, { roughness: 1 });
      g.add(box(doorW - 0.06, floor - upperY, 0.02, recess, x, (floor + upperY) / 2, wellZ(well - 0.01))); // back of the upper recess
      g.add(box(doorW - 0.06, 0.05, well, steelStep, x, upperY, wellZ(well / 2))); // upper tread
      g.add(box(doorW - 0.06, upperY - lowerY, 0.02, recess, x, (upperY + lowerY) / 2, wellZ(well - 0.01))); // riser
      // Lower step: a grating of thin slats in a frame
      g.add(box(doorW - 0.06, 0.04, 0.03, steelStep, x, lowerY, wellZ(0.015)));
      g.add(box(doorW - 0.06, 0.04, 0.03, steelStep, x, lowerY, wellZ(well - 0.015)));
      for (let k = 0; k < 6; k++) {
        const sx = x - (doorW - 0.12) / 2 + ((doorW - 0.12) * k) / 5;
        g.add(box(0.025, 0.035, well - 0.04, steelStep, sx, lowerY, wellZ(well / 2)));
      }
    }
  }

  // Carriage ends (not at a cab end)
  for (const dir of cab ? [1] : [1, -1]) addCarriageEnd(g, dir, bodyL / 2, { floor, eaves, blue, glass, under }, dir < 0 && offset === consist.lastCarriage);

  // Passenger windows between the doors: as many as fit at WINDOW_PITCH, stretched to
  // fill the span with the gaps kept the same
  const windowsTo = doorX - doorW / 2 - WINDOW_GAP;
  const span = windowsTo - windowsFrom;
  const windowsMid = (windowsFrom + windowsTo) / 2;
  const n = Math.max(1, Math.round(span / WINDOW_PITCH));
  const pitch = span / n;
  for (let i = 0; i < n; i++) {
    const x = windowsFrom + pitch * (i + 0.5);
    for (const side of [-1, 1]) g.add(pane(pitch - WINDOW_GAP, windowH, x, windowY, side, ec?.bands ? 0.035 : 0.012));
  }
  if (ec?.bands) {
    // Black surround behind the windows: the same margin all round (above, below and
    // beyond the end windows), with corners rounded by the window radius plus that margin
    const margin = RJ_WINDOW_MARGIN;
    const paneR = Math.min(0.14, (pitch - WINDOW_GAP) / 4, windowH / 4); // as in pane()
    const w = span - WINDOW_GAP + 2 * margin;
    const h = windowH + 2 * margin;
    // Depth-biased towards the camera, so it never fights the livery underneath (which
    // a small gap alone can't prevent far away, where depth precision is coarse)
    const black = mat(0x111214, { roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    for (const side of [-1, 1]) {
      const geo = new THREE.ShapeGeometry(roundedRect(w, h, paneR + margin) as THREE.Shape, 8);
      if (side < 0) geo.rotateY(Math.PI);
      g.add(mesh(geo, black, windowsMid, windowY, side * (sideZ0 + 0.02))); // clear of the livery layers (≤ 5 mm)
    }
  }
  if (cab) {
    // The ordinary body (bands, stripes, roof) stops where the cab nose begins
    for (const o of [...g.children]) {
      if (!(o instanceof THREE.Mesh)) continue;
      const geo = o.geometry as THREE.BufferGeometry;
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      const minX = bb.min.x + o.position.x;
      const maxX = bb.max.x + o.position.x;
      const cut = cabStart + roofRise; // where the nose's rounded corners meet the sides
      if (maxX - minX < 0.6 * L || bb.min.y + o.position.y < BODY_BOTTOM - 0.01 || minX > cut) continue;
      const k = (maxX - cut) / (maxX - minX);
      geo.translate(-maxX + o.position.x, 0, 0).scale(k, 1, 1).translate(maxX - o.position.x, 0, 0);
      // The roof's end follows the nose's rounded top edge: back to cabStart in the middle
      if (o === roofMesh || o === roofStripe) curveRoofEnd(geo, cut - o.position.x, -1, bodyW / 2, roofRise, true);
    }
    // The cab's side window stops short of whatever comes next: the inner door, or the
    // first passenger window (with the usual gap between windows)
    const nextThing = rearDoorX !== null ? rearDoorX - doorW / 2 : windowsFrom + RJ_WINDOW_MARGIN;
    cabWindowLen = buildCabNose(g, { xEnd: -L / 2, cabStart, floor: BODY_BOTTOM, eaves, roofRise, bodyW, glass, windowEnd: nextThing - WINDOW_GAP, livery: ec! });
  }

  // Lettering along the blue band on both sides, in the same raised capitals as the station walls
  const letterMat = mat(ec ? ec.letters : 0xf3ecd2, { roughness: 0.5 });
  const letterCap = 0.328;
  const geo = letterGeometry(letterFont(), stock.lettering, {
    capHeight: letterCap,
    depth: 0.004, // flat on the surface
    tracking: 0.12,
    maxWidth: span + 2 * WINDOW_GAP - 0.41, // between the doors
  });
  if (geo) {
    // Centred vertically: Railjet, in the anthracite below the red stripe; EC, between the
    // red stripe and the grey window band; classic, between the cream line and the beige band
    const mid = ec?.bands
      ? (BODY_BOTTOM + (RJ_STRIPE_Y - RJ_STRIPE_H / 2)) / 2
      : ec
        ? (BODY_BOTTOM + 0.2 + EC_BAND_BOTTOM) / 2
        : (floor + 0.297 + beltline) / 2;
    // Just outside the outermost livery layer (the Railjet's anthracite band, 5 mm proud)
    addSideLetters(g, geo, letterMat, windowsMid, mid - letterCap / 2, sideZ + 0.012);
  }

  // Two bogies, or a single axle at each end on a short coach
  const axles = carriageAxles(L);
  const pivot = axles.xs.length === 4 ? (axles.xs[0] + axles.xs[1]) / 2 : axles.xs[0]; // bogie centre, or the axle
  const running = addWheels(g, axles.xs, false, undefined, CARRIAGE_WHEEL_R);
  running.wheels.push(...carriageRunningGear(g, axles.xs));
  return { obj: g, offset, ...running, buffers, rearBuffers, pivot, cabWindowLen };
}

/**
 * What joins a carriage's wheels to the body: bogie side frames and a bolster, or on a
 * two-axle coach an axle box and spring hanger above each wheel. They follow the track
 * as the wheels do (placeTrain), not turning with them.
 */
function carriageRunningGear(g: THREE.Group, xs: number[]): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const frameMat = mat(0x2a2d31, { roughness: 0.7 });
  const hubY = RAIL_TOP + CARRIAGE_WHEEL_R;
  const add = (o: THREE.Object3D, axleX: number, offZ: number) => {
    // radius Infinity: placeTrain's wheel spin leaves it unturned; offZ: distance out from the track's centre line
    Object.assign(o.userData, { axleX, side: Math.sign(offZ) || 1, offZ, follow: true, radius: Infinity });
    g.add(o);
    out.push(o);
  };
  const frameZ = consist.wheelZ + 0.16;
  if (xs.length === 4) {
    for (const [a, b] of [[xs[0], xs[1]], [xs[2], xs[3]]]) {
      const cx = (a + b) / 2;
      const len = Math.abs(a - b) + 2 * CARRIAGE_WHEEL_R + 0.3;
      for (const side of [-1, 1]) {
        const frame = new THREE.Group();
        frame.add(box(len, 0.32, 0.12, frameMat, 0, 0, 0)); // the side frame, through the axle boxes
        frame.add(box(0.5, 0.32, 0.14, frameMat, 0, 0.3, 0)); // spring nest up to the bolster
        frame.position.set(cx, hubY, side * frameZ);
        add(frame, cx, side * frameZ);
      }
      const bolster = box(0.6, BODY_BOTTOM - (hubY + 0.46), 2 * frameZ + 0.12, frameMat);
      bolster.position.set(cx, (BODY_BOTTOM + hubY + 0.46) / 2, 0);
      add(bolster, cx, 0);
    }
  } else {
    for (const x of xs) {
      for (const side of [-1, 1]) {
        const hanger = new THREE.Group();
        hanger.add(box(0.36, 0.3, 0.14, frameMat, 0, 0, 0)); // axle box
        hanger.add(box(1.4, 0.12, 0.12, frameMat, 0, 0.24, 0)); // leaf spring
        hanger.add(box(0.12, BODY_BOTTOM - hubY - 0.24, 0.12, frameMat, 0, (BODY_BOTTOM - hubY + 0.24) / 2, 0)); // hanger up to the underframe
        hanger.position.set(x, hubY, side * frameZ);
        add(hanger, x, side * frameZ);
      }
    }
  }
  return out;
}

/** The coaches built by makeCarriage: classic DB ones, or with a modern livery the EC and Railjet ones. */
export const COACHES: CoachType = {
  build: makeCarriage,
  doors: (c) => [-doorCentre(c.len), doorCentre(c.len)],
};
