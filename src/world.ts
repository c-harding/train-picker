import * as THREE from 'three';
import { assignPillColors } from './sign';
import { hillClearance, makeTerrain, type Terrain } from './terrain';
import { box, disposeTree, indexedGeo, mat } from './util';
import { homeName } from './names';
import { halfGauge, type LineNeeds, needs, platformHeight, setLineNeeds, trainLength, type TrainOnLine } from './lineNeeds';
import { state, type Station } from './state';
import { scissorsBladeLength, trackReach, BED_TOP, GROUND_Y, grassTrack, LEAD_BED_TOP, platformEdge, ROAD_Y, setTrack, bladeLength, footprints, CROSSOVER_RADIUS, crossoverAt, loopReach, OUTER_PLATFORM_EDGE, runOffReach, scissors as scissorsAt, scissorsOffset, setPlatformEdges, stationLength, type Slip, slipAt, slip2At, slipZ, HOME_PLATFORM_INNER, TRACK_SPACING, TRACKS, HOME_PLATFORM_OUTER, JOIN_ANGLE, PLATFORM_INNER, PLATFORM_OUTER, posToMid, RAMP_LEN, ringLayout, runTrack, setBranchMarks, setHomePlatformEdge, setHomeMid, setTrackClearance, setTunnelCurveX, setTunnelMouthX, setTunnelOccluder, startMid, STATION_HALF, TUNNEL_BEND } from './layout';
import { camera, groundMat, scene, sun } from './scene';
import { resetCamera, updateFog } from './camera';
import { scenery } from './cameraState';
import { STATION_VIEW_LOWEST } from './closeUps';
import { showWeather } from './weather';
import { DEBUG } from './debug';
import { makeForest, setForestLeafTiles, WORLD_SCALE } from './forest';
import { addTramStop, CROSSING, tramStops } from './tramStop';
import { addLoopPlatform, addOuterRingPlatform, addRingPlatform, addStraightPlatform, BOARD, buildingFront, FIGURE_FROM_BACK, figureDoor, HOME_COLOR, makeStation, refreshStations, setHomePlatform, setHomeStation, setSignScale, setStations, showHomeStation, signCentreY, signHeight, STATION_COLORS, stations } from './stations';
import { buildNetwork, junctionPaths, layAt, layRoute, posAt, route } from './network';
import { junctionBedGeometry } from './bed';
import { loopBandGeometry, loopLength, loopNearest, loopPoint, loopRadius, loopShape, loopYaw, STRAIGHT_STATIONS } from './loop';
import { alignSwitches, layoutRebuilt } from './drive';
import { buildJunction, buildTunnelTrack, crossoverZ, type Link, type LinkEnd } from './track';
import { buildCatenary } from './catenary';
import { buildCentreRail, buildThirdRail } from './conductorRails';
import { buildRedRails } from './redRails';
import { buildSleepers, type SleeperAt } from './sleepers';
import { restoreSwitchPicks, switchPicks } from './switches';
import { type CentreLine, loopLine } from './trackLines';

let world: THREE.Group | null = null;
/** Marks track (rails, sleepers, the third rail) to be walked over as if not there: the ballast or ground beneath is underfoot. */
const track = <T extends THREE.Object3D>(o: T): T => ((o.userData.walkThrough = true), o);
/** The track's geometry when the world was last built (see buildWorld's end). */
let builtTrack = '';

/**
 * The bed's reach either side of the lead-ins at x (inner: towards +z of the train's, outer: beyond
 * the outer one's), as vehicles running off the tunnel's curve (at x = leadStart) and the ring's
 * (the circle, ahead of the points at x = 0) reach (see runOffReach); both curves bend towards +z.
 */
function leadReach(x: number, leadStart: number): { inner: number; outer: number } {
  const [r, r2] = [state.radius, state.radius + TRACK_SPACING];
  const curves = [(rr: number) => runOffReach(rr)(x - leadStart), ...(STRAIGHT_STATIONS ? [] : [(rr: number) => runOffReach(rr)(-x)])];
  return { inner: Math.max(...curves.map((c) => c(r).inner)), outer: Math.max(...curves.map((c) => c(r2).outer)) };
}

