import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tunnelFog } from './terrain';
import { arcSlabGeometry, box, mat, mesh } from './util';
import { FLANGEWAY, RAIL_H, RAIL_TOP, RAIL_W, RAIL_Y } from './railway';
import { consist } from './trains/consist';
import { bladeLength, scissorsBladeLength, grassTrack, LEAD_BED_TOP, ROAD_Y, scissorsOffset, type Slip, slipZ, TRACKS, SLEEPER, SLEEPER_PITCH, tangentYaw, CROSSOVER_RADIUS, TUNNEL_BEND } from './layout';
import { DEBUG } from './debug';
import { loopLength, loopPoint, loopSlabGeometry, STRAIGHT_STATIONS } from './loop';
import { GROOVE_FLOOR, GROOVE_Y, GUARD_H, GUARD_OFF, GUARD_W, type JunctionRail, layJunction } from './junction';
import { railMatOnce, guardRailMat, grooveMeshes, GUARD_DEPTH, JOIN_OVERLAP, darkenInTunnel, tunnelLight, polishedTops, plainRailMat } from './railMaterials';
import { ringZ, loopLine, junctionShift } from './trackLines';
import { BAR_FROM_TOE, MOTOR_D, MOTOR_REACH, buildSwitch, type SwitchId, mainRest, installSwitches } from './switches';
import { redStrip } from './redRails';
import { SLEEPER_W } from './sleepers';

// ---------------------------------------------------------------------------
// The rails round the junction, and the track through the tunnel.
// ---------------------------------------------------------------------------

/** A curved rail of radius r between angles a0..a1 (about the origin), with the rectangular cross-section. */
const railArc = (r: number, a0: number, a1: number) =>
  arcSlabGeometry(r - RAIL_W / 2, r + RAIL_W / 2, a0, a1, RAIL_H, RAIL_Y - RAIL_H / 2);

/** x of a turnout's crossing behind its toe at x = 0, for a diverging curve of radius r. */
const crossingX = (r: number) => -Math.sqrt((r + consist.halfGauge) ** 2 - (r - consist.halfGauge) ** 2);

/**
 * All the rails round the junction: the train's track (ring radius R, lead-in along z = −R from
 * leadStart, its points at x = 0 thrown as it passes) and with two tracks the outer one (radius R2,
 * lead-in along z = −R2, its points set for the ring), where its ring crosses the train's lead-in,
 * and the crossover between the lead-ins. Where rails meet they're laid by layJunction; elsewhere
 * as plain rails.
 */
