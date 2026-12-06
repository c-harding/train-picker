import * as THREE from 'three';
import { SKIRT, TRAIN_WIDTH } from './parts';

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

/** The surround's outline (across, height) inset by `inset`; the opening is the outline inset by the wall. */
function gangwayPath(p: THREE.Path, inset: number): THREE.Path {
  const hw = GANGWAY.w / 2 - inset;
  const yb = GANGWAY.bottom + (inset > 0 ? 0.04 : 0); // the opening comes down to the floor
  const yt = GANGWAY.top - inset;
  const rt = Math.max(0.05, GANGWAY.rTop - inset);
  const rb = Math.max(0.03, GANGWAY.rBottom - inset / 2);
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

export function gangwayShape(): THREE.Shape {
  const shape = gangwayPath(new THREE.Shape(), 0) as THREE.Shape;
  shape.holes.push(gangwayPath(new THREE.Path(), GANGWAY.wall));
  return shape;
}
