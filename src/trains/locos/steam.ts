import * as THREE from 'three';
import { box, cylX, mat, mesh } from '../../util';
import { RAIL_H, RAIL_TOP, RAIL_Y } from '../../railway';
import type { Car, Drive, Lead, LocoSpec, LocoType } from '../types';
import { consist } from '../consist';
import { addHangingCoupling, COUPLING_Y, HOOK_REACH } from '../kit/parts';
import { addLocoEmblem } from '../kit/lettering';
import { addRoundBuffers, ROUND_HEAD, type SideBuffer } from '../kit/buffers';
import { addWheels, driveZ, makeWheel } from '../kit/wheels';

export const COMPACT_LOCO: LocoSpec = {
  half: 3.25, width: 3.05,
  deckBottom: 1.394, deckTop: 1.722, frameY: 1.179, frameH: 0.39, beamBottom: 1.271, beamTop: 1.845, // frames' top 2 cm below the deck (no z-fighting)
  boilerR: 1.23, boilerY: 1.722 + 1.23, boilerBack: -0.922, boilerFront: 3.178, smokeboxLen: 0.738, saddle: false,
  domeXs: [0.615, 1.743], domeR: 0.41, chimneyX: 2.706, chimneyR: 0.308,
  panelFront: 2.357, panelTop: 3.075, emblemX: 0.923,
  cabX: -1.538, cabL: 1.64, cabShoulder: 3.895, cabTop: 4.592, cabWindowW: 0.615,
  driverR: 0.574, driverXs: [1.538, 0.205, -1.128], mainAxle: 0.205, crank: 0.287, conRod: 1.476,
  carryingR: 0.349, carryingXs: [2.829, -2.46], cylLen: 0.861, cylR: 0.246,
};

/**
 * After the real class 64, 12.4 m over buffers: 1.5 m driving and 0.85 m carrying
 * wheels, side tanks from the cab to just behind the smokebox, and a short coal bunker.
 */
export const FULL_LOCO: LocoSpec = {
  half: 5.8, width: 3.05,
  deckBottom: RAIL_TOP + 1.59, deckTop: RAIL_TOP + 1.67, frameY: 1.5, frameH: 1.0, beamBottom: 1.271, beamTop: RAIL_TOP + 1.85,
  boilerR: 0.8, boilerY: RAIL_TOP + 3.05, boilerBack: -3.0, boilerFront: 5.0, smokeboxLen: 1.25, saddle: true,
  domeXs: [-0.4, 0.9, 2.05], domeR: 0.45, chimneyX: 3.3, chimneyR: 0.34,
  panelFront: 3.14, panelTop: RAIL_TOP + 2.7, emblemX: 0.2,
  cabX: -3.785, cabL: 2.15, cabShoulder: RAIL_TOP + 3.9, cabTop: RAIL_TOP + 4.2, cabWindowW: 0.75,
  driverR: 0.75, driverXs: [1.36, -0.42, -2.11], mainAxle: -0.42, crank: 0.33, conRod: 2.3,
  carryingR: 0.425, carryingXs: [4.12, -4.55], cylLen: 0.9, cylR: 0.32,
};

/** Small carrying wheels (leading / trailing trucks) at the given x positions, on the rails. */
function addCarryingWheels(car: THREE.Group, xs: number[], r: number, centreMat: THREE.Material): THREE.Object3D[] {
  const wheels: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    for (const x of xs) {
      const w = makeWheel(side, undefined, centreMat, r);
      w.position.set(x, RAIL_Y + RAIL_H / 2 + r, side * consist.wheelZ);
      Object.assign(w.userData, { axleX: x, side, follow: true }); // on a pivoting truck
      car.add(w);
      wheels.push(w);
    }
  }
  return wheels;
}


/**
 * Styled on the DB class 64 tank engine: black, with red wheel centres, frames and
 * buffer beams; side water tanks along the boiler, a short cab, a coal bunker
 * behind it, a graphite smokebox and DB's three headlamps.
 */
