import { bisect } from '../../util';
import { RAIL_TOP } from '../../railway';

/**
 * A British unit's body section (as the Mark 3 coach's), heights above the rails: below its widest
 * point an arc tucked in to the body's bottom edge, a side leaning in above the windows' bottom, a
 * fillet at the shoulder, the roof's arc centred on the middle.
 */
export interface UkSectionSpec {
  /** Half the body's width, at its widest. */
  hw: number;
  /** The roof's top; the roof's arc's radius; how far the sides lean in above the windows' bottom (radians); the shoulder's fillet; how far in the bottom edge is from the widest point. */
  top: number;
  roofR: number;
  lean: number;
  shoulderR: number;
  tuck: number;
  /** The body's bottom; the windows' bottom (where the side starts leaning in). */
  bottom: number;
  winBottom: number;
}

export interface UkSection {
  /** The pieces' heights (above the rails' top: see the spec): the lower arc's radius and middle, the windows' bottom and how far out the side is there, the roof's centre, the fillet's centre, where the side meets the fillet and the fillet the roof. */
  S: { lowR: number; yWide: number; yWB: number; xWB: number; yO: number; cx: number; cy: number; ySide: number; yRoof: number };
  /** The body's half-width at height y (with RAIL_TOP). */
  hwAt(y: number): number;
  /** The height on the upper body (above the windows' bottom) where it's z across. */
  heightAt(z: number): number;
  /** The outline from its right bottom over the roof to its left bottom: [z, y], each of `exact` among its heights. */
  outline(exact?: number[]): [number, number][];
}

export function ukSection(p: UkSectionSpec): UkSection {
  const { hw: HW, lean: a, roofR: Rr, shoulderR: Rs, tuck, top: H } = p;
  const S = (() => {
    const yWB = p.winBottom;
    const s = Math.sin(a);
    // The lower arc's radius R: (H1 − R·s)² = 2·R·tuck − tuck², H1 the windows' bottom over the body's bottom (the smaller root)
    const H1 = yWB - p.bottom;
    const b = 2 * H1 * s + 2 * tuck;
    const lowR = (b - Math.sqrt(b * b - 4 * s * s * (H1 * H1 + tuck * tuck))) / (2 * s * s);
    const yWide = yWB - lowR * s;
    const xWB = HW - lowR * (1 - Math.cos(a));
    // The fillet's centre: Rs in from the side's line (outward normal n = (cos a, sin a)), Rr − Rs from the roof's centre
    const yO = H - Rr;
    const d = Math.cos(a) * xWB + s * yWB;
    const phi = a + Math.acos((d - Rs - s * yO) / (Rr - Rs));
    const cx = (Rr - Rs) * Math.cos(phi);
    const cy = yO + (Rr - Rs) * Math.sin(phi);
    return { lowR, yWide, yWB, xWB, yO, cx, cy, ySide: cy + Rs * s, yRoof: yO + Rr * Math.sin(phi) };
  })();
  const yAt = (h: number) => RAIL_TOP + h;
  const hwAt = (y: number) => {
    const h = y - RAIL_TOP;
    if (h <= S.yWB) return HW - S.lowR + Math.sqrt(Math.max(0, S.lowR ** 2 - (h - S.yWide) ** 2));
    if (h <= S.ySide) return S.xWB - (h - S.yWB) * Math.tan(a);
    if (h <= S.yRoof) return S.cx + Math.sqrt(Math.max(0, Rs ** 2 - (h - S.cy) ** 2));
    return Math.sqrt(Math.max(0, Rr ** 2 - (h - S.yO) ** 2));
  };
  const heightAt = (z: number) => {
    const [lo, hi] = bisect(yAt(S.yWB), yAt(H), (y) => hwAt(y) > z);
    return (lo + hi) / 2;
  };
  /** Heights up the section, from the body's bottom to its top, finer round the curves; and each of `exact`. */
  const heights = (exact: number[]) => {
    const ys: number[] = [];
    const add = (h0: number, h1: number, n: number) => {
      for (let i = 0; i < n; i++) ys.push(yAt(h0 + ((h1 - h0) * i) / n));
    };
    add(p.bottom, S.yWB, 16);
    add(S.yWB, S.ySide, 2);
    add(S.ySide, S.yRoof, 8);
    add(S.yRoof, H, 16);
    ys.push(yAt(H));
    for (const y of exact) if (!ys.some((q) => Math.abs(q - y) < 1e-6)) ys.splice(ys.findIndex((q) => q > y), 0, y);
    return ys;
  };
  const outline = (exact: number[] = []) => {
    const ys = heights(exact);
    return [...ys.map((y): [number, number] => [hwAt(y), y]), ...ys.slice(0, -1).reverse().map((y): [number, number] => [-hwAt(y), y])];
  };
  return { S, hwAt, heightAt, outline };
}