export function buildJunction(R: number, leadStart: number, outer: { R2: number; crossover: { from: number; to: number } | null; slip: Slip | null; slip2: Slip | null; scissors: { length: number; radius: number } | null } | null, yawAt: (x: number, z: number) => number = () => 0): THREE.Group {
  const hg = consist.halfGauge;
  const g = new THREE.Group();
  const railMat = railMatOnce();
  const rails: JunctionRail[] = [];
  const add = (z: (x: number) => number, x0: number, x1: number, flange: 1 | -1, blades: [number, number][] = []) => {
    const r: JunctionRail = { z, x0, x1, flange, partner: null, blades };
    rails.push(r);
    return r;
  };
  const pair = (a: JunctionRail, b: JunctionRail) => {
    a.partner = b;
    b.partner = a;
  };
  const line = (z: number) => () => z;
  /** A circle about (cx, cz), its side towards −z (below) or +z. */
  const circle = (cx: number, cz: number, r: number, below: boolean) => (x: number) => cz + (below ? -1 : 1) * Math.sqrt(r * r - (x - cx) ** 2);
  /** A loop track of radius r near the toe. */
  const ring = (r: number) => (x: number) => ringZ(r, x);
  // The stretch laid as a junction: from far enough before each crossing for its guards
  const margin = 5;
  const ringFrom = (r: number, crossing: number) => Math.max(crossing - margin, -0.9 * (r - hg));
  const xr1 = ringFrom(R, crossingX(R));
  const R2 = outer?.R2 ?? NaN;
  /**
   * Where a slip touching the outer ring at x has its rails meet the ring's: the inner one's and the
   * outer one's, each set off half a gauge along the line to the ring's centre, so a little in or out.
   */
  const onRingOf = (x: number): [number, number] => [(x * (R2 - hg)) / R2, (x * (R2 + hg)) / R2];
  const crossover = outer?.crossover ?? null;
  const slip = outer?.slip ?? null;
  const slip2 = outer?.slip2 ?? null;
  // (the inner slip leaves the outer ring short of the diamond)
  const xr2 = outer ? Math.max(Math.min(ringFrom(R2, Math.min(crossingX(R2), -Math.sqrt((R2 + hg) ** 2 - (R - hg) ** 2))), slip2 ? slip2.from - margin : Infinity), -0.95 * (R2 - hg)) : Infinity;
  const [bs, bsFar] = slip?.blades ?? [0, 0];
  const xw = Math.max(leadStart, Math.min(xr1, xr2, crossover ? crossover.from - 1 : Infinity, slip ? slip.from - 1 : Infinity));
  const xEnd = 0.5; // (the rings a little past the toes)
  // The inner slip mirrored across the toe (see mirrorLink): x = −x of the inner slip's; to the ring
  // where its rails touch the ring's, and the rings on far enough for its points there
  const mirror = slip2 && { to: -slip2.to, ring: onRingOf(-slip2.from), centre: -slip2.centre[0] };
  // (straight stations: the double crossover on the straight ahead of the toes, the tracks on past it)
  const sc = outer?.scissors?.length ?? 0;
  const Rd = outer?.scissors?.radius ?? R;
  const bx = scissorsBladeLength(Rd);
  /** (the double crossover) x level with d round the loop, on a rail o out from the train's track. */
  const ringX = (d: number, o: number) => loopPoint(d, o).x;
  const xEnd1 = mirror ? Math.max(xEnd, -crossingX(R) + margin) : sc ? ringX(sc, consist.halfGauge) + xEnd : xEnd;
  const xEnd2 = mirror ? mirror.ring[1] + xEnd : sc ? ringX(sc, R2 - R + consist.halfGauge) + xEnd : xEnd;
  /**
   * The scissors' blades on a ring's rail o out from the train's track, facing the other track: at
   * its toes, and where the diagonals join. Each bx along x from its toe, as buildSwitch lays the
   * blade (not bx round the curve, which reaches less far along x: the fixed rail would start short of
   * the blade's heel, and its end show beside it).
   */
  const scBlades = (o: number): [number, number][] => (sc ? [[0, bx], [ringX(sc, o) - bx, ringX(sc, o)]] : []);
  const Rc = CROSSOVER_RADIUS;
  const bc = bladeLength(Rc);

  /** The tracks' centre lines' z at x, near the junction. */
  const centres = (x: number) => [
    -R,
    ...(outer ? [-R2] : []),
    ...[R, R2].filter((r) => Math.abs(x) < r).map((r) => ringZ(r, x)),
    ...[slip, slip2].flatMap((sl) => (sl && x > sl.from && x < sl.to ? [slipZ(sl, x)] : [])),
    ...(slip2 && x > -slip2.to && x < -slip2.from ? [slipZ(slip2, -x)] : []),
  ];
  /**
   * A switch of rails a and b (see buildSwitch), its motor on the side `prefer` unless the other
   * needs less reach: as near as usual, or else just beyond whichever track stands in the way.
   */
  const switchAt = (a: JunctionRail, b: JunctionRail, toeX: number, back: 1 | -1, len: number, prefer: 1 | -1, toeB = toeX) => {
    const x = toeX + back * BAR_FROM_TOE;
    const zc = (a.z(x) + b.z(x)) / 2;
    const yaw = yawAt(x, zc);
    const room = consist.sleeperLen / 2 + MOTOR_D / 2 + 0.1; // (a motor clear of a track's sleepers)
    const reach = (side: number) => {
      let r = hg + MOTOR_REACH;
      for (const dz of centres(x).map((z) => (z - zc) * side * Math.cos(yaw)).filter((dz) => dz > 0.5).sort((u, v) => u - v)) if (Math.abs(dz - r) < room) r = dz + hg + MOTOR_REACH;
      return r;
    };
    const [near, far] = [reach(prefer), reach(-prefer)];
    return far < near ? buildSwitch(a, b, toeX, back, -prefer as 1 | -1, len, railMat, far, toeB, yaw) : buildSwitch(a, b, toeX, back, prefer, len, railMat, near, toeB, yaw);
  };
  /** The links' rail pairs, the x between their switches' blades (for the red rails), and where the second rail's red ends if not level with the first's (round a curve their blades are apart). */
  const linkReds: [JunctionRail, JunctionRail, number, number, number?][] = [];
  const b1 = bladeLength(R);
  // (with the mirror, the lead-in's rails carry on past the toe as its rails: straight, then curving)
  const lead = (o: number) => (mirror ? (x: number) => (x < mirror.to ? -R + o : circle(mirror.centre, slip2!.centre[1], slip2!.radius - o, true)(x)) : line(-R + o));
  const A1 = add(lead(hg), xw, mirror ? mirror.ring[0] : 0, -1, [[-b1, 0], ...(slip2 ? [[slip2.to - slip2.blades[1], slip2.to], [0, b1]] as [number, number][] : [])]);
  const link = crossover ?? slip;
  const S1 = add(lead(-hg), xw, mirror ? mirror.ring[1] : 0, 1, [...(link ? [[link.from, link.from + (slip ? bs : bc)]] as [number, number][] : []), ...(mirror ? [[mirror.ring[1] - slip2!.blades[0], mirror.ring[1]]] as [number, number][] : [])]);
  const O1 = add(ring(R + hg), xr1, xEnd1, 1, [[-b1, 0], ...(mirror ? [[0, b1]] as [number, number][] : []), ...scBlades(hg)]);
  const I1 = add(ring(R - hg), xr1, xEnd1, -1);
  pair(A1, S1);
  pair(O1, I1);
  const switches: (ReturnType<typeof buildSwitch> & { rest: () => number; gang?: string; id: SwitchId })[] = [{ ...buildSwitch(A1, O1, 0, -1, TRACKS === 2 ? 1 : -1, b1, railMat), rest: mainRest(1), id: 'main' }];
  const plain: { z: number }[] = [{ z: -R + hg }, { z: -R - hg }];
  const rings = [R + hg, R - hg].map((r) => ({ r, from: xr1, to: xEnd1 }));
  if (outer) {
    const b2 = bladeLength(R2);
    const A2 = add(line(-R2 + hg), xw, 0, -1, [[-b2, 0], ...(crossover ? [[crossover.to - bc, crossover.to] as [number, number]] : [])]);
    const S2 = add(line(-R2 - hg), xw, 0, 1);
    const O2 = add(ring(R2 + hg), xr2, xEnd2, 1, [[-b2, 0], ...(slip ? [[onRingOf(slip.to)[1] - bsFar, onRingOf(slip.to)[1]] as [number, number]] : [])]);
    const I2 = add(ring(R2 - hg), xr2, xEnd2, -1, slip2 ? [[onRingOf(slip2.from)[0], onRingOf(slip2.from)[0] + slip2.blades[0]], [mirror!.ring[0] - slip2.blades[0], mirror!.ring[0]]] : scBlades(R2 - R - hg));
    pair(A2, S2);
    pair(O2, I2);
    switches.push({ ...buildSwitch(A2, O2, 0, -1, -1, b2, railMat), rest: mainRest(2), id: 'main2' });
    plain.push({ z: -R2 + hg }, { z: -R2 - hg });
    rings.push(...[R2 + hg, R2 - hg].map((r) => ({ r, from: xr2, to: xEnd2 })));
    if (sc) {
      // The double crossover: a diagonal off each track at the toes (d = 0), outwards from the
      // train's and inwards from the outer one, onto the other sc along; laid round the loop, each two
      // curves of radius Rd reversing halfway (see scissorsOffset), the second the first's mirror image
      // across the middle between the tracks (so its rails swap sides). Each diagonal's switches are
      // thrown together
      const s = R2 - R;
      const off = (d: number) => scissorsOffset(s, sc, Rd, d);
      /** A diagonal's rail o out from its centre line (off its train's track if not mirrored, else the outer one's). */
      const diagonal = (o: number, mirrored: boolean) => {
        const l = loopLine(R, (d) => (mirrored ? s - off(d) : off(d)) + o, 0, sc);
        return { z: l.z, x0: l.x(0), x1: l.x(sc), at: l.x };
      };
      const [ap, am, bm, bp] = [diagonal(-hg, false), diagonal(hg, false), diagonal(hg, true), diagonal(-hg, true)];
      // (each blade bx along x from its toe, as on the rings: see scBlades)
      const Ap = add(ap.z, ap.x0, ap.x1, -1, [[ap.x0, ap.x0 + bx]]);
      const Am = add(am.z, am.x0, am.x1, 1, [[am.x1 - bx, am.x1]]);
      const Bm = add(bm.z, bm.x0, bm.x1, 1, [[bm.x0, bm.x0 + bx]]);
      const Bp = add(bp.z, bp.x0, bp.x1, -1, [[bp.x1 - bx, bp.x1]]);
      // (each fixed end, where its rail runs on onto a ring's at a slight angle, cut along that
      // ring's rail: each cut square to its own line, the two would leave a sliver of a notch)
      Ap.joins = [null, I2];
      Am.joins = [O1, null];
      Bm.joins = [null, O1];
      Bp.joins = [I2, null];
      pair(Ap, Am);
      pair(Bm, Bp);
      // (each diagonal's red between its two switches' blades: bx along x from each toe, see below)
      linkReds.push([Ap, Am, bx, ap.x1 - bx, am.x1 - bx], [Bm, Bp, bx, bm.x1 - bx, bp.x1 - bx]);
      // (the far ones turned with the track there, as its timbers are)
      switches.push({ ...switchAt(O1, Ap, 0, 1, bx, 1), rest: () => 0, gang: 'mirror', id: 'mirror' });
      switches.push({ ...switchAt(I2, Am, ringX(sc, s - hg), -1, bx, -1, am.x1), rest: () => 0, gang: 'mirror', id: 'mirrorRing' });
      switches.push({ ...switchAt(I2, Bm, 0, 1, bx, -1), rest: () => 0, gang: 'xo', id: 'xoLead2' });
      switches.push({ ...switchAt(O1, Bp, ringX(sc, hg), -1, bx, 1, bp.x1), rest: () => 0, gang: 'xo', id: 'xoLead' });
    }
    if (crossover) {
      // Two curves reversing halfway: leaving the train's track outwards, arriving on the outer one
      const { from, to } = crossover;
      const mid = (from + to) / 2;
      const rail = (o: number) => (x: number) => (x < mid ? circle(from, -R - Rc, Rc + o, false)(x) : circle(to, -R2 + Rc, Rc - o, true)(x));
      const Xp = add(rail(hg), from, to, -1, [[from, from + bc]]);
      const Xm = add(rail(-hg), from, to, 1, [[to - bc, to]]);
      pair(Xp, Xm);
      linkReds.push([Xp, Xm, from + bc, to - bc]);
      switches.push({ ...buildSwitch(S1, Xp, from, 1, 1, bc, railMat), rest: () => 0, id: 'xoLead' });
      switches.push({ ...buildSwitch(A2, Xm, to, -1, -1, bc, railMat), rest: () => 0, id: 'xoLead2' });
    }
    if (slip) {
      // Leaving the train's lead-in outwards, onto the outer ring where it touches it (see slipAt).
      // Short of each end it runs below the track it joins, so the blades are the rails facing each
      // other there: the lead-in's −z one and the slip's +z one, then the ring's −z one and the
      // slip's +z one again
      const { from, to, centre: [cx, cz], radius } = slip;
      const [toP, toM] = onRingOf(to);
      const Sp = add(circle(cx, cz, radius + hg, false), from, toP, -1, [[from, from + bs], [toP - bsFar, toP]]);
      const Sm = add(circle(cx, cz, radius - hg, false), from, toM, 1);
      pair(Sp, Sm);
      linkReds.push([Sp, Sm, from + bs, toP - bsFar]);
      switches.push({ ...switchAt(S1, Sp, from, 1, bs, 1), rest: () => 0, gang: 'slip', id: 'slipLead' });
      switches.push({ ...switchAt(Sp, O2, toP, -1, bsFar, -1, toM), rest: () => 1, gang: 'slip', id: 'slipRing' });
    }
    if (slip2) {
      // Leaving the outer ring inwards short of the diamond, onto the train's lead-in past it (see
      // slip2At). Past each end it runs above the track it leaves, so the blades are the rails
      // facing each other there: the ring's +z one and the slip's −z one, then the lead-in's +z one
      // and the slip's −z one again
      const { from, to, centre: [cx, cz], radius, blades: [bA, bB] } = slip2;
      const [frP, frM] = onRingOf(from);
      const Bm = add(circle(cx, cz, radius + hg, true), frM, to, 1, [[frM, frM + bA], [to - bB, to]]);
      const Bp = add(circle(cx, cz, radius - hg, true), frP, to, -1);
      pair(Bm, Bp);
      linkReds.push([Bm, Bp, frM + bA, to - bB]);
      switches.push({ ...switchAt(I2, Bm, frP, 1, bA, 1, frM), rest: () => 0, gang: 'slip', id: 'slip2Ring' });
      switches.push({ ...switchAt(A1, Bm, to, -1, bB, 1), rest: () => 0, gang: 'slip', id: 'slip2Lead' });
      // Its mirror (the rails above): points toe to toe with the train's, and onto the ring
      linkReds.push([S1, A1, b1, mirror!.ring[1] - bA]);
      switches.push({ ...buildSwitch(A1, O1, 0, 1, TRACKS === 2 ? 1 : -1, b1, railMat), rest: () => 1, gang: 'mirror', id: 'mirror' });
      switches.push({ ...switchAt(I2, S1, mirror!.ring[0], -1, bA, 1, mirror!.ring[1]), rest: () => 0, gang: 'mirror', id: 'mirrorRing' });
    }
  }
  // (?debug=red-rail) The links' own red rails, along their rails between their switches' blades
  if (DEBUG.has('red-rail') && linkReds.length) {
    const parts = linkReds.flatMap(([a, b, x0, x1, bx1 = x1]) => ([[a, x1], [b, bx1]] as const).map(([r, e]) => redStrip(r.z, x0, e, r.flange * (RAIL_W / 2 + FLANGEWAY / 2))));
    g.add(new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshBasicMaterial({ color: 0xff0000 })));
  }
  installSwitches(g, switches);
  const grass = grassTrack();
  const laid = layJunction(rails, switches.flatMap((s) => s.sweep), grass);
  g.add(mesh(laid.rails, railMat), mesh(laid.guards, guardRailMat()), mesh(laid.plates, railMat));
  if (laid.grooves) g.add(...grooveMeshes(laid.grooves));
  // Elsewhere: the lead-ins up to the junction, and the rings round from it (grass track: each with a
  // guard rail beside it, on its flange side, as the junction's: see GUARD_OFF)
  const guardMat = guardRailMat();
  const [gy0, gy1] = [RAIL_TOP - GUARD_DEPTH, RAIL_Y - RAIL_H / 2 + GUARD_H];
  /** Towards a rail's track's middle (±1 across): the side its flanges and its guard are on. */
  const inward = (rail: number, centres: number[]) => Math.sign(centres.reduce((c, q) => (Math.abs(q - rail) < Math.abs(c - rail) ? q : c)) - rail);
  if (xw > leadStart)
    for (const { z } of plain) {
      g.add(box(xw - leadStart, RAIL_H, RAIL_W, railMat, (leadStart + xw) / 2, RAIL_Y, z));
      if (grass) {
        const side = inward(z, [-R, ...(outer ? [-outer.R2] : [])]);
        g.add(box(xw - leadStart, gy1 - gy0, GUARD_W, guardMat, (leadStart + xw) / 2, (gy0 + gy1) / 2, z + side * GUARD_OFF));
        g.add(...grooveMeshes(new THREE.BoxGeometry(xw - leadStart, GROOVE_Y - GROOVE_FLOOR, FLANGEWAY).translate((leadStart + xw) / 2, (GROOVE_Y + GROOVE_FLOOR) / 2, z + side * (RAIL_W / 2 + FLANGEWAY / 2))));
      }
    }
  // (round the loop: from where the junction's rails end past the toe, to where they start behind it)
  const dz = junctionShift(R);
  for (const { r, from, to } of rings) {
    // (each end run JOIN_OVERLAP into the junction's rail: its ends, cut from polygons rounded to
    // 0.1 mm, don't quite meet these exact ones, and the crack shows the dark end faces)
    const [d0, d1] = [(to > 0 && STRAIGHT_STATIONS ? to : R * Math.asin(to / r)) - JOIN_OVERLAP, loopLength() + R * Math.asin(from / r) + JOIN_OVERLAP];
    // (no end faces: inside the junction's rails, their top edges would flicker through its top)
    for (const geo of loopSlabGeometry(d0, d1, r - R - RAIL_W / 2, r - R + RAIL_W / 2, RAIL_H, RAIL_Y - RAIL_H / 2, false)) g.add(mesh(geo.translate(0, 0, -dz), railMat));
    if (grass) {
      const side = inward(r, [R, ...(outer ? [outer.R2] : [])]);
      const o = r - R + side * GUARD_OFF;
      for (const geo of loopSlabGeometry(d0, d1, o - GUARD_W / 2, o + GUARD_W / 2, gy1 - gy0, gy0, false)) g.add(mesh(geo.translate(0, 0, -dz), guardMat));
      // (and the groove between, over the grass: see GROOVE_Y)
      const og = r - R + side * (RAIL_W / 2 + FLANGEWAY / 2);
      for (const geo of loopSlabGeometry(d0, d1, og - FLANGEWAY / 2, og + FLANGEWAY / 2, GROOVE_Y - GROOVE_FLOOR, GROOVE_FLOOR)) g.add(...grooveMeshes(geo.translate(0, 0, -dz)));
    }
  }
  g.position.z = dz;
  g.traverse((c) => {
    c.castShadow = true;
    c.receiveShadow = true;
  });
  return g;
}