/**
 * (London's tube trains) Their tunnels: just high enough to clear the body (its roof an arch over
 * its width, from the shoulders) by TUBE_HEADROOM under a semicircular arch as wide as the bed;
 * with two tracks a bore round each. Other trains: the usual (none).
 */
const TUBE_HEADROOM = 0.3;
function tubeBore(reach: number, two: boolean): { spring: number; twin: number | null } | null {
  if (needs().power.kind !== 'fourRail') return null;
  const D = needs().section;
  const hw = D.width / 2;
  // (the springing that lets the arch clear the body's top at every place across it)
  let spring = 0;
  for (let k = 0; k <= 20; k++) {
    const z = (hw * k) / 20;
    const top = D.eaves + D.roofRise * Math.sqrt(Math.max(0, 1 - (z / hw) ** 2)) + TUBE_HEADROOM;
    spring = Math.max(spring, top - reach * Math.sqrt(Math.max(0, 1 - (z / reach) ** 2)));
  }
  return { spring, twin: two ? reach : null };
}

/**
 * The lead-in's bed (z = -R, inner side towards +z, any second track outside), from the
 * tunnel's curve to the ring's: narrowing from each curve's reach to the straight's, and out
 * to the home platforms' edges beside the platforms and their ramps (x in homeEnds; the near
 * one's edge `homeNear` from the track, if there is one).
 */
function leadBallastGeometry(R: number, leadStart: number, homeEnds: number[], homeNear: number | null): THREE.BufferGeometry {
  const [h0, h1] = homeEnds;
  const atHome = (x: number) => x >= h0 && x <= h1;
  const outerAt = (x: number) => (atHome(x) ? HOME_PLATFORM_OUTER : TRACK_SPACING + leadReach(x, leadStart).outer);
  const innerAt = (x: number) => (atHome(x) && homeNear !== null ? homeNear : leadReach(x, leadStart).inner);
  // (every half metre, and either side of the platform's ends)
  const xs = [...Array.from({ length: Math.ceil(-leadStart / 0.5) + 1 }, (_, i) => Math.min(0, leadStart + i * 0.5)), h0 - 1e-3, h0, h1, h1 + 1e-3].filter((x) => x >= leadStart && x <= 0).sort((a, b) => a - b);
  const pos: number[] = [];
  const idx: number[] = [];
  xs.forEach((x, i) => {
    pos.push(x, 0, -R - outerAt(x), x, 0, -R + innerAt(x));
    if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
  });
  return indexedGeo(pos, idx);
}

/**
 * The ballast beds round the loop and along the lead-in (on grass track a road surface through the
 * cutting instead); returns their material, for the bed round the junction.
 */
function addBeds(g: THREE.Group, R: number, leadStart: number, tunnelReach: { inner: number; outer: number }, slopeStart: number, homeX: number, homeEnds: number[], homeNear: number | null): THREE.MeshStandardMaterial {
  const ballastMat = mat(0x9a8f80, { roughness: 1 });
  // (none on grass track: the grass up level with the rails instead, see setTrack)
  ballastMat.visible = !DEBUG.has('no-ballast') && !grassTrack();
  // (grass track: a road surface instead through the cutting to the tunnel, and on round in it: see buildTunnelTrack)
  if (grassTrack()) {
    const [z0, z1] = [-(R + TRACK_SPACING) - tunnelReach.outer, -R + tunnelReach.inner];
    // (on to the home stop's crossing, if it's a tram stop: its outer edge, see addTramStop)
    const roadEnd = tramStops() ? Math.max(slopeStart, homeX - trainLength() / 2 - RAMP_LEN - CROSSING.w) : slopeStart;
    const road = box(roadEnd - leadStart, ROAD_Y - GROUND_Y, z1 - z0, mat(0xd8d2c4), (leadStart + roadEnd) / 2, (GROUND_Y + ROAD_Y) / 2, (z0 + z1) / 2);
    road.castShadow = false;
    road.receiveShadow = true;
    g.add(road);
  }
  const ballast = new THREE.Mesh(loopBandGeometry((d) => -loopReach(d).inner, (d) => TRACK_SPACING + loopReach(d).outer, BED_TOP), ballastMat);
  ballast.receiveShadow = true;
  g.add(ballast);
  const leadBallast = new THREE.Mesh(leadBallastGeometry(R, leadStart, homeEnds, homeNear), ballastMat);
  leadBallast.position.y = LEAD_BED_TOP;
  leadBallast.receiveShadow = true;
  g.add(leadBallast);
  return ballastMat;
}

