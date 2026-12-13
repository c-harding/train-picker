import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { drawSignCanvas, type SignMode } from './sign';
import { letterGeometry, loadLetterFont } from './wallLetters';
import { brick, brickWorld, tiles } from './materials';
import { arcSlab, bias, box, mat, mesh } from './util';
import { myName } from './names';
import { platformHeight, stopsAlong, trainLength } from './lineNeeds';
import { state, type Station } from './state';
import { BED_TOP, LEAD_BED_TOP, HOME_PLATFORM_INNER, HOME_PLATFORM_OUTER, PLATFORM_INNER, PLATFORM_OUTER, RAMP_LEN, runTrack } from './layout';
import { loopPoint } from './loop';
import { RAIL_TOP } from './railway';
import { tramStops } from './tramStop';
import { REVERSED, snowWhite } from './scene';

export const HOME_COLOR = 0x8e44ad;
export const STATION_COLORS =[0xe74c3c, 0x3498db, 0x27ae60, 0x9b59b6, 0xf39c12, 0x16a085, 0xd35400, 0x2c3e50];

// ---------------------------------------------------------------------------
// Station signs
// ---------------------------------------------------------------------------

/** World-space height of a name board; its width follows the text. */
const SIGN_HEIGHT = 1.64;
/**
 * Name board scale: grows with big rings so the boards stay readable in the overview.
 * Set by buildWorld before the stations are made.
 */
let signScale = 1;
export function setSignScale(v: typeof signScale): void {
  signScale = v;
}
export const signHeight = () => SIGN_HEIGHT * signScale;
/** Extra clearance between the roof and a board's bottom edge (grows with the board). */
const SIGN_GAP = 0.82;
/** Height of a board's centre: its bottom sits a little above the roof, however big it is. */
export const signCentreY = () => SIGN_Y - SIGN_HEIGHT / 2 + SIGN_GAP * signScale + signHeight() / 2;

/** (?reverse) A texture of lettering drawn flipped, so it reads the right way round in the mirrored picture. */
function readable(tex: THREE.Texture): THREE.Texture {
  if (REVERSED) [tex.repeat.x, tex.offset.x] = [-1, 1];
  return tex;
}

