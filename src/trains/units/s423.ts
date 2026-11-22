import * as THREE from 'three';
import { letterFont } from '../../wallLetters';
import { box, flatOn, mat, mesh } from '../../util';
import { stock } from '../../stock';
import type { Car, UnitCar, UnitType } from '../types';
import { consist, lastOfTrain } from '../consist';
import { BAND_GLASS, DARK_GREY, DB_RED } from '../liveries';
import { curveRoofEnd, lampMaterial, lampOn, roundedRect, S423_DOOR } from '../kit/parts';
import { addFittedLetters } from '../kit/lettering';
import { addUnitPantograph } from '../kit/pantograph';
import { EMU_SPECS, MIDDLE_PANTOS, unitBody, unitDoors, unitRun, unitRunningGear, unitSaloon, unitsOfFour } from '../kit/units';
import { buildNose, driverDoorWindow, type NoseCtx, noseDbLogo, type NoseType, roundLamps } from '../kit/nose';

// S-Bahn class 423: articulated electric multiple unit, cab at each end

/**
 * The 423's front (heights above the body's bottom; widths as fractions of the half-width):
 * the grey panel's bottom and width (top, bottom: slightly V-shaped); the black border round
 * the windscreen and display, and the glass (bottom, top; width top, bottom); the display;
 * the lamps; the logo; the coupler's black box (half-width, top); the small lamp high up.
 */
const S423_FRONT = {
  panelBottom: 0.9, panelU: [0.8 /* as wide as the roof stripe it runs into */, 0.69],
  border: [1.38, 2.7], borderU: [0.73, 0.665],
  glass: [1.42, 2.41], glassU: [0.7, 0.64],
  display: [2.45, 2.66],
  lampU: 0.78, lampY: 0.77, logoY: 0.69,
  couplerBox: [0.485, 0.56] /* its top about 0.1 m above the silver band's */,
  topLamp: 2.89,
};
/** The 423's lower side stripes (above the body bottom): dark grey skirt, then a narrow silver band. */
const S423_STRIPES = { dark: 0.27, silver: 0.46, colorDark: DARK_GREY };
/** Half-width (as a fraction) of the 423's dark grey roof stripe: as wide as the front panel. */
const S423_ROOF_STRIPE_U = 0.8;
/** The 423's thin grey stripe above the windows (top edge level with the doors' tops, above the body bottom). */
const S423_TOP_STRIPE = { top: 2.44, h: 0.11 };
/** The 423's pillar between the two windows of a bay, and the cab door's centre and bottom (from the nose tip / body bottom). */
const S423_LAYOUT = { pillar: 0.8, cabDoorX: 1.8, cabDoorBottom: 0.65 };
/** The 423's passenger windows: height, and centre above the body bottom. */
const S423_WIN = { h: 1.03, centre: 1.57 };
const S423_NOSE: NoseType = {
  body: () => DB_RED,
  flankStripes: s423FlankStripes,
  front: s423Front,
  cab: s423Cab,
  logo: (c) => noseDbLogo(c, c.bb + S423_FRONT.logoY, 0.02, 0.28, 1.2),
  // Outside the V of its front panel, just below its bottom corners
  lamps: (c) => roundLamps(c, S423_FRONT.lampU, () => c.bb + S423_FRONT.lampY),
  couplerY: (c) => c.bb + S423_STRIPES.dark,
};