/** z of the crossover's centre line at x (from ≤ x ≤ to): leaving the track at z = −R on one curve, reversing halfway onto another into the track s further out. */
export function crossoverZ(R: number, s: number, from: number, to: number, x: number, Rc = CROSSOVER_RADIUS): number {
  return x < (from + to) / 2 ? -R - Rc + Math.sqrt(Rc * Rc - (x - from) ** 2) : -R - s + Rc - Math.sqrt(Rc * Rc - (x - to) ** 2);
}

/**
 * With two tracks, a link that lets a train cross between them (the crossover, or a slip): its
 * centre line z(x) from x = from to x = to, and where its switches' blades are on the track at
 * either end (their x, along that track's rails).
 */
export type LinkEnd = 'lead1' | 'lead2' | 'ring1' | 'ring2';
export interface Link {
  from: number;
  to: number;
  z: (x: number) => number;
  spans: [[number, number], [number, number]];
  /** The track each end is on: the train's lead-in, the outer one's, or either ring. */
  ends: [LinkEnd, LinkEnd];
  /**
   * (round a curve) The far end's blades on each of that track's rails (its inner, then its outer):
   * level with the toe they're apart along x, so each rail's red breaks for its own.
   */
  farRails?: [[number, number], [number, number]];
}

/**
 * Sleepers and rails round the curve inside the tunnel (TUNNEL_BEND, centre (x0, 0), radius R), and the
 * bed between radii `bed` if given (one bed under both tracks).
 */