export function drawSign(st: Station, mode: SignMode, force = false): void {
  if (st.mode === mode && !force) return;
  st.mode = mode;
  const canvas = drawSignCanvas(st.name, mode);
  const tex = readable(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  // Canvas size changes with the text, so use a fresh texture rather than resizing one.
  st.sign.material.map?.dispose();
  st.sign.material.map = tex;
  st.sign.material.needsUpdate = true;
  const h = signHeight();
  st.sign.scale.set((h * canvas.width) / canvas.height, h, 1);
  st.sign.position.y = signCentreY();
  // The platform boards never get the winner's yellow frame: that's for the floating board
  if (st.boards.length) {
    const plain = mode === 'winner' ? drawSignCanvas(st.name, 'normal') : canvas;
    const plainTex = plain === canvas ? tex : readable(new THREE.CanvasTexture(plain));
    plainTex.colorSpace = THREE.SRGBColorSpace;
    plainTex.anisotropy = 4;
    for (const b of [...st.boards, ...st.oppositeBoards]) fillBoard(b, plain, plainTex);
  }
  drawWallLabel(st);
}

/** Rectangular window: bottom edge height above the platform, glass size. */
export const WINDOW = { sill: 0.82, halfW: 0.533, h: 1.066 };
/** The station's name on the building's front: its letters' bottom above the platform, just above the windows (their frames' tops). */
const WALL_LABEL_BOTTOM = WINDOW.sill + WINDOW.h + 0.103 + 0.287;
const BOARD_H = 0.5;
/**
 * Platform name boards, between two grey metal posts on the ground just behind the platform's back
 * edge (local z = 0), facing the track (+z): their height, bottom (their tops 10 cm below the name on
 * the building), the posts' width and how far behind the edge they stand.
 */
export const BOARD = { h: BOARD_H, bottom: WALL_LABEL_BOTTOM - 0.1 - BOARD_H, post: 0.08, behind: 0.08 };

function fillBoard(b: THREE.Group, canvas: HTMLCanvasElement, tex: THREE.Texture): void {
  for (const c of [...b.children]) {
    b.remove(c);
    (c as THREE.Mesh).geometry?.dispose();
  }
  const { h, post } = BOARD;
  const w = (h * canvas.width) / canvas.height;
  const y = platformHeight() + BOARD.bottom + h / 2;
  // (drawn over the board's edges at any distance: they're only 1 mm behind)
  const face = mat(0xffffff, { map: tex, roughness: 0.5, ...bias(4) });
  for (const side of [1, -1]) {
    const m = mesh(new THREE.PlaneGeometry(w, h), face, 0, y, side * 0.016);
    if (side < 0) m.rotation.y = Math.PI;
    b.add(m);
  }
  b.add(box(w, h, 0.03, mat(0x0c1a63, { roughness: 0.5 }), 0, y, 0)); // the board's edges
  const metal = mat(0x9aa0a6, { roughness: 0.4, metalness: 0.6 });
  const top = y + h / 2 + 0.05;
  for (const e of [-1, 1]) b.add(box(post, top, post, metal, e * (w / 2 + post / 2), top / 2, 0));
}

/** Wall lettering, capitals between the window tops and the eaves; nearly flat, as deep letters read as slabs edge-on. */
const WALL_LETTERS = { capHeight: 0.533, depth: 0.01, tracking: 0.12 };

function drawWallLabel(st: Station): void {
  if (st.wallLabelName === st.name) return;
  const name = (st.wallLabelName = st.name);
  loadLetterFont()
    .then((font) => {
      if (st.wallLabelName !== name) return; // renamed meanwhile
      const geo = letterGeometry(font, name, { ...WALL_LETTERS, maxWidth: BUILDING.w - 0.41 });
      st.wallLabel.geometry.dispose();
      st.wallLabel.geometry = geo ?? new THREE.BufferGeometry();
      const sideGeo = letterGeometry(font, name, { ...WALL_LETTERS, maxWidth: BUILDING.d - 0.41 }) ?? new THREE.BufferGeometry();
      st.sideLabels[0].geometry.dispose();
      for (const m of st.sideLabels) m.geometry = sideGeo;
    })
    .catch((err) => console.warn('Wall lettering font failed to load', err));
}


/** A rectangular sash window on the front face (z = front): white frame, glazing bars and sill. */
function rectWindow(x: number, y: number, front: number, glass: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const white = mat(0xf4f1ea);
  const { halfW, h } = WINDOW;
  // Four panes set back in a white frame: the frame and glazing bars stand proud of the glass
  const W2 = halfW * 2;
  const rim = 0.1025; // the frame's width round the outside
  const bar = 0.051; // glazing bars
  const depth = 0.082;
  const barY = h * 0.6;
  g.add(box(W2, h, 0.03, glass, 0, h / 2, 0.015)); // the glass, back in the frame
  g.add(box(W2 + 2 * rim, rim, depth, white, 0, h + rim / 2, depth / 2)); // top
  g.add(box(W2 + 2 * rim, rim, depth, white, 0, -rim / 2, depth / 2)); // bottom
  for (const e of [-1, 1]) g.add(box(rim, h, depth, white, e * (halfW + rim / 2), h / 2, depth / 2)); // sides
  g.add(box(bar, h, depth, white, 0, h / 2, depth / 2)); // vertical bar
  for (const e of [-1, 1]) g.add(box(halfW - bar / 2, bar, depth, white, (e * (halfW + bar / 2)) / 2, barY, depth / 2)); // horizontal bar, either side
  g.add(box(halfW * 2 + 0.369, 0.082, 0.185, white, 0, -0.144, 0.092)); // sill
  g.position.set(x, y, front);
  return g;
}

export const BUILDING = { w: 5.74, h: 4.45, d: 5.74, base: 0, z: -2.87 }; // square, its front on the platform's back edge
/** Height of the name board's centre, clear of the roof ridge and chimney. */
const SIGN_Y = BUILDING.h + BUILDING.d / 2 + 1.845;

/**
 * @param travelDir which way along the station's local x the train runs (+1 or -1);
 *   used to stand the waiting figure at its door (figureDoor)
 */
export function makeStation(name: string, color: number, travelDir: 1 | -1): Station {
  const g = new THREE.Group();
  const accentMat = mat(color); // door and the waiting figure
  const glassMat = mat(0x2c3e50, { roughness: 0.25, metalness: 0.2 });

  // Local frame: +X along the track, +Z towards the track, origin on the platform's back edge.
  // The platform itself is built separately (see addRingPlatform) so it can follow the curve.
  const { w, h, d, base, z } = BUILDING;
  const top = base + h;
  const front = z + d / 2;

  // Brick walls. Box faces: +x, -x, +y, -y, +z, -z
  const sideBrick = brick(d, h);
  const longBrick = brick(w, h);
  const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
    sideBrick,
    sideBrick,
    longBrick,
    longBrick,
    longBrick,
    longBrick,
  ]);
  walls.position.set(0, base + h / 2, z);
  walls.castShadow = walls.receiveShadow = true;
  g.add(walls);

  // Brick gables: a 45° triangular prism along the building, under the roof
  const rise = d / 2;
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-d / 2, 0);
  gableShape.lineTo(d / 2, 0);
  gableShape.lineTo(0, rise);
  gableShape.closePath();
  const gable = new THREE.ExtrudeGeometry(gableShape, { depth: w, bevelEnabled: false })
    .rotateY(Math.PI / 2)
    .translate(-w / 2, top, z);
  g.add(mesh(gable, brickWorld()));

  // Slate-tiled roof: two slabs meeting at the ridge, overhanging the walls
  const overhang = 0.103;
  const roofLen = w + 0.205;
  const slope = (d / 2 + overhang) * Math.SQRT2 + 0.062;
  const roofMat = tiles(roofLen, slope);
  for (const side of [1, -1]) {
    const slab = box(roofLen, 0.123, slope, roofMat);
    slab.rotation.x = side * (Math.PI / 4);
    // Centre of the slope, nudged outwards by half the slab thickness
    const run = slope / 2 / Math.SQRT2;
    slab.position.set(0, top + rise - run + 0.062 * Math.SQRT1_2, z + side * (run + 0.062 * Math.SQRT1_2));
    g.add(slab);
    // Snow lying on it (snow mode only), just above the tiles
    const snowLayer = box(roofLen + 0.04, 0.1, slope + 0.02, snowWhite);
    snowLayer.rotation.x = slab.rotation.x;
    snowLayer.position.copy(slab.position).add(new THREE.Vector3(0, Math.SQRT1_2, side * Math.SQRT1_2).multiplyScalar(0.11));
    snowLayer.userData.snowOnly = true;
    g.add(snowLayer);
  }
  g.add(box(roofLen, 0.164, 0.287, mat(0x2b2f33), 0, top + rise + 0.082, z)); // ridge
  g.add(box(0.451, 1.128, 0.451, brick(0.451, 1.128), 1.23, top + rise - 0.103, z - 0.513)); // chimney
  // Its cap: a concrete slab standing a little proud of the brick all round, the flue open through
  // its middle, dark inside (a frame round the opening, the flue's sooty bottom a little way down)
  {
    const [cx, cz, cy] = [1.23, z - 0.513, top + rise - 0.103 + 1.128 / 2];
    const [W, flue, h] = [0.511, 0.2, 0.07];
    const concrete = mat(0x9c9890, { roughness: 0.9 });
    const side = (W - flue) / 2;
    // (snow on the rim in snow mode, as on the roof; none in the flue, which is warm)
    const S = 0.05;
    for (const e of [-1, 1]) {
      for (const [w, d, x, zz] of [[W, side, cx, cz + e * (flue + side) / 2], [side, flue, cx + e * (flue + side) / 2, cz]]) {
        g.add(box(w, h, d, concrete, x, cy + h / 2, zz));
        const snow = box(w + 0.01, S, d, snowWhite, x, cy + h + S / 2, zz);
        snow.userData.snowOnly = true;
        g.add(snow);
      }
    }
    g.add(box(flue, 0.01, flue, mat(0x141210, { roughness: 1 }), cx, cy + 0.005, cz));
  }

  // Rectangular door in the person's colour, its top level with the window tops
  const doorH = WINDOW.sill + WINDOW.h;
  const white = mat(0xf4f1ea);
  g.add(box(1.107, doorH + 0.103, 0.062, white, 0, platformHeight() + (doorH + 0.103) / 2, front + 0.031)); // frame
  g.add(box(0.902, doorH, 0.082, accentMat, 0, platformHeight() + doorH / 2, front + 0.041)); // door
  for (const x of [-1.64, 1.64]) g.add(rectWindow(x, platformHeight() + WINDOW.sill, front, glassMat));

  // The person waiting on the platform
  const figure = new THREE.Group();
  figure.add(mesh(new THREE.CylinderGeometry(0.287, 0.369, 1.025, 12), accentMat, 0, 0.513, 0));
  figure.add(mesh(new THREE.SphereGeometry(0.287, 16, 12), mat(0xf5cba7), 0, 1.312, 0));
  // At figureDoor, near the building (ring stations re-place it along the curve: see buildWorld)
  figure.position.set(travelDir * figureDoor((w / 2 + trainLength() / 2) / 2), platformHeight(), front + FIGURE_FROM_BACK);
  g.add(figure);

  // Name board, always facing the camera
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false }));
  sign.position.set(0, SIGN_Y, z);
  g.add(sign);

  // Station name in raised white capitals, centred in the band between the window tops and the eaves
  const wallLabel = new THREE.Mesh(
    new THREE.BufferGeometry(), // filled in by drawWallLabel once the font has loaded
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }),
  );
  wallLabel.position.set(0, platformHeight() + WALL_LABEL_BOTTOM, front); // just above the windows, plain wall above
  wallLabel.castShadow = true;
  if (REVERSED) wallLabel.scale.x = -1; // (its letters flipped back: see REVERSED)
  g.add(wallLabel);

  // DB name boards on posts, halfway between each end of the building and the start
  // of the platform's ramp (ring stations re-place them along the curve: see buildWorld)
  const boardX = (w / 2 + trainLength() / 2) / 2;
  const boards = [-1, 1].map((e) => {
    const b = new THREE.Group();
    b.name = 'platformBoard';
    b.position.set(e * boardX, 0, -BOARD.behind);
    g.add(b);
    return b;
  });

  // Three more for the opposite platform, with two tracks (placed by buildWorld)
  const oppositeBoards = [0, 1, 2].map(() => {
    const b = new THREE.Group();
    b.name = 'platformBoard';
    b.visible = false;
    g.add(b);
    return b;
  });

  // ...and on both end walls, at the same height, centred across them
  const sideLabels = [-1, 1].map((e) => {
    const m = new THREE.Mesh(new THREE.BufferGeometry(), wallLabel.material);
    m.position.set((e * w) / 2, wallLabel.position.y, z);
    m.rotation.y = (e * Math.PI) / 2; // local +z, the letters' front, facing out from the wall
    m.castShadow = true;
    if (REVERSED) m.scale.x = -1;
    g.add(m);
    return m;
  });

  const st: Station = { name, d: 0, group: g, figure, accentMat, sign, wallLabel, sideLabels, boards, oppositeBoards, color, mode: null };
  drawSign(st, 'normal');
  return st;
}