function make423Car(c: UnitCar, index: number): Car {
  const D = consist.dim;
  const g = new THREE.Group();
  const W = D.width;
  const onSide = flatOn(g, W / 2);
  const red = mat(DB_RED, { roughness: 0.45 });
  const grey = mat(0xc9cdd0, { roughness: 0.5 });
  const dark = mat(0x34383c, { roughness: 0.7 });
  const [glassColor, glassMetal] = consist.unit?.glass ?? [BAND_GLASS, 0.2];
  const glass = mat(glassColor, { roughness: 0.15, metalness: glassMetal, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const [xa, xb] = unitBody(c);
  const bodyL = xb - xa;
  const mid = (xa + xb) / 2;
  const bb = D.bodyBottom;

  // At a cab the flat sides stop where the nose's flanks begin, overlapping them by 1 cm
  // so no hairline shows where they meet
  const sa = c.cabRear ? xa + D.roofRise - 0.01 : xa;
  const sb = c.cabFront ? xb - D.roofRise + 0.01 : xb;
  const sideL = sb - sa;
  const sideMid = (sa + sb) / 2;
  g.add(box(sideL, D.eaves - bb, W, red, sideMid, (bb + D.eaves) / 2, 0));
  const ST = S423_STRIPES;
  g.add(box(sideL + 0.01, ST.dark, W + 0.012, mat(ST.colorDark, { roughness: 0.6 }), sideMid, bb + ST.dark / 2, 0));
  g.add(box(sideL + 0.01, ST.silver - ST.dark, W + 0.012, grey, sideMid, bb + (ST.dark + ST.silver) / 2, 0));
  const roof = new THREE.CylinderGeometry(W / 2, W / 2, bodyL, 48, 1, false, 0, Math.PI)
    .rotateZ(Math.PI / 2)
    .scale(1, D.roofRise / (W / 2), 1);
  // At a cab end the roof's end follows the nose's rounded top (set back at the
  // corners), so the two meet flush instead of the roof's end showing as a step
  if (c.cabFront) curveRoofEnd(roof, bodyL / 2, -1, W / 2, D.roofRise);
  if (c.cabRear) curveRoofEnd(roof, -bodyL / 2, 1, W / 2, D.roofRise);
  g.add(mesh(roof, red, mid, D.eaves, 0));
  // Dark grey stripe along the middle of the roof, running down into the front panel
  {
    const k = S423_ROOF_STRIPE_U;
    const r0 = W / 2 + 0.006;
    const stripe = new THREE.CylinderGeometry(r0, r0, bodyL, 32, 1, true, Math.acos(k), Math.acos(-k) - Math.acos(k))
      .rotateZ(Math.PI / 2)
      .scale(1, D.roofRise / (W / 2), 1);
    if (c.cabFront) curveRoofEnd(stripe, bodyL / 2, -1, W / 2, D.roofRise);
    if (c.cabRear) curveRoofEnd(stripe, -bodyL / 2, 1, W / 2, D.roofRise);
    const sm = mesh(stripe, mat(S423_STRIPES.colorDark, { roughness: 0.6 }), mid, D.eaves, 0);
    sm.castShadow = false;
    g.add(sm);
  }
  // Roof equipment: an air-conditioning unit
  g.add(box(Math.min(3, bodyL * 0.25), 0.32, 1.7, mat(S423_STRIPES.colorDark, { roughness: 0.6 }), mid, D.eaves + D.roofRise + 0.12, 0));
  // Equipment under the floor, between the bogies
  g.add(box(bodyL * 0.45, 0.45, W - 0.5, dark, mid, bb - 0.225, 0));

  // Doors: double-leaf sliding doors in light grey with two tall windows
  const doors = unitDoors(c);
  const doorW = S423_DOOR.w;
  const doorTop = bb + S423_TOP_STRIPE.top;
  // A thin grey stripe along both sides above the windows, its top edge level with the
  // doors' tops, running the length of the body and on along the nose's flanks
  for (const side of [-1, 1]) {
    g.add(box(sideL, S423_TOP_STRIPE.h, 0.01, mat(0xc9cdd0, { roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), sideMid, bb + S423_TOP_STRIPE.top - S423_TOP_STRIPE.h / 2, side * (W / 2 + 0.005)));
  }
  for (const x of doors) {
    for (const side of [-1, 1]) {
      // Down to the dark skirt, which runs on underneath
      const doorBottom = bb + ST.dark;
      // A dark border inside the door's outline, standing proud of the grey stripe along the side
      const bw = 0.0125;
      const h = doorTop - doorBottom;
      const rr = (w: number, hh: number, r: number) => {
        const geo = new THREE.ShapeGeometry(roundedRect(w, hh, r) as THREE.Shape, 6);
        if (side < 0) geo.rotateY(Math.PI);
        return geo;
      };
      g.add(mesh(rr(doorW, h, S423_DOOR.r), mat(0x34383c, { roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), x, (doorBottom + doorTop) / 2, side * (W / 2 + 0.012)));
      g.add(mesh(rr(doorW - 2 * bw, h - 2 * bw, S423_DOOR.r - bw), mat(0xbfc4c8, { roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), x, (doorBottom + doorTop) / 2, side * (W / 2 + 0.014)));
      g.add(box(0.025, h, 0.012, dark, x, (doorBottom + doorTop) / 2, side * (W / 2 + 0.016))); // the gap between the leaves
      // One window in the middle of each leaf, the same height as the passenger windows
      for (const dx of [-doorW / 4, doorW / 4]) {
        const geo = new THREE.ShapeGeometry(roundedRect(S423_DOOR.paneW, S423_WIN.h, 0.1) as THREE.Shape, 6);
        if (side < 0) geo.rotateY(Math.PI);
        g.add(mesh(geo, glass, x + dx, bb + S423_WIN.centre, side * (W / 2 + 0.02)));
      }
    }
  }

  // Passenger windows: dark, rounded, filling the spaces between the doors and ends
  const winH = S423_WIN.h;
  const winY = bb + S423_WIN.centre;
  const [pa, pb] = unitSaloon(c);
  const segs: [number, number][] = [];
  const edges = [pa + (c.cabRear ? 0.2 : 0.45), ...doors.flatMap((x) => [x - doorW / 2 - 0.3, x + doorW / 2 + 0.3]), pb - (c.cabFront ? 0.2 : 0.45)];
  for (let i = 0; i < edges.length; i += 2) segs.push([edges[i], edges[i + 1]]);
  for (const [a, b] of segs) {
    const span = b - a;
    if (span < 0.6) continue;
    // Windows about 1.25 m wide with wide pillars between them
    const P = S423_LAYOUT.pillar;
    const n = Math.max(1, Math.round((span + P) / (1.25 + P)));
    const w = (span - (n - 1) * P) / n;
    for (let i = 0; i < n; i++) {
      const x = a + w / 2 + i * (w + P);
      for (const side of [-1, 1]) {
        onSide(new THREE.ShapeGeometry(roundedRect(w, winH, 0.12) as THREE.Shape, 6), glass, x, winY, side, 0.012);
      }
    }
  }

  // Lettering below the windows, clear of the doors: between each pair of doors, or with
  // only one door, on the wall ahead of it
  const clear = doorW / 2 + 0.3;
  const gaps = doors.length > 1 ? doors.slice(1).map((x, i) => [doors[i] + clear, x - clear]) : [[doors[0] + clear, pb - 0.3]];
  const m = mat(0xffffff, { roughness: 0.5 });
  // In the red strip between the silver band and the windows
  const letterMid = (bb + ST.silver + winY - winH / 2) / 2;
  for (const [a, b] of gaps) addFittedLetters(g, letterFont(), stock.lettering, a, b, { cap: 0.26, minCap: 0.14, tracking: 0.12, mid: letterMid, z: W / 2 + 0.014, m });

  // Cabs: only the train's very front and rear show lights
  if (c.cabFront) buildNose(g, 1, c.len / 2, { frontOfTrain: index === 0, rearOfTrain: false });
  if (c.cabRear) buildNose(g, -1, c.len / 2, { frontOfTrain: false, rearOfTrain: lastOfTrain(index) });

  // Pantographs (MIDDLE_PANTOS), 1 m in from the body's end, arms reaching in towards
  // the car's middle
  if (c.pantoFront) addUnitPantograph(g, xb - 1.0, -1, c.pantoFront === 'raised');
  if (c.pantoRear) addUnitPantograph(g, xa + 1.0, 1, c.pantoRear === 'raised');

  return unitRunningGear(g, c, dark);
}


function s423FlankStripes(c: NoseCtx): void {
  const { bb, flankStripe } = c;
  flankStripe(bb, bb + S423_STRIPES.dark, S423_STRIPES.colorDark);
  flankStripe(bb + S423_STRIPES.dark, bb + S423_STRIPES.silver, 0xc9cdd0);
  flankStripe(bb + S423_TOP_STRIPE.top - S423_TOP_STRIPE.h, bb + S423_TOP_STRIPE.top, 0xc9cdd0);
}
function s423Front(c: NoseCtx): void {
  const { g, o, bb, glass, surf, normal, tAtY, patch, gridMesh } = c;
  const grey = mat(0xc9cdd0, { roughness: 0.5 });
  const panelY = bb + S423_FRONT.panelBottom;
  // The lower stripes carried round the nose
  patch((u) => tAtY(u, bb), (u) => tAtY(u, bb + S423_STRIPES.dark), -1, 1, 0.006, mat(S423_STRIPES.colorDark, { roughness: 0.6 }));
  patch((u) => tAtY(u, bb + S423_STRIPES.dark), (u) => tAtY(u, bb + S423_STRIPES.silver), -1, 1, 0.006, grey);
  // A black box round the coupler: from the nose's bottom up past the silver band,
  // about half the nose's width
  patch(() => 0, (u) => tAtY(u, bb + S423_FRONT.couplerBox[1]), -S423_FRONT.couplerBox[0], S423_FRONT.couplerBox[0], 0.009, mat(0x141517, { roughness: 0.7 }));
  // Front panel: a tall dark grey panel, narrower at the bottom than the top, down to
  // just above the headlights; the windscreen fills its upper part
  const F = S423_FRONT;
  const vPanel = (yBottom: number, tTop: (u: number) => number, uTop: number, uBottom: number, out: number, m: THREE.Material) =>
    gridMesh(24, 24, (a, b) => {
      const uw = uBottom + (uTop - uBottom) * a;
      const u = (2 * b - 1) * uw;
      const t = tAtY(u, yBottom) + (tTop(u) - tAtY(u, yBottom)) * a;
      return surf(t, u).addScaledVector(normal(t, u), out);
    }, m);
  // The panel runs on up over the top into the roof's stripe, as wide and the same grey
  vPanel(panelY, () => 1, S423_ROOF_STRIPE_U, F.panelU[1], 0.008, mat(S423_STRIPES.colorDark, { roughness: 0.6 }));
  // A black border round the windscreen and the destination display above it; the glass
  vPanel(bb + F.border[0], (u) => tAtY(u, bb + F.border[1]), F.borderU[0], F.borderU[1], 0.013, mat(0x141517, { roughness: 0.4 }));
  vPanel(bb + F.glass[0], (u) => tAtY(u, bb + F.glass[1]), F.glassU[0], F.glassU[1], 0.016, glass);
  vPanel(bb + F.display[0], (u) => tAtY(u, bb + F.display[1]), F.glassU[0], F.glassU[0] - 0.01, 0.016, mat(0x2b2b28, { roughness: 0.4 }));
  // A small round lamp high up in the middle
  {
    const tl = tAtY(0, bb + F.topLamp);
    lampOn(g, surf(tl, 0).addScaledVector(normal(tl, 0), -0.012), normal(tl, 0), 0.09, mat(0x111214, { roughness: 0.4 }));
    lampOn(g, surf(tl, 0), normal(tl, 0), 0.065, lampMaterial('white', o.frontOfTrain));
  }
}
function s423Cab(c: NoseCtx): void {
  const { g, W, bb, xF, dir } = c;
  // Outlined like the passenger doors; the body's red and stripes carry on across it
  const dw = S423_DOOR.w / 2;
  const winW = S423_DOOR.paneW;
  const dx = xF - dir * S423_LAYOUT.cabDoorX;
  const y0 = bb + S423_LAYOUT.cabDoorBottom;
  // Its top at the grey stripe's top, its window's top at the stripe's bottom
  const y1 = bb + S423_TOP_STRIPE.top;
  const bw = 0.0125;
  const ring = roundedRect(dw, y1 - y0, S423_DOOR.r) as THREE.Shape;
  ring.holes.push(roundedRect(dw - 2 * bw, y1 - y0 - 2 * bw, S423_DOOR.r - bw, new THREE.Path()) as THREE.Path);
  const ringMat = mat(0x34383c, { roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  // Below it a step let into the side: a dark recess in the lower half of the silver
  // band, with a metal tread along its bottom
  const s0 = bb + S423_STRIPES.dark;
  const s1 = (bb + S423_STRIPES.dark + bb + S423_STRIPES.silver) / 2;
  const recess = mat(0x16181a, { roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const tread = mat(0xa9afb6, { metalness: 0.4, roughness: 0.45 });
  for (const side of [-1, 1]) {
    const rg = new THREE.ShapeGeometry(ring, 6);
    if (side < 0) rg.rotateY(Math.PI);
    g.add(mesh(rg, ringMat, dx, (y0 + y1) / 2, side * (W / 2 + 0.012)));
    g.add(box(winW, s1 - s0, 0.006, recess, dx, (s0 + s1) / 2, side * (W / 2 + 0.008)));
    g.add(box(winW - 0.02, 0.018, 0.008, tread, dx, s0 + 0.012, side * (W / 2 + 0.01)));
  }
  driverDoorWindow(c, dx, bb + S423_WIN.centre, y1 - S423_TOP_STRIPE.h);
}

export const S423: UnitType = { powerSupply: 'overhead', nose: S423_NOSE, spec: EMU_SPECS.s423, form: unitRun(unitsOfFour), pantos: MIDDLE_PANTOS, build: make423Car };
