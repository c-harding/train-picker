import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Terrain } from './terrain';
import { mat, mulberry32, TAU } from './util';
import { OUTER_PLATFORM_EDGE, HOME_PLATFORM_INNER, PLATFORM_INNER, PLATFORM_OUTER, TRACK_SPACING, TRACKS } from './layout';
import { snowWhite } from './scene';
import { overviewDistance } from './camera';
import { scenery, TREE_CELL } from './cameraState';
import { BUILDING } from './stations';
import { loopNearest } from './loop';

/**
 * Lowest angle above the horizontal the camera looks at its focus from (controls.maxPolarAngle):
 * trees outside the track stay under a cone of this angle rising from it, so never block it.
 */
const VIEW_CONE_ANGLE = Math.PI / 2 - Math.PI * 0.47;
/** Clear strip just outside the track (trees off the ballast and out of the overhead line's masts). */
const OUTER_TRACK_CLEAR = 3.5;
/** A tree's top and its widest radius (before scaling). */
const TREE_TOP = 4.83;
const TREE_RADIUS = 1.538;
/** How much further the outer ground and the forest reach than the detailed ground: 10× the area. */
export const WORLD_SCALE = Math.sqrt(10);
/** Most trees there may be (beyond that the forest thins from its outside in). */
const TREE_MAX = 40000;
const TREE_DENSITY = 1 / 109; // trees per square metre of free ground
/** The forest's leaves, tile by tile, with their summer colours (for tinting in snow mode). */
export let forestLeafTiles: { mesh: THREE.InstancedMesh; colors: THREE.Color[] }[] = [];
export function setForestLeafTiles(v: typeof forestLeafTiles): void {
  forestLeafTiles = v;
}
const LEAF_COLORS = [0x2e8b57, 0x3c9d4e, 0x4caf50, 0x2f7d4a].map((c) => new THREE.Color(c));

/**
 * Trees scattered evenly by area over the whole visible map, inside the ring and well
 * beyond it, keeping clear of the track, stations and lead-in.
 */