export function buildTunnelTrack(R: number, x0: number, bed: [number, number] | null): THREE.Group {
  const g = new THREE.Group();
  const grass = grassTrack();
  if (bed) {
    // World angles −π/2 − TUNNEL_BEND..−π/2 about (x0, 0); RingGeometry's θ maps to world −θ once laid flat.
    // (grass track: a road surface instead, just under the rails' tops)
    const ballastGeo = new THREE.RingGeometry(bed[0], bed[1], Math.ceil((TUNNEL_BEND * bed[1]) / 0.513), 4, Math.PI / 2, TUNNEL_BEND) // (fine enough for the fade)
      .rotateX(-Math.PI / 2)
      .translate(x0, grass ? ROAD_Y : LEAD_BED_TOP, 0);
    const ballast = new THREE.Mesh(
      darkenInTunnel(ballastGeo, x0, R),
      tunnelFog(mat(grass ? 0xd8d2c4 : 0x9a8f80, { roughness: 1, vertexColors: true })),
    );
    ballast.visible = grass || !DEBUG.has('no-ballast');
    g.add(ballast);
  }

  const count = Math.floor((TUNNEL_BEND * R) / SLEEPER_PITCH);
  const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(SLEEPER_W, SLEEPER.h, consist.sleeperLen), tunnelFog(mat(0x6b4a2f)), count);
  const dummy = new THREE.Object3D();
  const shade = new THREE.Color();
  for (let k = 0; k < count; k++) {
    const phi = -Math.PI / 2 - ((k + 0.5) * SLEEPER_PITCH) / R;
    const x = x0 + R * Math.cos(phi);
    const z = R * Math.sin(phi);
    dummy.position.set(x, SLEEPER.top - SLEEPER.h / 2, z);
    dummy.rotation.set(0, tangentYaw(phi), 0);
    dummy.updateMatrix();
    sleepers.setMatrixAt(k, dummy.matrix);
    const l = tunnelLight(x, z, x0, R);
    sleepers.setColorAt(k, shade.setRGB(l, l, l));
  }
  if (!grass) g.add(sleepers);

  // The same steel as outside (unlit grey would show the dark rail sides light), faded with depth
  const railMat = tunnelFog(polishedTops(plainRailMat()));
  railMat.vertexColors = true;
  for (const [r, inward] of [[R - consist.halfGauge, 1], [R + consist.halfGauge, -1]] as const) {
    const rail = railArc(r, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2).translate(x0, 0, 0);
    g.add(mesh(darkenInTunnel(rail, x0, R), railMat));
    // (grass track: its guard rail too, on its flange side)
    if (grass) {
      const [y0, y1] = [RAIL_TOP - GUARD_DEPTH, RAIL_Y - RAIL_H / 2 + GUARD_H];
      const rg = r + inward * GUARD_OFF;
      const guard = arcSlabGeometry(rg - GUARD_W / 2, rg + GUARD_W / 2, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2, y1 - y0, y0).translate(x0, 0, 0);
      const guardMat = tunnelFog(guardRailMat());
      guardMat.vertexColors = true;
      g.add(mesh(darkenInTunnel(guard, x0, R), guardMat));
      // (its groove: on the road surface in here, see buildTunnelTrack's bed)
      const rf = r + inward * (RAIL_W / 2 + FLANGEWAY / 2);
      const top = ROAD_Y + 0.0005;
      g.add(...grooveMeshes(arcSlabGeometry(rf - FLANGEWAY / 2, rf + FLANGEWAY / 2, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2, top - GROOVE_FLOOR, GROOVE_FLOOR).translate(x0, 0, 0)));
    }
  }
  // The fade alone darkens them: the hill's shadow would fall across in a hard edge
  g.traverse((o) => (o.receiveShadow = false));
  return g;
}