/** How far the waiting figure stays behind where the driver leans out, so it shows in that shot. */
const FIGURE_FROM_DRIVER = 8;
/**
 * The waiting figure's door: the frontmost at or behind the front name board (`boardAt` ahead
 * of the platform's middle) and FIGURE_FROM_DRIVER behind the driver; else the rear door. Along
 * the track, curving with radius r there (Infinity: straight).
 */
export function figureDoor(boardAt: number, r = Infinity): number {
  const { doors: all, doorSides, driver, rearDoor } = stopsAlong(r);
  // (only the doors on the platform's side: the train's right on the loop's inner track, its left on the outer)
  const platform = runTrack() === 2 ? -1 : 1;
  const doors = all.filter((_, i) => doorSides[i] === 0 || doorSides[i] === platform);
  const limit = Math.min(boardAt, driver - FIGURE_FROM_DRIVER);
  const behind = doors.filter((d) => d <= limit + 1e-6);
  if (behind.length) return Math.max(...behind);
  // (else the rearmost there is, or with none on this side the rear door)
  return doors.length && doorSides.some((s) => s) ? Math.min(...doors) : rearDoor;
}
/** How far the waiting figure stands in from the platform's back edge. */
export const FIGURE_FROM_BACK = 0.718;

const platformMat = () => mat(0xd8d2c4);
// Biased towards the camera: 3 mm proud of the platform is too little depth to resolve from far off
const edgeMat = () => mat(0xf2c94c, { ...bias(4) });

