import * as THREE from 'three';
import { SKIRT, TRAIN_WIDTH } from './parts';
import { mat, mesh } from '../../util';

// The classic coaches' doors, axles and gangways, also used by the layout and couplings for any train.

/** Carriage side door width. */
export const CARRIAGE_DOOR_W = 0.943;
/** The narrow strip of body between a side door and the coach's end wall. */
const DOOR_END_GAP = 0.12;
export const doorCentre = (L: number) => L / 2 - DOOR_END_GAP - CARRIAGE_DOOR_W / 2;

/** How far an end panel's diagonal reaches in from its top corner. */
export const endSlant = () => (SKIRT.top - SKIRT.endBottom) * SKIRT.lean;

/** Coach wheel radius. */
export const CARRIAGE_WHEEL_R = 0.46;

/** Bogie wheelbase (axle to axle within a bogie). */
const BOGIE_WHEELBASE = 1.23;

/** Below this length a carriage has a single axle at each end. */
const TWO_AXLE_BELOW = 12;

/**
 * Where a carriage's axles go: bogies inboard of the doors, or a single axle at each end when
 * shorter than TWO_AXLE_BELOW or too short for two bogies.
 */
export function carriageAxles(L: number): { xs: number[]; innermost: number } {
  const doorX = doorCentre(L);
  // The outer wheel clears the end skirt's diagonal, which runs inwards from the door's inner edge
  const outer = doorX - CARRIAGE_DOOR_W / 2 - endSlant() - CARRIAGE_WHEEL_R - 0.08;
  const inner = outer - BOGIE_WHEELBASE;
  if (L >= TWO_AXLE_BELOW && inner > CARRIAGE_WHEEL_R + 0.2) return { xs: [outer, inner, -inner, -outer], innermost: inner };
  return { xs: [outer, -outer], innermost: outer };
}

export const CARRIAGE_EAVES = 4.018; // where the carriage's curved grey roof begins
/** The coaches' roof arch: where it begins, how far it rises (its top level with the locomotive's cab roof), how wide it is. */
export const COACH_ROOF = { eaves: CARRIAGE_EAVES, rise: 0.574, width: TRAIN_WIDTH - 0.082 };
/**
 * Gangway surround, as on UIC-X coaches: a thick rubber roll framing the end door (heights above
 * the ground), its opening's top level with the eaves.
 */
export const GANGWAY = { w: 1.85, bottom: 1.722, top: CARRIAGE_EAVES + 0.3, wall: 0.3, rTop: 0.55, rBottom: 0.15, depth: 0.15 };
/** A gangway surround of the coaches' kind, as other trains have it: its width, bottom and top, its roll's width, its corners' radii, how far it stands out. */
export type Gangway = typeof GANGWAY;

/** The surround's outline (across, height) inset by `inset`; the opening is the outline inset by the wall. */
function gangwayPath(p: THREE.Path, inset: number, G: Gangway = GANGWAY): THREE.Path {
  const hw = G.w / 2 - inset;
  const yb = G.bottom + (inset > 0 ? 0.04 : 0); // the opening comes down to the floor
  const yt = G.top - inset;
  const rt = Math.max(0.05, G.rTop - inset);
  const rb = Math.max(0.03, G.rBottom - inset / 2);
  p.moveTo(-hw + rb, yb);
  p.lineTo(hw - rb, yb);
  p.quadraticCurveTo(hw, yb, hw, yb + rb);
  p.lineTo(hw, yt - rt);
  p.quadraticCurveTo(hw, yt, hw - rt, yt);
  p.lineTo(-hw + rt, yt);
  p.quadraticCurveTo(-hw, yt, -hw, yt - rt);
  p.lineTo(-hw, yb + rb);
  p.quadraticCurveTo(-hw, yb, -hw + rb, yb);
  return p;
}

export function gangwayShape(G: Gangway = GANGWAY): THREE.Shape {
  const shape = gangwayPath(new THREE.Shape(), 0, G) as THREE.Shape;
  shape.holes.push(gangwayPath(new THREE.Path(), G.wall, G));
  return shape;
}
/** The surround's outer outline (across, height), for the link between two surrounds. */
export function gangwayOutline(G: Gangway): [number, number][] {
  return gangwayPath(new THREE.Path(), 0, G).getPoints(10).map((v): [number, number] => [v.x, v.y]);
}

/**
 * A gangway surround on a car's end wall at x = face (dir ±1: which way the end faces): a bevelled
 * rubber roll G.depth proud, framing an end door (door's colour) with a window in it.
 */
export function addGangwaySurround(g: THREE.Group, face: number, dir: number, G: Gangway, door: THREE.Material, glass: THREE.Material): void {
  const rubber = mat(0x141516, { roughness: 0.95 });
  // (a shape drawn in (across, up) laid onto the end wall, extruded outwards along dir)
  const onEnd = (geo: THREE.BufferGeometry, y: number, out = 0) => geo.rotateY(dir * (Math.PI / 2)).translate(face + dir * out, y, 0);
  const bevel = 0.06;
  const surroundGeo = new THREE.ExtrudeGeometry(gangwayShape(G), { depth: G.depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: 0.05, bevelSegments: 3, curveSegments: 10 }).translate(0, 0, bevel); // back face on the end wall
  g.add(mesh(onEnd(surroundGeo, 0), rubber));
  // The end door fills the opening, set back behind the roll
  const openW = G.w - 2 * G.wall;
  const [doorBottom, doorTop] = [G.bottom + 0.04, G.top - G.wall];
  g.add(mesh(onEnd(new THREE.BoxGeometry(openW, doorTop - doorBottom, 0.02), (doorBottom + doorTop) / 2, 0.01), door));
  g.add(mesh(onEnd(new THREE.BoxGeometry(0.55, 0.7, 0.02), doorTop - 0.62, 0.02), glass));
}