/** (?debug=reach) Each track's own reach round the loop, as a band just over the bed: the train's red, the outer one blue. */
function addReachBands(g: THREE.Group): void {
  const band = (o: number, color: number, lift: number) => {
    const mesh = new THREE.Mesh(
      // (over the highest bed, the lead-in's, so the junction's and the lead-in's don't hide it; grass track has none)
      loopBandGeometry((d) => o - trackReach(d, o).inner, (d) => o + trackReach(d, o).outer, (grassTrack() ? GROUND_Y : LEAD_BED_TOP) + lift),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    mesh.renderOrder = 3;
    g.add(mesh);
  };
  band(0, 0xff3030, 0.004);
  if (TRACKS === 2) band(TRACK_SPACING, 0x3060ff, 0.008);
}

/**
 * (two tracks) The links between them: the outer ring crosses the train's lead-in, and a crossover
 * links the lead-ins or a slip links the train's lead-in to the outer ring (see JUNCTION_LINK), each
 * with its centre line; rc is the corner's radius, which the junction is built about.
 */
function junctionLinks(R: number, rc: number, two: boolean) {
  const R2 = R + TRACK_SPACING;
  const crossover = two ? crossoverAt(R) : null;
  const slip = two ? slipAt(R) : null;
  const slip2 = two ? slip2At(R) : null;
  // (where a slip meets the outer ring, its switch's blades on the ring's rails are a little along
  // from its centre line's toe: half a gauge out along the line to the ring's centre)
  const hg = halfGauge();
  const slipLink = (sl: Slip, ends: [LinkEnd, LinkEnd]): Link => {
    const [b0, b1] = sl.blades;
    const spans: Link['spans'] = ends[0] === 'ring2'
      ? [[(sl.from * (R2 - hg)) / R2, (sl.from * (R2 - hg)) / R2 + b0], [sl.to - b1, sl.to]]
      : [[sl.from, sl.from + b0], [(sl.to * (R2 + hg)) / R2 - b1, (sl.to * (R2 + hg)) / R2]];
    return { from: sl.from, to: sl.to, z: (x) => slipZ(sl, x), spans, ends };
  };
  // The inner slip mirrored across the points' toe: the lead-in carried straight on past them, then
  // curving onto the outer ring
  const mirrorLink = (sl: Slip): Link => {
    const toe = (-sl.from * (R2 - hg)) / R2;
    return { from: 0, to: -sl.from, z: (x) => (x < -sl.to ? -R : slipZ(sl, -x)), spans: [[0, bladeLength(R)], [toe - sl.blades[0], toe]], ends: ['ring1', 'ring2'] };
  };
  // The double crossover's diagonals past the points: off the train's track outwards, and its
  // mirror image off the outer one inwards (see scissorsOffset), laid round the loop; their blades
  // on the tracks they leave and join, as x along those
  const scissors = scissorsAt();
  const scissorsLink = ({ length, radius }: { length: number; radius: number }, mirrored: boolean): Link => {
    const s = TRACK_SPACING;
    const line = loopLine(rc, (d) => (mirrored ? s - scissorsOffset(s, length, radius, d) : scissorsOffset(s, length, radius, d)), 0, length);
    const b = scissorsBladeLength(radius);
    const x = (d: number, o: number) => loopPoint(d, o).x;
    // (the far end: on each rail of the track it joins from where that rail meets the diagonal's,
    // round the curve apart along x)
    const hg = halfGauge();
    const oFar = mirrored ? 0 : s;
    const farRails = [x(length, oFar - hg), x(length, oFar + hg)].map((t): [number, number] => [t - b, t]) as [[number, number], [number, number]];
    // (each blade b along x from its toe, as the junction lays it: see buildJunction's scBlades)
    return { from: 0, to: line.x(length), z: line.z, spans: [[0, b], [Math.min(...farRails.map((r) => r[0])), Math.max(...farRails.map((r) => r[1]))]], farRails, ends: mirrored ? ['ring2', 'ring1'] : ['ring1', 'ring2'] };
  };
  const links: Link[] = scissors
    ? [scissorsLink(scissors, false), scissorsLink(scissors, true)]
    : crossover
    ? [{ ...crossover, z: (x) => crossoverZ(R, TRACK_SPACING, crossover.from, crossover.to, x), spans: [[crossover.from, crossover.from + bladeLength(CROSSOVER_RADIUS)], [crossover.to - bladeLength(CROSSOVER_RADIUS), crossover.to]], ends: ['lead1', 'lead2'] }]
    : [...(slip ? [slipLink(slip, ['lead1', 'ring2'])] : []), ...(slip2 ? [slipLink(slip2, ['ring2', 'lead1']), mirrorLink(slip2)] : [])];
  return { crossover, slip, slip2, scissors, links };
}

/** The home station: on the far side of the lead-in, its platform facing the track (and with two tracks a second one on the near side, homeNear from it). */
function placeHomeStation(g: THREE.Group, R: number, homeX: number, homeNear: number | null, leadStart: number): void {
  const home = makeStation(homeName(), HOME_COLOR, 1);
  setHomeStation(home);
  home.group.position.set(homeX, 0, -R - HOME_PLATFORM_INNER);
  g.add(home.group);
  const homePlatform = addStraightPlatform(g, R, homeX, homeNear);
  setHomePlatform(homePlatform);
  // (a tram stop: the road surface, guard rails and crossings, shown with the platforms; o across
  // away from the loop)
  if (tramStops()) {
    const depth = HOME_PLATFORM_INNER - HOME_PLATFORM_OUTER;
    // (one track: out to the ballast's edge on the near side)
    const near = homeNear === null ? { front: (u: number) => -leadReach(homeX + u, leadStart).inner, back: -leadReach(homeX, leadStart).inner } : { front: () => -homeNear, back: -(homeNear + depth) };
    addTramStop(homePlatform, { at: (u, o) => new THREE.Vector3(homeX + u, 0, -R - o), tracks: TRACKS === 2 ? [0, TRACK_SPACING] : [0], low: near, high: { front: () => HOME_PLATFORM_OUTER, back: HOME_PLATFORM_INNER }, half: trainLength() / 2, building: 'high' });
  }
  // (two tracks) The home station's three boards on the near platform: just beyond its back edge,
  // facing the track
  if (homeNear !== null) {
    const zBack = -R + homeNear + (HOME_PLATFORM_INNER - HOME_PLATFORM_OUTER) + BOARD.behind;
    home.group.updateMatrixWorld();
    home.oppositeBoards.forEach((b, i) => {
      b.position.copy(home.group.worldToLocal(new THREE.Vector3(homeX + ((i - 1) * trainLength()) / 3, 0, zBack)));
      b.rotation.y = Math.PI;
      b.visible = true;
    });
  }
  if (homeNear !== null && runTrack() === 1) {
    // The waiting figure on the near platform, where the train stops (on the far one, by the
    // building, for a train on the outer track): as far in from its back edge
    home.group.updateMatrixWorld();
    const at = home.group.localToWorld(home.figure.position.clone());
    at.z = -R + homeNear + (HOME_PLATFORM_INNER - HOME_PLATFORM_OUTER) - FIGURE_FROM_BACK;
    home.figure.position.copy(home.group.worldToLocal(at));
  }
  showHomeStation();
}

/** A station round the loop, the i'th (for its colour), d along it: inside the ring, its platform facing out towards the track, with its boards and waiting figure. */
function placeLoopStation(g: THREE.Group, name: string, i: number, d: number, R: number): Station {
  const R2 = R + TRACK_SPACING;
  const st = makeStation(name, STATION_COLORS[i % STATION_COLORS.length], -1);
  st.d = d;
  // (the loop's radius there, and its curvature: 0 on a straight)
  const r = loopRadius(st.d);
  const k = r ? 1 / r : 0;
  const at = (u: number, o: number) => {
    const q = loopPoint(st.d + u, o);
    return st.group.worldToLocal(new THREE.Vector3(q.x, 0, q.z));
  };
  // The building's front sits on the straight part of the platform's back edge (a chord on a curve)
  const front = buildingFront(r);
  const q = loopPoint(st.d, -front.inset);
  st.group.position.set(q.x, 0, q.z);
  st.group.rotation.y = loopYaw(st.d) + Math.PI;
  g.add(st.group);
  // (one length for the station's platforms, as long as the train laid along either track)
  const len = stationLength(r);
  if (r) addRingPlatform(g, R, JOIN_ANGLE + st.d / R, len);
  else addLoopPlatform(g, st.d, -1, (u) => platformEdge(loopReach(st.d + u).inner), PLATFORM_INNER);
  if (TRACKS === 2) {
    if (r) addOuterRingPlatform(g, R2, R2 + OUTER_PLATFORM_EDGE, JOIN_ANGLE + st.d / R, len, tramStops() ? R : R2);
    else addLoopPlatform(g, st.d, 1, (u) => TRACK_SPACING + platformEdge(loopReach(st.d + u).outer), TRACK_SPACING + OUTER_PLATFORM_EDGE + PLATFORM_INNER - PLATFORM_OUTER);
  }
  // (a tram stop: the road surface between the platforms, guard rails and crossings)
  if (tramStops()) {
    const low = { front: (u: number) => (r ? -PLATFORM_OUTER : -platformEdge(loopReach(st.d + u).inner)), back: -PLATFORM_INNER };
    const high =
      TRACKS === 2
        ? { front: (u: number) => TRACK_SPACING + (r ? OUTER_PLATFORM_EDGE : platformEdge(loopReach(st.d + u).outer)), back: TRACK_SPACING + OUTER_PLATFORM_EDGE + PLATFORM_INNER - PLATFORM_OUTER }
        : // (one track: out to the ballast's edge, which is laid as wide as for two)
          { front: (u: number) => TRACK_SPACING + loopReach(st.d + u).outer, back: TRACK_SPACING + loopReach(st.d).outer };
    // (the middle of the space between the trams: the train's track's reach outwards, the outer one's inwards)
    const between = (u: number) => (trackReach(st.d + u, 0).outer + TRACK_SPACING - trackReach(st.d + u, TRACK_SPACING).inner) / 2;
    addTramStop(g, { at: (u, o) => { const q = loopPoint(st.d + u, o); return new THREE.Vector3(q.x, 0, q.z); }, tracks: TRACKS === 2 ? [0, TRACK_SPACING] : [0], low, high, half: len / 2, building: 'low', between });
  }
  // Name boards: just behind the platform's back edge, facing the track, halfway (along it)
  // between the building's ends and the platform's ends
  const boardO = -(PLATFORM_INNER + BOARD.behind);
  const boardU = (front.half + len / 2) / 2;
  st.group.updateMatrixWorld();
  st.boards.forEach((b, i) => {
    // (local −x is ahead: the group faces back along the loop)
    const u = (i ? -1 : 1) * boardU;
    b.position.copy(at(u, boardO));
    b.rotation.y = -u * k;
  });
  // (two tracks) The opposite platform's three: just beyond its back edge, at its middle and a
  // third of a platform either side, facing the track (inwards: turned round)
  if (TRACKS === 2) {
    const o = TRACK_SPACING + OUTER_PLATFORM_EDGE + (PLATFORM_INNER - PLATFORM_OUTER) + BOARD.behind;
    st.oppositeBoards.forEach((b, i) => {
      // (a third of a platform along the outer track: less along the train's)
      const u = -((i - 1) * len) / 3 / (1 + TRACK_SPACING * k);
      b.position.copy(at(u, o));
      b.rotation.y = -u * k + Math.PI;
      b.visible = true;
    });
  }
  // The waiting figure at its door, measured along the track the train runs on (towards +d),
  // and a fixed distance in from the back edge of that track's platform, so it doesn't drift
  // towards the track. (On the outer track: from the front one of the boards there, a third of a
  // platform along it, and in d by the ratio of the radii.)
  if (runTrack() === 2) {
    const back = TRACK_SPACING + OUTER_PLATFORM_EDGE + (PLATFORM_INNER - PLATFORM_OUTER);
    st.figure.position.copy(at(figureDoor(len / 3, r ? r + TRACK_SPACING : Infinity) / (1 + TRACK_SPACING * k), back - FIGURE_FROM_BACK));
  } else st.figure.position.copy(at(figureDoor(boardU, r || Infinity), -(PLATFORM_INNER - FIGURE_FROM_BACK)));
  st.figure.position.y = platformHeight();
  return st;
}

/** The overhead line, or the conductor rails, for the train's power supply. */
function addPower(g: THREE.Group, R: number, rc: number, leadStart: number, links: Link[], terrain: Terrain, homeX: number, homeNear: number | null, sleeper: SleeperAt): void {
  const R2 = R + TRACK_SPACING;
  const two = TRACKS === 2;
  // Every track's centre line, for keeping masts and third rails clear of the other tracks
  const lines: CentreLine[] = [{ loop: 0 }, { lead: -R }];
  if (two) lines.push({ loop: TRACK_SPACING }, { lead: -R2 });
  // (the links' centre lines in the junction's frame: moved to the loop)
  for (const l of links) lines.push({ pts: Array.from({ length: Math.ceil(l.to - l.from) + 1 }, (_, i) => Math.min(l.to, l.from + i)).map((x) => [x, l.z(x) + rc - R] as [number, number]) });
  if (needs().power.kind === 'overhead') g.add(buildCatenary(R, terrain, homeX, two && homeNear !== null ? { s: TRACK_SPACING, lines, homeNear } : null));
  if (needs().power.kind === 'thirdRail' || needs().power.kind === 'fourRail') {
    // Each track's rail (London's positive one: contact on top) on the side away from its platforms:
    // with one track outside the ring and inside the lead-in (the home platform beyond it); with
    // two, both between the tracks. London's negative rail runs down each track's middle.
    const contact = needs().power.kind === 'fourRail' ? 'top' : 'under';
    if (two) {
      g.add(track(buildThirdRail(R, leadStart, 1, -1, lines, homeX, contact, sleeper)));
      g.add(track(buildThirdRail(R2, leadStart, -1, 1, lines, homeX, contact, sleeper)));
    } else g.add(track(buildThirdRail(R, leadStart, 1, 1, lines, homeX, contact, sleeper)));
    if (needs().power.kind === 'fourRail') g.add(track(buildCentreRail(lines, leadStart, two ? [R, R2] : [R], sleeper)));
  }
}

/** Fits the shadow camera to the layout, and the overview to the loop, the lead-in and the signs. */
function fitShadowsAndView(R: number, homeX: number, terrain: Terrain): void {
  // Fit the shadow camera to the layout (the lead-in sticks out to the left)
  const ext = Math.max(R + 16.4, -(terrain.curveStartX - R) + 6.15);
  Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 2.05, far: 246 });
  sun.shadow.camera.updateProjectionMatrix();

  // Default view: from just past the tunnel portal on the left, and just past the
  // front and back of the ring (including the signs of the stations at the back).
  const left = Math.min(homeX - trainLength() / 2 - RAMP_LEN - 0.82, terrain.portalX - 3.075);
  const signTop = signCentreY() + signHeight() / 2 + 0.205;
  scenery.fitPoints = [
    new THREE.Vector3(left, 0, -R),
    new THREE.Vector3(left, signTop, -R - HOME_PLATFORM_INNER), // home station's sign
    new THREE.Vector3(0, signTop, -R + PLATFORM_INNER), // sign of a station at the back
    // The whole loop, ballast included
    ...Array.from({ length: 48 }, (_, i) => {
      const q = loopPoint((i / 48) * loopLength(), TRACK_SPACING + 2.46);
      return new THREE.Vector3(q.x, 0, q.z);
    }),
  ];
}