/** Curved platform on the inside of the ring, centred on ring angle a, len long at the track. */
export function addRingPlatform(parent: THREE.Object3D, R: number, a: number, len: number): void {
  const half = len / 2 / R;
  // Front edge follows the track. The back edge follows it too, at R - PLATFORM_INNER,
  // except along the front of the station building, where it runs straight.
  const rOut = R - PLATFORM_OUTER;
  const rBack = R - PLATFORM_INNER;
  const d = buildingHalfAngle(R);
  const at = (r: number, ang: number) => [r * Math.cos(ang), r * Math.sin(ang)] as const;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, rOut, a - half, a + half, false);
  shape.lineTo(...at(rBack, a + half));
  shape.absarc(0, 0, rBack, a + half, a + d, true);
  shape.lineTo(...at(rBack, a - d)); // straight, along the building's front
  shape.absarc(0, 0, rBack, a - d, a - half, true);
  shape.closePath();
  const slab = new THREE.ExtrudeGeometry(shape, { depth: platformHeight(), bevelEnabled: false, curveSegments: 48 })
    .rotateX(Math.PI / 2)
    .translate(0, platformHeight(), 0);
  parent.add(mesh(slab, platformMat()));
  parent.add(
    // the yellow safety line, painted flush on the platform surface
    arcSlab(R - PLATFORM_OUTER - 0.287, R - PLATFORM_OUTER - 0.041, a - half, a + half, 0.003, edgeMat(), platformHeight()),
  );
  // Ramps off both ends, curving with the platform
  parent.add(curvedRamp(R, a + half, 1, rBack, rOut));
  parent.add(curvedRamp(R, a - half, -1, rBack, rOut));
  if (tramStops()) for (const dir of [1, -1] as const) parent.add(rampLine(R, a + dir * half, dir, R - PLATFORM_OUTER - 0.287, R - PLATFORM_OUTER - 0.041));
}
/** How low a ramp comes down: to the bed's top (its front edge on it), or at a tram stop to the rails' tops (the road surface's). */
const rampFoot = (bed: number) => (tramStops() ? RAIL_TOP : bed);
/** (tram stops) The yellow safety line carried on down a curved ramp (see curvedRamp), between radii rA and rB. */
function rampLine(R: number, start: number, dir: 1 | -1, rA: number, rB: number): THREE.Mesh {
  const sweep = RAMP_LEN / R;
  const steps = 12;
  const pos: number[] = [];
  const p = (r: number, i: number) => {
    const a = start + dir * (i / steps) * sweep;
    const y = platformHeight() - (platformHeight() - rampFoot(BED_TOP)) * (i / steps) + 0.0015;
    return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a));
  };
  for (let i = 0; i < steps; i++) {
    const [a, b, c, e] = [p(rA, i), p(rB, i), p(rB, i + 1), p(rA, i + 1)];
    const flip = b.clone().sub(a).cross(c.clone().sub(a)).y < 0;
    for (const v of flip ? [a, c, b, a, e, c] : [a, b, c, a, c, e]) pos.push(v.x, v.y, v.z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const m = mesh(geo, edgeMat());
  m.castShadow = false;
  return m;
}

/**
 * Curved platform outside a second track of radius R (two tracks), its front edge at radius
 * rFront, centred on ring angle a: len long on that track.
 */
export function addOuterRingPlatform(parent: THREE.Object3D, R: number, rFront: number, a: number, len: number, angleR = R): void {
  // (a tram stop's: the same angle round as the inner platform, radius angleR)
  const half = len / 2 / angleR;
  const rBack = rFront + PLATFORM_INNER - PLATFORM_OUTER;
  const shape = new THREE.Shape();
  // (wound the same way round as the inside platform's outline: the larger radius first)
  shape.absarc(0, 0, rBack, a - half, a + half, false);
  shape.absarc(0, 0, rFront, a + half, a - half, true);
  shape.closePath();
  const slab = new THREE.ExtrudeGeometry(shape, { depth: platformHeight(), bevelEnabled: false, curveSegments: 48 })
    .rotateX(Math.PI / 2)
    .translate(0, platformHeight(), 0);
  parent.add(mesh(slab, platformMat()));
  parent.add(arcSlab(rFront + 0.041, rFront + 0.287, a - half, a + half, 0.003, edgeMat(), platformHeight()));
  parent.add(curvedRamp(angleR, a + half, 1, rBack, rFront));
  parent.add(curvedRamp(angleR, a - half, -1, rBack, rFront));
  if (tramStops()) for (const dir of [1, -1] as const) parent.add(rampLine(angleR, a + dir * half, dir, rFront + 0.041, rFront + 0.287));
}

/** Angle either side of the station's centre covered by the building's front, on the platform's back edge. */
const buildingHalfAngle = (R: number) => Math.asin(BUILDING.w / 2 / (R - PLATFORM_INNER));
/**
 * The building's front, along the platform's back edge either side of the station's middle, for a
 * station where the loop's radius is r (0: straight): how far that reaches along the train's track,
 * and how far in from it the front stands (straight, so on a curve along a chord of the back edge).
 */
export function buildingFront(r: number): { half: number; inset: number } {
  if (!r) return { half: BUILDING.w / 2, inset: PLATFORM_INNER };
  const a = buildingHalfAngle(r);
  return { half: r * a, inset: r - (r - PLATFORM_INNER) * Math.cos(a) };
}

/**
 * (straight stations) A platform beside a straight of the loop, centred level with d: one train
 * long with a ramp off each end, on the side towards the loop's centre (−1) or away from it (1).
 * Its front edge is front(u) from the train's track at u along it (set back where the bed widens
 * near a curve), its back edge `back`. Each ramp slopes down to the bed's top, which reaches its
 * front edge (lower, it would sink below the bed), with an end face down to the ground.
 */
export function addLoopPlatform(parent: THREE.Object3D, d: number, side: 1 | -1, front: (u: number) => number, back: number): void {
  const H = platformHeight();
  const half = trainLength() / 2;
  const end = half + RAMP_LEN;
  /** The top's height at u: the platform's, sloping to the bed's top down each ramp. */
  const foot = rampFoot(BED_TOP);
  const top = (u: number) => foot + (H - foot) * THREE.MathUtils.clamp((end - Math.abs(u)) / RAMP_LEN, 0, 1);
  const n = Math.ceil((2 * end) / 0.5);
  const us = Array.from({ length: n + 1 }, (_, i) => -end + (2 * end * i) / n);
  for (const u of [-half, half]) if (!us.includes(u)) us.push(u);
  us.sort((a, b) => a - b);
  const at = (u: number, o: number, y: number) => {
    const q = loopPoint(d + u, side * o);
    return new THREE.Vector3(q.x, y, q.z);
  };
  // Each face a strip of quads, wound to face the way it should
  const pos: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, e: THREE.Vector3, facing: THREE.Vector3) => {
    const flip = b.clone().sub(a).cross(c.clone().sub(a)).dot(facing) < 0;
    for (const v of flip ? [a, c, b, a, e, c] : [a, b, c, a, c, e]) pos.push(v.x, v.y, v.z);
  };
  const up = new THREE.Vector3(0, 1, 0);
  const out = (u: number, o: number) => at(u, o + 1, 0).sub(at(u, o, 0)); // (away from the track)
  for (let i = 1; i < us.length; i++) {
    const [u0, u1] = [us[i - 1], us[i]];
    const [f0, f1] = [front(u0), front(u1)];
    quad(at(u0, f0, top(u0)), at(u1, f1, top(u1)), at(u1, back, top(u1)), at(u0, back, top(u0)), up); // top
    quad(at(u0, f0, 0), at(u1, f1, 0), at(u1, f1, top(u1)), at(u0, f0, top(u0)), out(u0, f0).negate()); // front face
    quad(at(u0, back, 0), at(u1, back, 0), at(u1, back, top(u1)), at(u0, back, top(u0)), out(u0, back)); // back face
  }
  // (each ramp's foot: the step from the bed's top down to the ground, facing on along the loop)
  for (const u of [-end, end]) {
    const on = at(u + Math.sign(u), front(u), 0).sub(at(u, front(u), 0));
    quad(at(u, front(u), 0), at(u, back, 0), at(u, back, foot), at(u, front(u), foot), on);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const slab = mesh(geo, platformMat());
  parent.add(slab);
  // The yellow safety line, painted flush, following the front edge along the platform (at a tram
  // stop on down its ramps too)
  const line: number[] = [];
  const flat = tramStops() ? us : us.filter((u) => Math.abs(u) <= half + 1e-9);
  for (let i = 1; i < flat.length; i++) {
    const [u0, u1] = [flat[i - 1], flat[i]];
    const [y0, y1] = [top(u0) + 0.0015, top(u1) + 0.0015];
    const [a, b, c, e] = [at(u0, front(u0) + 0.041, y0), at(u1, front(u1) + 0.041, y1), at(u1, front(u1) + 0.287, y1), at(u0, front(u0) + 0.287, y0)];
    const flip = b.clone().sub(a).cross(c.clone().sub(a)).y < 0;
    for (const v of flip ? [a, c, b, a, e, c] : [a, b, c, a, c, e]) line.push(v.x, v.y, v.z);
  }
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
  lineGeo.computeVertexNormals();
  parent.add(mesh(lineGeo, edgeMat()));
}

/**
 * Ramp continuing a curved platform (between radii rIn and rOut) round the ring from angle
 * `start`, in direction `dir` (+1 / -1), sloping from platform height over RAMP_LEN of track
 * (radius R) down to the bed's top, which reaches its front edge (lower, it would sink below the
 * bed), with an end face down to the ground.
 */
function curvedRamp(R: number, start: number, dir: 1 | -1, rIn: number, rOut: number): THREE.Mesh {
  const sweep = RAMP_LEN / R;
  const steps = 12;
  const p = (r: number, i: number, top: boolean) => {
    const a = start + dir * (i / steps) * sweep;
    const y = top ? platformHeight() - (platformHeight() - rampFoot(BED_TOP)) * (i / steps) : 0;
    return [r * Math.cos(a), y, r * Math.sin(a)];
  };
  // Each surface (slope, inner side, outer side) is curved, so it's smooth-shaded on
  // its own: flat-shaded facets would show as diagonal stripes along the triangle
  // splits. Separate surfaces keep crisp edges between them.
  const surface = (quads: (i: number) => number[][], n = steps) => {
    const tris: number[] = [];
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = quads(i);
      tris.push(...a, ...b, ...c, ...b, ...d, ...c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
    const merged = mergeVertices(g); // shared vertices, so normals average across the surface
    merged.computeVertexNormals();
    return merged;
  };
  const geo = mergeGeometries([
    surface((i) => [p(rIn, i, true), p(rOut, i, true), p(rIn, i + 1, true), p(rOut, i + 1, true)]), // slope
    surface((i) => [p(rIn, i, false), p(rIn, i, true), p(rIn, i + 1, false), p(rIn, i + 1, true)]), // inner side
    surface((i) => [p(rOut, i, false), p(rOut, i, true), p(rOut, i + 1, false), p(rOut, i + 1, true)]), // outer side
    surface(() => [p(rIn, steps, false), p(rOut, steps, false), p(rIn, steps, true), p(rOut, steps, true)], 1), // foot
  ])!;
  const m = mesh(geo, mat(0xd8d2c4, { side: THREE.DoubleSide }));
  // Double-sided, so casting would put its back faces into the shadow map and it
  // would shade itself in stripes (shadow acne). Its own shadow isn't visible anyway.
  m.castShadow = false;
  return m;
}

/**
 * Straight platform beside the lead-in (on the far side, beyond any second track: z < -R),
 * centred on x; with two tracks, a second one on the near side of the train's track, its
 * front edge `nearFront` from the track. Returns them as one group.
 */
export function addStraightPlatform(parent: THREE.Object3D, R: number, x: number, nearFront: number | null): THREE.Group {
  const out = new THREE.Group();
  parent.add(out);
  const depth = HOME_PLATFORM_INNER - HOME_PLATFORM_OUTER;
  // (front edge `front` from the track, reaching away from it: side -1 towards -z, +1 towards +z)
  const platform = (front: number, side: 1 | -1) => {
    const z = -R + side * (front + depth / 2);
    out.add(box(trainLength(), platformHeight(), depth, platformMat(), x, platformHeight() / 2, z));
    out.add(box(trainLength(), 0.003, 0.246, edgeMat(), x, platformHeight() + 0.0015, -R + side * (front + 0.164))); // safety line, painted flush
    out.add(platformRamp(x + trainLength() / 2, z, 0));
    out.add(platformRamp(x - trainLength() / 2, z, Math.PI));
    // (a tram stop's safety line on down its ramps)
    if (tramStops())
      for (const e of [-1, 1]) {
        const lz = -R + side * (front + 0.164);
        const [h0, h1] = [platformHeight(), rampFoot(LEAD_BED_TOP)];
        const len = Math.hypot(RAMP_LEN, h0 - h1);
        const line = box(len, 0.003, 0.246, edgeMat(), x + e * (trainLength() / 2 + RAMP_LEN / 2), (h0 + h1) / 2 + 0.0015, lz);
        line.rotation.z = -e * Math.atan2(h0 - h1, RAMP_LEN);
        line.castShadow = false;
        out.add(line);
      }
  };
  platform(HOME_PLATFORM_OUTER, -1);
  if (nearFront !== null) platform(nearFront, 1);
  return out;
}

/**
 * Wedge sloping from platform height down to the lead-in's bed top, which reaches its front edge,
 * with an end face down to the ground. Placed at the middle of a platform end; yaw points its
 * local +X (downhill) away from the platform.
 */
function platformRamp(x: number, z: number, yaw: number): THREE.Mesh {
  const depth = PLATFORM_INNER - PLATFORM_OUTER;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(RAMP_LEN, 0);
  shape.lineTo(RAMP_LEN, rampFoot(LEAD_BED_TOP));
  shape.lineTo(0, platformHeight());
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
  const ramp = mesh(geo, platformMat(), x, 0, z);
  ramp.rotation.y = yaw;
  return ramp;
}
export let stations: Station[] = [];
export function setStations(v: typeof stations): void {
  stations = v;
}
export let homeStation: Station | null = null;
export function setHomeStation(v: typeof homeStation): void {
  homeStation = v;
}
let homePlatform: THREE.Group | null = null;
export function setHomePlatform(v: typeof homePlatform): void {
  homePlatform = v;
}
/** The home station (building, signs, platform) shows only once you've given your name; the train stops there either way. */
export function showHomeStation(): void {
  const shown = !!myName;
  if (homeStation) homeStation.group.visible = shown;
  if (homePlatform) homePlatform.visible = shown;
}

export function refreshStations(): void {
  for (const st of stations) {
    const mode: SignMode =
      st === state.winner ? 'winner' : state.removeAfterPick && state.picked.has(st.name) ? 'done' : 'normal';
    drawSign(st, mode);
  }
}

export function animateStations(time: number): void {
  for (const st of stations) {
    const isWinner = st === state.winner;
    // The picked person jumps, landing back on the platform
    st.figure.position.y = platformHeight() + (isWinner ? Math.abs(Math.sin(time * 6)) * 0.718 : 0);
    st.accentMat.emissive.setHex(isWinner ? 0xffd54f : 0x000000);
    st.accentMat.emissiveIntensity = isWinner ? 0.3 + 0.3 * Math.sin(time * 5) : 0;
  }
}