export function makeForest(R: number, terrain: Terrain): THREE.Group {
  const rand = mulberry32(1234);
  // How far out it reaches: as far as can be seen through the fog from the overview
  // (see updateFog), and never past the WORLD_SCALE edge
  const back = overviewDistance();
  const fogNear = Math.max(scenery.fogBase.near, back + R * 1.2);
  const seen = back + fogNear + (scenery.fogBase.far - scenery.fogBase.near);
  const reach = Math.min((R * 2.5 + 61.5) * WORLD_SCALE, seen);
  // At most TREE_MAX trees: full density out to 70% of the edge, thinning to none at
  // the edge, the edge brought in as needed
  const capEdge = (() => {
    // Expected trees out to edge e: full density over 0.49 of the disc, the linear falloff
    // from 0.7e to e worth another 0.24
    const count = (e: number) => TREE_DENSITY * Math.PI * e * e * 0.73;
    let lo = 0;
    let hi = reach;
    if (count(reach) <= TREE_MAX) return reach;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (count(m) > TREE_MAX) hi = m;
      else lo = m;
    }
    return lo;
  })();
  const maxR = capEdge;
  const thinFrom = reach === capEdge ? Infinity : 0.7 * maxR;
  const coneSlope = Math.tan(VIEW_CONE_ANGLE);
  // Distance to the nearest point on the track: the ring, or the lead-in's straight from the
  // portal to the junction (beyond the portal it's underground, so the hill keeps its trees)
  // (two tracks: the outer one, R2 and along z = −R2, is the nearer)
  const R2 = R + TRACK_SPACING;
  const toTrack = (x: number, z: number) => {
    const ring = Math.abs(loopNearest(x, z).o - TRACK_SPACING);
    if (x < terrain.portalX) return ring;
    return Math.min(ring, Math.hypot(x - Math.min(x, 0), z + R2));
  };
  // The strip kept clear outside the ring: with two tracks, past the outer platforms
  const outerClear = TRACKS === 2 ? Math.max(OUTER_TRACK_CLEAR, OUTER_PLATFORM_EDGE + PLATFORM_INNER - PLATFORM_OUTER + 1) : OUTER_TRACK_CLEAR;
  const blocked = (x: number, z: number, top: number, radius: number) => {
    // (how far out from the train's loop track: negative inside it)
    const o = loopNearest(x, z).o;
    // Loop and inner stations, and a strip just outside the track
    if (o > -PLATFORM_INNER - BUILDING.d - 3.075 && o < TRACK_SPACING + outerClear) return true;
    // Outside the loop: under the view cone, measured to the tree's nearest edge
    if (o >= 0 && top > coneSlope * Math.max(0, toTrack(x, z) - radius)) return true;
    // lead-in, home station and the cutting (wide near the portal, where the cutting is deepest)
    // (centred between two tracks, and as much wider, near the portal)
    const mid = TRACK_SPACING / 2;
    const nearLead = x < terrain.portalX + 8.2 ? Math.abs(z + R + mid) < 10.25 + mid : Math.abs(z + R) < HOME_PLATFORM_INNER + BUILDING.d + 3.075;
    if (x < 4.1 && x > terrain.portalX - 4.1 && nearLead) return true;
    return false;
  };

  const dummy = new THREE.Object3D();
  const matrices: THREE.Matrix4[] = [];
  scenery.treeGrid = new Map();
  const colors: THREE.Color[] = [];
  const attempts = Math.round(Math.PI * maxR * maxR * TREE_DENSITY);
  for (let i = 0; i < attempts; i++) {
    const r = Math.sqrt(rand()) * maxR; // sqrt => uniform over the disc's area
    const a = rand() * TAU;
    const keep = rand(); // for the thinning towards the edge
    const x = r * Math.cos(a);
    const z = r * Math.sin(a);
    const s = 0.6 + rand() * 0.9;
    const tall = 0.85 + rand() * 0.35;
    const spin = rand() * TAU;
    const color = LEAF_COLORS[Math.floor(rand() * LEAF_COLORS.length)];
    if (r > thinFrom && keep > (maxR - r) / (maxR - thinFrom)) continue;
    const base = terrain.height(x, z) - 0.103;
    // The view cone compares the tree's own height, not counting the ground it stands on
    if (blocked(x, z, TREE_TOP * s * tall, TREE_RADIUS * s)) continue;
    dummy.position.set(x, base, z);
    const key = `${Math.floor(x / TREE_CELL)},${Math.floor(z / TREE_CELL)}`;
    if (!scenery.treeGrid.has(key)) scenery.treeGrid.set(key, []);
    scenery.treeGrid.get(key)!.push({ x, z, r: TREE_RADIUS * s * 0.75, top: base + TREE_TOP * s * tall });
    dummy.rotation.set(0, spin, 0);
    dummy.scale.set(s, s * tall, s);
    dummy.updateMatrix();
    matrices.push(dummy.matrix.clone());
    colors.push(color);
  }

  // The trunk carries on into the ground, so on a slope it never stands clear on its downhill side
  const SUNK = 2;
  const trunkGeo = new THREE.CylinderGeometry(0.246, 0.328 + (0.082 * SUNK) / 1.64, 1.64 + SUNK, 8).translate(0, (1.64 - SUNK) / 2, 0);
  const leafGeo = mergeGeometries([
    new THREE.ConeGeometry(1.538, 2.665, 10).translate(0, 2.563, 0),
    new THREE.ConeGeometry(1.128, 2.05, 10).translate(0, 3.793, 0),
  ])!;
  const r1 = (y: number) => (1.538 * (3.8955 - y)) / 2.665; // lower tier's radius at height y
  const capGeo = mergeGeometries([
    new THREE.ConeGeometry(0.6, 1.09, 10).translate(0, 4.83 - 0.545, 0),
    new THREE.CylinderGeometry(r1(2.55) * 1.04, r1(1.75) * 1.04, 0.8, 10, 1, true).translate(0, 2.15, 0),
  ])!;
  const trunkMat = mat(0x7b5a3a);
  const leafMat = mat(0xffffff);

  // In square tiles, each its own set of instanced meshes, so three.js can skip the
  // tiles out of view rather than drawing every tree every frame. Tiles grow with the
  // forest, to keep their number (and draw calls) bounded.
  const tile = Math.max(150, (2 * maxR) / 12);
  const byTile = new Map<string, number[]>();
  const p = new THREE.Vector3();
  matrices.forEach((m, i) => {
    p.setFromMatrixPosition(m);
    const key = `${Math.floor(p.x / tile)},${Math.floor(p.z / tile)}`;
    if (!byTile.has(key)) byTile.set(key, []);
    byTile.get(key)!.push(i);
  });
  const forest = new THREE.Group();
  forestLeafTiles = [];
  for (const ids of byTile.values()) {
    // Snow (shown in snow mode): a white cap on the top tier and a white ring on the
    // lower tier's exposed skirt; the leaves themselves get a frosty tint
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, ids.length);
    const leaves = new THREE.InstancedMesh(leafGeo, leafMat, ids.length);
    const caps = new THREE.InstancedMesh(capGeo, snowWhite, ids.length);
    ids.forEach((id, k) => {
      trunks.setMatrixAt(k, matrices[id]);
      leaves.setMatrixAt(k, matrices[id]);
      leaves.setColorAt(k, colors[id]);
      caps.setMatrixAt(k, matrices[id]);
    });
    caps.userData.snowOnly = true;
    forestLeafTiles.push({ mesh: leaves, colors: ids.map((id) => colors[id]) });
    for (const im of [trunks, leaves, caps]) {
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere(); // round its own trees only, so the tile can be culled
      forest.add(im);
    }
  }
  return forest;
}