/** The world, for a train needing lineNeeds; the train put back where it was on it (see TrainOnLine). */
export function buildWorld(lineNeeds: LineNeeds, train: TrainOnLine): void {
  setLineNeeds(lineNeeds, train);
  setTrack(needs().track.grass ? 'grass' : tramStops() ? 'tram' : 'rail');
  // (where the train's middle is, read against the layout as it was built: rebuilt, it goes back
  // there, whatever the train now; the switches stay as they were set)
  const trainMid = train.mid();
  if (route) state.pos = posAt(trainMid);
  const picks = switchPicks();
  if (world) {
    scene.remove(world);
    disposeTree(world);
  }
  world = new THREE.Group();
  scene.add(world);

  const n = state.names.length;
  assignPillColors([...state.names, homeName()]);
  const layout = ringLayout(n);
  const R = state.radius = layout.R;
  setSignScale(Math.max(1, R / 51.25));
  setTrackClearance(loopShape().corner);
  setPlatformEdges(layout.stationS);

  const homeX = startMid(layout.stationS);
  setHomeMid(homeX);

  // Straight lead-in along z = -R, from the tunnel to the junction at x = 0.
  // The train starts at the home station, its whole length alongside the platform.
  // Left of the home station the ground rises into a hill; the line carries on
  // through a cutting and into a tunnel. It starts far enough beyond the loop for a station
  // close-up from that side to see the train over it: clear of sight lines from the train's
  // outer side (on the run track) at the close-up's lowest angle, and of the outer platforms.
  const outside = (runTrack() === 2 ? TRACK_SPACING : 0) + needs().leadWidth / 2;
  const westmost = Math.min(...Array.from({ length: 360 }, (_, i) => loopPoint((i / 360) * loopLength(), outside).x));
  const platforms = TRACKS === 2 ? TRACK_SPACING + OUTER_PLATFORM_EDGE + (PLATFORM_INNER - PLATFORM_OUTER) + 4.1 - outside : 0;
  const slopeStart = Math.min(homeX - STATION_HALF() - 4.1, westmost - Math.max(hillClearance(STATION_VIEW_LOWEST), platforms));
  // Fog scales with the ring: unchanged up to a radius of ~51 m, further out beyond.
  // The ground grows too, so its edge is always lost in the fog.
  scenery.fogBase = { near: Math.max(102.5, R * 2), far: Math.max(266.5, R * 5.2) };
  updateFog();
  // A detailed ground, and a coarser one round it out to the forest's edge
  const groundSize = Math.max(656, R * 10);
  // (two tracks: one bore round both, centred between them)
  const mid = TRACK_SPACING / 2;
  // (the bore as wide as the bed round its curve)
  const tunnelReach = { inner: runOffReach(R)(-Infinity).inner, outer: runOffReach(R + TRACK_SPACING)(-Infinity).outer };
  const reach = Math.max(tunnelReach.inner, tunnelReach.outer);
  // (grass track: the grass drawn as if a little further off, so the road surfaces just above it,
  // millimetres up, still win over it seen from far away)
  Object.assign(groundMat, { polygonOffset: grassTrack(), polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
  const terrain = makeTerrain(-R - mid, slopeStart, groundMat, mid + reach, R + mid, groundSize, groundSize * WORLD_SCALE, mid, tubeBore(reach, TRACKS === 2));
  world.add(terrain.group);
  setTunnelMouthX(terrain.portalX);
  setTunnelOccluder(terrain.group);
  setTunnelCurveX(terrain.curveStartX);
  // Branch landmarks (train midpoint): end of the tunnel bore, tunnel mouth, home station, the points
  setBranchMarks([terrain.curveStartX - TUNNEL_BEND * R, terrain.portalX, homeX, 0]);
  Object.assign(scenery, { groundHeight: terrain.height, focusHeight: terrain.rise });
  const leadStart = terrain.curveStartX; // straight ends behind the portal wall; then the tunnel curve
  const R2 = R + TRACK_SPACING; // a second track's radius, outside the train's
  world.add(track(buildTunnelTrack(R, leadStart, [R - tunnelReach.inner, R2 + tunnelReach.outer])));
  if (TRACKS === 2) world.add(track(buildTunnelTrack(R2, leadStart, null)));
  // The home platform's edge: the bed's reach along its whole length (wider only where the
  // lead-in widens towards a curve)
  const homeEnds = [homeX - STATION_HALF(), homeX + STATION_HALF()];
  setHomePlatformEdge(TRACK_SPACING + platformEdge(Math.max(...homeEnds.map((x) => leadReach(x, leadStart).outer))));
  // (two tracks: a second home platform on the near side of the train's track, where it stops)
  const homeNear = TRACKS === 2 ? platformEdge(Math.max(...homeEnds.map((x) => leadReach(x, leadStart).inner))) : null;

  const ballastMat = addBeds(world, R, leadStart, tunnelReach, slopeStart, homeX, homeEnds, homeNear);
  if (DEBUG.has('reach')) addReachBands(world);

  const two = TRACKS === 2;
  // (the junction built about its corner's centre, its curves there of the corner's radius: see junctionShift)
  const rc = loopShape().corner;
  const { crossover, slip, slip2, scissors, links } = junctionLinks(R, rc, two);
  const sleepers = buildSleepers(rc, leadStart, two ? { R2: rc + TRACK_SPACING, links, scissors } : null);
  sleepers.mesh.visible = !grassTrack();
  world.add(track(sleepers.mesh));
  world.add(track(buildJunction(rc, leadStart, two ? { R2: rc + TRACK_SPACING, crossover, slip, slip2, scissors } : null, sleepers.yawAt)));
  restoreSwitchPicks(picks);
  const net = buildNetwork(R, leadStart, n, two ? { R2, slip, slip2, crossover, scissors } : null);
  layRoute(net);
  // The bed beside the switches, where vehicles running through them stand out beyond the tracks' beds
  // (on a bed: the loop's, the lead-ins', or round the tunnel's curve; within 3 cm, where a
  // body's reach is what set the bed's edge)
  const onBed = (x: number, z: number) => {
    const near = loopNearest(x, z);
    const loop = loopReach(near.d);
    if (near.o >= -loop.inner - 0.03 && near.o <= TRACK_SPACING + loop.outer + 0.03) return true;
    if (x < leadStart) return Math.hypot(x - leadStart, z) >= R - tunnelReach.inner - 0.03 && Math.hypot(x - leadStart, z) <= R2 + tunnelReach.outer + 0.03;
    const lead = leadReach(x, leadStart);
    return x <= 0 && z >= -R2 - lead.outer - 0.03 && z <= -R + lead.inner + 0.03;
  };
  const junctionBed = junctionBedGeometry(junctionPaths(net, Math.max(...footprints().map((f) => f.len)) + 5), onBed, 0.052);
  if (junctionBed) {
    const m = new THREE.Mesh(junctionBed, ballastMat);
    m.receiveShadow = true;
    world.add(m);
  }
  const laid = layAt(state.pos, trainMid);
  if (laid !== null) train.setMid(laid);
  else {
    // (on a piece this layout lacks: back at the home station on the usual path)
    layoutRebuilt();
    state.pos = { on: 'lead', track: runTrack(), b: 0, rev: false };
    train.setMid(posToMid(state.pos));
  }
  alignSwitches();
  if (DEBUG.has('red-rail')) world.add(track(buildRedRails(R, leadStart, two ? { R2, links } : null)));

  placeHomeStation(world, R, homeX, homeNear, leadStart);

  // Stations, inside the ring, platforms facing out towards the track
  setStations(state.names.map((name, i) => placeLoopStation(world!, name, i, layout.stationS[i], R)));

  addPower(world, R, rc, leadStart, links, terrain, homeX, homeNear, sleepers.nearest);

  fitShadowsAndView(R, homeX, terrain);

  // After fitPoints: how far the forest reaches depends on the overview
  if (!DEBUG.has('no-trees')) world.add(makeForest(R, terrain));
  else {
    scenery.treeGrid = new Map();
    setForestLeafTiles([]);
  }
  // After the forest: its snow caps and frosted leaves follow the weather too
  showWeather();

  // The picked station carries over (stations are rebuilt, so find it again by name)
  const winnerName = state.winner?.name;
  state.winner = stations.find((st) => st.name === winnerName) ?? null;
  refreshStations();
  // If the track moved (the loop's shape, the tracks' spacing, the links between them, where the
  // lead-in curves into the tunnel; not the ballast's shape), the camera goes back to its default
  // view: the close-up of the picked station if that's what was showing, otherwise the overview
  const trackNow = JSON.stringify([loopShape(), R, TRACK_SPACING, slip?.from, slip2?.from, crossover?.from, scissors, leadStart]);
  if (trackNow !== builtTrack || !camera.position.lengthSq()) resetCamera();
  builtTrack = trackNow;
}
