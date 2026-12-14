import * as THREE from 'three';
import { boards, boardsWorld, brick, brickWorld, brownTiles, tiles } from './materials';
import { box, mat, mesh } from './util';
import { snowWhite } from './scene';

// The station buildings' styles: each builds the building itself (walls, gables, roof, chimney, door
// and windows) round the same footprint, so the platforms, boards, labels and the waiting figure
// (see makeStation) fit any of them. A line names its style in its needs (LineNeeds.stations.style).

/** The building: square, its front on the platform's back edge (local +z towards the track). */
export const BUILDING = { w: 5.74, h: 4.45, d: 5.74, base: 0, z: -2.87 };
/** Rectangular window: bottom edge height above the platform, glass size. */
export const WINDOW = { sill: 0.82, halfW: 0.533, h: 1.066 };

/** What a style builds round: the platform's height, the person's colour (the door) and the glass. */
export interface StationFrame {
  platformY: number;
  accent: THREE.Material;
  glass: THREE.Material;
}
export interface StationStyle {
  /** Its name, for the debug panel. */
  name: string;
  build(f: StationFrame): THREE.Group;
}

/** A rectangular sash window facing +z, its glass's bottom at y: white frame, glazing bars and sill. */
function rectWindow(x: number, y: number, glass: THREE.Material): THREE.Group {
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
  g.position.set(x, y, 0);
  return g;
}

/** Louvred shutters, folded back against the wall either side of a window (see rectWindow). */
function shutters(g: THREE.Group, color: number): void {
  const { halfW, h } = WINDOW;
  const rim = 0.1025;
  const [sw, sh, t] = [halfW + 0.04, h + 2 * rim, 0.04];
  const leaf = mat(color, { roughness: 0.7 });
  const slat = mat(new THREE.Color(color).multiplyScalar(0.72).getHex(), { roughness: 0.7 });
  const n = 9;
  for (const e of [-1, 1]) {
    const x = e * (halfW + rim + 0.02 + sw / 2);
    g.add(box(sw, sh, t, leaf, x, h / 2, t / 2));
    // (the louvres: dark lines across, between a frame round the leaf)
    for (let i = 1; i <= n; i++) g.add(box(sw - 0.1, 0.02, 0.012, slat, x, -rim + 0.08 + (i * (sh - 0.16)) / (n + 1), t + 0.006));
  }
}

/** A building's faces, each as a group on the wall's face looking out from it (local +z out, +x along it). */
type Face = 'front' | 'back' | 'left' | 'right';
function onFace(g: THREE.Group, face: Face): THREE.Group {
  const { w, d, z } = BUILDING;
  const f = new THREE.Group();
  if (face === 'front') f.position.set(0, 0, z + d / 2);
  else if (face === 'back') [f.position.z, f.rotation.y] = [z - d / 2, Math.PI];
  else {
    const e = face === 'right' ? 1 : -1;
    f.position.set((e * w) / 2, 0, z);
    f.rotation.y = (e * Math.PI) / 2;
  }
  g.add(f);
  return f;
}

/** What a style makes of the building (see building): its materials and colours, where its door and front windows go. */
interface Look {
  walls: THREE.Material[];
  gables: THREE.Material;
  roof: (w: number, h: number) => THREE.Material;
  ridge: number;
  chimney: THREE.Material;
  /** The door's x along the front, its frame's colour; the front's windows. */
  door: { x: number; frame: number };
  front: number[];
  /** Shutters' colour, if the windows have any. */
  shutters: number | null;
  /** A concrete plinth's colour, round the walls' foot up to the platform's height. */
  plinth: number | null;
  /** Corner posts' colour, if any. */
  corners: number | null;
}

/** Either side of the middle, as on the front. */
const PAIR = [-1.64, 1.64];

