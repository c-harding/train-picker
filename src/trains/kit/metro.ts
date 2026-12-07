import * as THREE from 'three';
import { letterFont, letterGeometry } from '../../wallLetters';
import { box, mat, mesh } from '../../util';
import { RAIL_TOP } from '../../railway';
import { stock } from '../../stock';
import { branded } from './lettering';
import type { CarEnds, Drawbar, UnitType } from '../types';
import { consist } from '../consist';
import { bogieInset, UNIT_WHEEL_R } from './units';
import { type NoseCtx, uprightOn } from './nose';

/** A metro car's bogies: their centres in from a car's end at a gangway (a cab's: the spec's endBogie), and their wheelbase. */
interface MetroBogies {
  bogieIn: number;
  wheelbase: number;
}

/** The equipment boxes' lengths under the floor, in turn; the gap between two. */
const BOX_LENGTHS = [1.6, 0.9, 2.2, 1.2, 1.8];
const BOX_GAP = 0.35;

/** Clearance under the floor beside a bogie's centre (its frame) or a single axle's (its wheel), for the equipment boxes. */
function underClear(b: MetroBogies, single: boolean): number {
  return single ? UNIT_WHEEL_R + 0.3 : b.wheelbase / 2 + 0.9;
}
/** A bogie's centre in from the car's end, at its usual place (b.bogieIn at a gangway, consist.endBogie at a cab). */
function bogieIn(b: MetroBogies, c: CarEnds, cab: boolean): number {
  return Math.min(cab ? consist.endBogie : b.bogieIn, c.len / 2 - 1.6);
}
/** Whether a car is too short for even the smallest equipment box between its bogies: then it runs on single axles. */
function single(b: MetroBogies, c: CarEnds): boolean {
  return c.len - bogieIn(b, c, c.cabFront) - bogieIn(b, c, c.cabRear) - 2 * underClear(b, false) < Math.min(...BOX_LENGTHS);
}

/** A metro type's running gear: its own bogies under every car, single axles under a car too short for them. */
export function metroBogies(b: MetroBogies): Pick<UnitType, 'ownBogies' | 'endWheelbase' | 'single' | 'inset'> {
  return {
    ownBogies: true,
    endWheelbase: b.wheelbase,
    single: (c) => single(b, c),
    inset: (c, front) => {
      const cab = front ? c.cabFront : c.cabRear;
      if (single(b, c)) return Math.max(cab ? 2.4 : 1.8, c.len * 0.2);
      return bogieIn(b, c, cab);
    },
  };
}

/** Equipment boxes under a car's floor between its bogies, each of BOX_LENGTHS in turn and `heights` tall in turn. */
export function underfloorBoxes(b: MetroBogies, c: CarEnds, g: THREE.Group, m: THREE.Material, heights: readonly number[]): void {
  const { width: W, bodyBottom: bb } = consist.dim;
  const clear = underClear(b, single(b, c));
  const x0 = -c.len / 2 + bogieInset(c, false) + clear;
  const x1 = c.len / 2 - bogieInset(c, true) - clear;
  let x = x0;
  for (let i = 0; x < x1 - 0.5; i++) {
    const h = heights[i % heights.length];
    const l = Math.min(BOX_LENGTHS[i % BOX_LENGTHS.length], x1 - x);
    g.add(box(l, h, W - 0.5, m, x + l / 2, bb - h / 2, 0));
    x += l + BOX_GAP;
  }
}

/** A drawbar between each two short-coupled cars of a unit with no way through (no bellows), in the colour given. */
export function metroDrawbars(color: number): Drawbar[] {
  return consist.unitCars.flatMap((c, k) => (k < consist.unitCars.length - 1 && !c.cabRear ? [{ mesh: mesh(new THREE.BoxGeometry(0.22, 0.16, 1), mat(color, { roughness: 0.8 })), k, inA: 0.6, inB: 0.6, y: consist.dim.bodyBottom - 0.2 }] : []));
}

/** A front destination blind's lit face. */
export const blindMaterial = () => mat(0xe9ecee, { roughness: 0.4, emissive: 0xe9ecee, emissiveIntensity: 0.25 });

/**
 * The lettering on a front's destination blind, dark, in the middle of its box (half-width u across
 * the front, from bottom to top above the rails). The lit blind is inset in the box by `inset`
 * (along in u, up in metres); the lettering as far again inside it, its capitals `capShare` of the
 * blind's height, shrunk to fit its width.
 */
export function blindLettering(c: NoseCtx, [u, bottom, top]: readonly number[], inset: { along: number; up: number }, capShare: number): void {
  branded(c.g, (b) => {
  const words = letterGeometry(letterFont(), stock.lettering, { capHeight: capShare * (top - bottom - 2 * inset.up), depth: 0.002, tracking: 0.08, maxWidth: Infinity });
  if (!words) return;
  words.computeBoundingBox();
  const bx = words.boundingBox!;
  const fit = Math.min(1, (2 * (u - 2 * inset.along) * consist.dim.width) / 2 / (bx.max.x - bx.min.x));
  words.translate(-(bx.min.x + bx.max.x) / 2, -(bx.min.y + bx.max.y) / 2, 0).scale(fit, fit, 1);
  const t = c.tAtY(0, RAIL_TOP + (bottom + top) / 2);
  const n = c.normal(t, 0);
  const m = mesh(words, mat(0x1c1f22, { roughness: 0.5 }));
  m.position.copy(c.surf(t, 0)).addScaledVector(n, 0.02);
  uprightOn(m, n);
  m.castShadow = false;
  b.add(m);
  });
}