function makeLoco(): Car {
  const L = consist.loco!.spec!;
  const g = new THREE.Group();
  const black = mat(0x1d1e20, { roughness: 0.5 });
  const graphite = mat(0x34363a, { roughness: 0.8 });
  const red = mat(0xb3202a, { roughness: 0.5 });
  const coal = mat(0x0e0e0f, { roughness: 1 });
  const glassMat = mat(0x1b2631, { roughness: 0.2 });
  // (as bright as the units' lit lamps: see lampMaterial)
  const lamp = mat(0xfff6d8, { emissive: 0xfff0c0, emissiveIntensity: 12 });
  const W = L.width;
  const deckH = L.deckTop - L.deckBottom;

  // Running board (full width, overhanging the wheels) and red frames beneath it
  g.add(box(L.half * 2, deckH, W, black, 0, (L.deckBottom + L.deckTop) / 2, 0));
  // The frames run into the buffer beams, whose inner faces are at ±(half − 0.06)
  for (const z of [-0.574, 0.574]) g.add(box(L.half * 2 - 0.1, L.frameH, 0.103, red, 0, L.frameY, z));
  // Red buffer beams with round buffers, front and back
  let rearBuffers: SideBuffer[] | undefined;
  for (const [x, dir] of [
    [L.half + 0.041, 1],
    [-L.half - 0.041, -1],
  ] as const) {
    // A touch wider than the running board, so their side faces don't coincide (no z-fighting)
    g.add(box(0.205, L.beamTop - L.beamBottom, W + 0.02, red, x, (L.beamBottom + L.beamTop) / 2, 0));
    g.add(box(HOOK_REACH, 0.123, 0.164, black, x + dir * (0.103 + HOOK_REACH / 2), COUPLING_Y, 0)); // draw hook
    if (dir > 0) addHangingCoupling(g, x + 0.103 + HOOK_REACH, dir); // unused at the front
    const ends = addRoundBuffers(g, dir, () => x + dir * 0.0815, x + dir * (0.267 + ROUND_HEAD.t / 2), black);
    if (dir < 0) rearBuffers = ends;
  }

  // Boiler, black, with a graphite smokebox at the front; it runs back into the cab
  const BR = L.boilerR;
  const BY = L.boilerY;
  const boilerLen = L.boilerFront - L.boilerBack;
  // The barrel stops just inside the smokebox, so their front faces don't coincide (no z-fighting)
  const barrelFront = L.boilerFront - L.smokeboxLen + 0.05;
  g.add(cylX(BR, barrelFront - L.boilerBack, black, (barrelFront + L.boilerBack) / 2, BY, 0));
  g.add(cylX(BR + 0.021, L.smokeboxLen, graphite, L.boilerFront - L.smokeboxLen / 2, BY, 0)); // smokebox
  g.add(cylX(BR - 0.164, 0.082, graphite, L.boilerFront + 0.02, BY, 0)); // smokebox door
  g.add(cylX(0.082, 0.164, mat(0x8a8d91, { metalness: 0.6 }), L.boilerFront + 0.1, BY, 0)); // door handle
  if (L.saddle) {
    // Support under the boiler where it stands clear of the running board
    g.add(box(boilerLen - 0.3, BY - L.deckTop, BR * 1.4, black, (L.boilerFront + L.boilerBack) / 2, (L.deckTop + BY) / 2, 0));
  }
  // Steam dome and sand dome
  for (const x of L.domeXs) g.add(mesh(new THREE.SphereGeometry(L.domeR, 16, 12), black, x, BY + BR - 0.123, 0));

  // Side panels: the water tanks' sides run on unbroken, at one height, right
  // back through the cab and the bunker to the rear buffer beam
  const PANEL_TOP = L.panelTop;
  const panelBack = -L.half + 0.041;
  const panelLen = L.panelFront - panelBack;
  const panelH = PANEL_TOP - L.deckTop;
  for (const side of [-1, 1]) {
    g.add(box(panelLen, panelH, 0.533, black, (L.panelFront + panelBack) / 2, (L.deckTop + PANEL_TOP) / 2, side * (W / 2 - 0.267)));
  }
  addLocoEmblem(g, L.emblemX, (L.deckTop + PANEL_TOP) / 2, W / 2);

  // Cab with an arched roof, and the coal bunker behind it
  const cabX = L.cabX;
  const cabL = L.cabL;
  g.add(box(cabL, panelH, W - 0.123, black, cabX, (L.deckTop + PANEL_TOP) / 2, 0)); // cab, below the panel line
  // Cab above the panel line: the sides curve over into the roof in one piece
  const halfW = W / 2; // flush with the side panels below: no step
  const shoulder = L.cabShoulder;
  const top = L.cabTop;
  const cabTop = new THREE.Shape();
  cabTop.moveTo(-halfW, PANEL_TOP);
  cabTop.lineTo(-halfW, shoulder);
  cabTop.quadraticCurveTo(-halfW, top, 0, top);
  cabTop.quadraticCurveTo(halfW, top, halfW, shoulder);
  cabTop.lineTo(halfW, PANEL_TOP);
  cabTop.closePath();
  const cabTopGeo = new THREE.ExtrudeGeometry(cabTop, { depth: cabL, bevelEnabled: false, curveSegments: 12 })
    .rotateY(Math.PI / 2) // the extrusion runs along x, from 0 to cabL
    .translate(cabX - cabL / 2, 0, 0);
  g.add(mesh(cabTopGeo, black));
  // Cab side windows, ahead of the doorway
  g.add(box(L.cabWindowW, 0.656, W + 0.021, glassMat, cabX + cabL / 2 - L.cabWindowW / 2 - 0.2, shoulder - 0.369, 0));
  // Doorway at the back of the cab, both sides: a dark opening from the footplate
  // up to where the roof begins to curve, with a grab handle either side
  const doorX = cabX - cabL / 2 + 0.349;
  const doorW = 0.492;
  const doorBottom = L.deckTop + 0.082;
  const doorTop = shoulder + 0.041;
  const opening = mat(0x060606, { roughness: 1 });
  const steelRail = mat(0xb0b6bb, { metalness: 0.7, roughness: 0.3 });
  for (const side of [-1, 1]) {
    g.add(box(doorW, doorTop - doorBottom, 0.021, opening, doorX, (doorBottom + doorTop) / 2, side * (W / 2 + 0.008)));
    for (const dx of [-doorW / 2 - 0.072, doorW / 2 + 0.072]) {
      g.add(box(0.041, 1.23, 0.041, steelRail, doorX + dx, doorBottom + 0.86, side * (W / 2 + 0.062)));
    }
  }
  // Coal bunker from the back of the cab to the rear, and its coal
  const bunkerFront = cabX - cabL / 2;
  const bunkerBack = -L.half;
  const bunkerX = (bunkerFront + bunkerBack) / 2;
  const bunkerLen = bunkerFront - bunkerBack;
  g.add(box(bunkerLen, panelH + 0.103, W - 0.205, black, bunkerX, (L.deckTop + PANEL_TOP + 0.103) / 2, 0));
  g.add(box(bunkerLen - 0.08, 0.205, W - 0.41, coal, bunkerX, PANEL_TOP + 0.164, 0));

  // Small front windows in the cab's top corners, either side of the boiler
  const cabFront = cabX + cabL / 2;
  for (const z of [-(W / 2 - 0.5), W / 2 - 0.5]) g.add(box(0.062, 0.41, 0.492, glassMat, cabFront + 0.031, shoulder - 0.164, z));

  // Chimney: its top at the real class 64's height; the stack starts just inside the
  // boiler and carries a flared cap
  const CHIMNEY_TOP = RAIL_TOP + 4.55;
  const capH = 0.164;
  const stackBottom = BY + BR - 0.15;
  const stackTop = CHIMNEY_TOP - capH;
  const cr = L.chimneyR;
  g.add(mesh(new THREE.CylinderGeometry(cr * 0.87, cr, stackTop - stackBottom, 16), black, L.chimneyX, (stackBottom + stackTop) / 2, 0));
  g.add(mesh(new THREE.CylinderGeometry(cr * 1.13, cr * 0.87, capH, 16), black, L.chimneyX, CHIMNEY_TOP - capH / 2, 0));
  const smoke = new THREE.Object3D();
  smoke.name = 'chimney';
  smoke.position.set(L.chimneyX, CHIMNEY_TOP + 0.04, 0);
  g.add(smoke);

  // DB headlamps: two low on the buffer beam, one on top of the smokebox
  for (const z of [-1.025, 1.025]) g.add(cylX(0.164, 0.164, lamp, L.half + 0.205, L.beamTop + 0.2, z));
  g.add(cylX(0.164, 0.164, lamp, L.boilerFront + 0.123, BY + BR - 0.103, 0));

  // Running gear, after the class 64 (2-6-2): three coupled driving axles, a small
  // carrying axle front and back, and on each side a cylinder driving the main
  // axle through a crosshead and connecting rod.
  const { wheels, rods } = addWheels(g, L.driverXs, true, red, L.driverR, L.crank);
  wheels.push(...addCarryingWheels(g, L.carryingXs, L.carryingR, red));
  const steel = mat(0xb0b6bb, { metalness: 0.7, roughness: 0.3 });
  const axleY = RAIL_TOP + L.driverR;
  const cylinderBack = L.mainAxle + L.crank + L.conRod + 0.082; // the crosshead's travel ends just short of it
  const guideFrom = L.mainAxle - L.crank + L.conRod - 0.25;
  const drive: Drive[] = [];
  for (const side of [-1, 1]) {
    const phase = side > 0 ? 0 : Math.PI / 2; // same as this side's coupling rod
    const z = side * driveZ();
    // Cylinder (with end covers), low at the front under the running board
    g.add(cylX(L.cylR, L.cylLen, black, cylinderBack + L.cylLen / 2, axleY, z));
    for (const x of [cylinderBack, cylinderBack + L.cylLen]) g.add(cylX(L.cylR + 0.021, 0.062, graphite, x, axleY, z));
    // Guide bar the crosshead slides under
    g.add(box(cylinderBack - guideFrom, 0.062, 0.103, steel, (cylinderBack + guideFrom) / 2, axleY + 0.154, z));
    const crosshead = box(0.246, 0.205, 0.144, steel, 0, axleY, z);
    const pistonRod = box(1, 0.062, 0.062, steel, 0, axleY, z);
    const conRodMesh = box(L.conRod, 0.103, 0.082, steel, 0, 0, z);
    g.add(crosshead, pistonRod, conRodMesh);
    drive.push({
      side, phase, axleX: L.mainAxle, axleY, radius: L.driverR, crank: L.crank, conRod: L.conRod, cylinderBack,
      crosshead, pistonRod, conRodMesh,
    });
    // A longer crank pin on the main driving wheel, reaching out to the connecting rod
    const main = wheels.find((w) => w.userData.axleX === L.mainAxle && w.userData.side === side)!;
    const pin = new THREE.CylinderGeometry(0.072, 0.072, driveZ() - consist.wheelZ, 10).rotateX(Math.PI / 2);
    main.add(mesh(pin, steel, L.crank * Math.cos(phase), L.crank * Math.sin(phase), side * ((driveZ() - consist.wheelZ) / 2 + 0.041)));
  }

  const pivot = (Math.max(...L.driverXs) - Math.min(...L.driverXs)) / 2;
  return { obj: g, offset: 0, wheels, rods, drive, pivot, rearBuffers, smokeFrom: [{ tip: smoke, beatLength: (Math.PI * L.driverR) / 2 }] };
}

/** A steam locomotive (its dimensions: the type's spec): it needs nothing from the line. */
const steamLead = (L: LocoSpec): Lead => ({ width: L.width, length: 2 * L.half, bogieSpacing: Math.max(...L.driverXs) - Math.min(...L.driverXs), bufferSetback: 0 });
export const STEAM_LOCO: LocoType = { vehicle: 'loco', build: makeLoco, lead: (t) => steamLead(t.spec!), powerSupply: null, form: () => [] };