function building(f: StationFrame, o: Look): THREE.Group {
  const g = new THREE.Group();
  const { w, h, d, base, z } = BUILDING;
  const top = base + h;

  // Walls. Box faces: +x, -x, +y, -y, +z, -z
  const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), o.walls);
  walls.position.set(0, base + h / 2, z);
  walls.castShadow = walls.receiveShadow = true;
  g.add(walls);
  if (o.plinth !== null) {
    const ph = Math.max(f.platformY, 0.05);
    g.add(box(w + 0.05, ph, d + 0.05, mat(o.plinth, { roughness: 0.9 }), 0, ph / 2, z));
  }
  if (o.corners !== null) {
    const post = mat(o.corners, { roughness: 0.85 });
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) g.add(box(0.16, h, 0.16, post, (ex * w) / 2, base + h / 2, z + (ez * d) / 2));
  }

  // Gables: a 45° triangular prism along the building, under the roof
  const rise = d / 2;
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-d / 2, 0);
  gableShape.lineTo(d / 2, 0);
  gableShape.lineTo(0, rise);
  gableShape.closePath();
  const gable = new THREE.ExtrudeGeometry(gableShape, { depth: w, bevelEnabled: false })
    .rotateY(Math.PI / 2)
    .translate(-w / 2, top, z);
  g.add(mesh(gable, o.gables));

  // Roof: two slabs meeting at the ridge, overhanging the walls
  const overhang = 0.103;
  const roofLen = w + 0.205;
  const slope = (d / 2 + overhang) * Math.SQRT2 + 0.062;
  const roofMat = o.roof(roofLen, slope);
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
  g.add(box(roofLen, 0.164, 0.287, mat(o.ridge), 0, top + rise + 0.082, z)); // ridge
  g.add(box(0.451, 1.128, 0.451, o.chimney, 1.23, top + rise - 0.103, z - 0.513)); // chimney
  // Its cap: a concrete slab standing a little proud of the chimney all round, the flue open through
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

  // The door in the person's colour, its top level with the window tops
  const doorH = WINDOW.sill + WINDOW.h;
  const front = onFace(g, 'front');
  front.add(box(1.107, doorH + 0.103, 0.062, mat(o.door.frame), o.door.x, f.platformY + (doorH + 0.103) / 2, 0.031)); // frame
  front.add(box(0.902, doorH, 0.082, f.accent, o.door.x, f.platformY + doorH / 2, 0.041)); // door
  const sill = f.platformY + WINDOW.sill;
  const windowAt = (face: THREE.Group, x: number, y: number) => {
    const win = rectWindow(x, y, f.glass);
    if (o.shutters !== null) shutters(win, o.shutters);
    face.add(win);
  };
  for (const x of o.front) windowAt(front, x, sill);
  // Two windows on the back and on each end wall, level with the front's; on the end walls one more
  // above the name, in the gable
  for (const x of PAIR) windowAt(onFace(g, 'back'), x, sill);
  for (const side of ['left', 'right'] as const) {
    const face = onFace(g, side);
    for (const x of PAIR) windowAt(face, x, sill);
    windowAt(face, 0, top + 0.3);
  }
  return g;
}

/** Red brick under slate, the door in the middle of the front between two windows. */
export const BRICK: StationStyle = {
  name: 'brick',
  build: (f) =>
    building(f, {
      walls: [brick(BUILDING.d, BUILDING.h), brick(BUILDING.d, BUILDING.h), ...Array(4).fill(brick(BUILDING.w, BUILDING.h))],
      gables: brickWorld(),
      roof: tiles,
      ridge: 0x2b2f33,
      chimney: brick(0.451, 1.128),
      door: { x: 0, frame: 0xf4f1ea },
      front: PAIR,
      shutters: null,
      plinth: null,
      corners: null,
    }),
};

/**
 * The Rhaetian Railway's: dark-stained timber boarding on a white concrete plinth as high as the platform, dark corner posts, green
 * louvred shutters, brown metal tiles and a concrete chimney; the door to one side of the front, a
 * window beside it.
 */
export const RHB_WOOD: StationStyle = {
  name: 'rhb-wood',
  build: (f) =>
    building(f, {
      walls: [boards(BUILDING.d, BUILDING.h), boards(BUILDING.d, BUILDING.h), ...Array(4).fill(boards(BUILDING.w, BUILDING.h))],
      gables: boardsWorld(),
      roof: brownTiles,
      ridge: 0x3b2c23,
      chimney: mat(0xb9b5ad, { roughness: 0.9 }),
      door: { x: -1.6, frame: 0x3a2618 },
      front: [1.0],
      shutters: 0x2f9e68,
      plinth: 0xeceae4,
      corners: 0x2e1d12,
    }),
};
