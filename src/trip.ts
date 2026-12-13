import { t } from './i18n';
import { parseLabel } from './sign';
import { bisect, mod } from './util';
import { neverPicked, randInt } from './names';
import { consist, driverEyeX } from './trains/consist';

import { type Run, state, type Station, type Trip } from './state';
import * as THREE from 'three';
import { alongRun, circumference, homeMid, midToPos, posToMid, runTrack, stationAt, trackPose, tunnelCurveX, tunnelHiddenAngle, tunnelOccluder } from './layout';
import { camera } from './scene';
import { RAIL_TOP } from './railway';
import { flyCamera, frameCamera } from './camera';
import { view } from './cameraState';
import { PLATFORM_VIEW, platformView, stationView } from './closeUps';
import { driver } from './firstPerson';
import { pantographsSettled } from './trains/kit/pantograph';
import { train } from './trains/train';
import { refreshStations, stations } from './stations';
import { burstConfetti } from './effects';
import { hideBanner, pickBtn, showBanner } from './hud';

/**
 * Trapezoid speed profile: gentle pull-away, cruise, long suspenseful braking. Already moving (at
 * w0, as a fraction of the average speed), it starts at that speed and changes it evenly to the
 * cruise over the same stretch: up to it, or down if it was going faster, never jumping.
 */
function travelProfile(u: number, w0 = 0): number {
  const a = 0.3;
  const d = 0.5;
  const v = (1 - (a * w0) / 2) / (1 - a / 2 - d / 2); // (the cruise, so the whole comes to 1)
  if (u < a) return w0 * u + ((v - w0) * u * u) / (2 * a);
  if (u < 1 - d) return (a * (w0 + v)) / 2 + v * (u - a);
  const w = 1 - u;
  return 1 - (v * w * w) / (2 * d);
}
/** Into the tunnel: from w0 (a fraction of the average speed) evenly to the cruise over the first stretch, then on at it to the end. */
function enterProfile(u: number, w0: number): number {
  const a = 0.3;
  const v = (1 - (a * w0) / 2) / (1 - a / 2);
  return u < a ? w0 * u + ((v - w0) * u * u) / (2 * a) : (a * (w0 + v)) / 2 + v * (u - a);
}
/** A run's progress (0..1) at time fraction u, by its profile. */
function runProfile(run: Run, u: number): number {
  if (run.profile === 'brake') return 1 - (1 - u) * (1 - u);
  const w0 = ((run.v0 ?? 0) * run.duration) / Math.abs(run.delta || 1);
  return run.profile === 'enter' ? enterProfile(u, w0) : travelProfile(u, w0);
}
/** How fast a run is going now (m/s, along the track: negative backwards). */
export function runSpeed(run: Run): number {
  const u = Math.min(run.t / run.duration, 1);
  const e = 1e-3;
  const [u0, u1] = u + e > 1 ? [u - e, u] : [u, u + e];
  return (run.delta * (runProfile(run, u1) - runProfile(run, u0))) / e / run.duration;
}

/** Where a pick goes while driving by hand, or off the usual path (drive.ts): it plans the trip from there. */
let drivePick: ((choose: () => Trip | null) => void) | null = null;
export function setDrivePick(v: typeof drivePick): void {
  drivePick = v;
}

/** Picks a random person and sends the train there, a couple of laps round first for suspense. */
export function pick(pace = 1): void {
  dispatch(() => {
    const candidates = stations.filter((st) => !neverPicked(st.name) && !(state.removeAfterPick && state.picked.has(st.name)));
    if (!candidates.length) return null;
    return { winner: candidates[randInt(candidates.length)], laps: 2 + randInt(2), pace };
  });
}

/** Track distance from where the train is now to standing at `st`, after `laps` extra laps. */
function tripDistance(st: Station, laps: number): number {
  const C = circumference();
  const onRing = Math.max(state.s, 0);
  const leadIn = onRing - state.s; // distance still to go on the straight, if any
  // Stop with the train's midpoint level with the station, so it fills the platform.
  const target = alongRun(st.d);
  return leadIn + mod(target - onRing, C) + laps * C;
}

/**
 * Who hears of the runs' events (the recorder): the opening run has stopped at the home
 * station (true: the listener takes it from there), the train has arrived at a picked
 * station, or no one is left to go to.
 */
interface RunListener { home: () => boolean; arrived: () => void; nowhereToGo: () => void }
let runListener: RunListener | null = null;
export function setRunListener(v: RunListener | null): void {
  runListener = v;
}

/** A trip requested while the train is still coming out of the tunnel; runs once it stops. */
let queuedTrip: (() => Trip | null) | null = null;
export function setQueuedTrip(v: typeof queuedTrip): void {
  queuedTrip = v;
}

function dispatch(choose: () => Trip | null): void {
  if (state.drive && drivePick) return drivePick(choose);
  if (state.run && !state.run.winner && !state.run.thenTo) {
    // Opening run in progress: depart as soon as the train reaches the home station
    queuedTrip = choose;
    pickBtn.disabled = true;
    hideBanner(); // no departing message: the next banner pops up on arrival
    return;
  }
  if (state.run) return;
  if (view.mode === 'driver' && driver.lean > 0) {
    // Driver's view, leaning out at a station: lean back in first; driverView departs
    // once facing forward again
    driver.leanBackThen = () => dispatch(choose);
    pickBtn.disabled = true;
    hideBanner();
    return;
  }
  // (off the usual path, its distances don't apply: planned along the route, as when driving)
  if (state.offRoute && drivePick) return drivePick(choose);
  const trip = choose();
  if (!trip) {
    showBanner(() => t('banner.everyonePicked', { reset: t('people.reset') }));
    runListener?.nowhereToGo();
    return;
  }
  const { winner, laps, pace } = trip;
  state.winner = null;
  refreshStations();

  const delta = tripDistance(winner, laps);
  state.run = { from: state.s, delta, duration: tripDuration(delta, circumference(), laps, pace), t: 0, winner, profile: 'trip' };
  setOff();
}

/** How long a trip of `delta` takes round a ring of circumference C (laps first for suspense), at the given pace. */
export function tripDuration(delta: number, C: number, laps: number, pace: number): number {
  const d = Math.abs(delta);
  return (laps > 0 ? 5 + (d / C) * 1.4 : 3 + (d / C) * 5) / pace;
}

/** A trip has set off: the pick button waits, the banner goes, the camera backs out to the overview. */
export function setOff(): void {
  pickBtn.disabled = true;
  if (view.inStation) {
    // Back out to the overview to watch the train go round
    view.inStation = false;
    view.userMoved = false;
    if (view.mode !== 'driver') frameCamera(true);
  }
  hideBanner();
}

/** (drive.ts) Out of the tunnel again: back on the usual path, where a trip into the tunnel then carries on. */
let respawn: ((then: () => void) => void) | null = null;
export function setRespawn(v: typeof respawn): void {
  respawn = v;
}

/**
 * Moves the train on along its trip by dt, once the pantographs are up; with the platform view the
 * camera flies down to the picked station's platform PLATFORM_VIEW.lead seconds before it stops.
 * It finishes on arriving, or, into the tunnel, where it's due to go back to the start, still moving.
 */
export function updateRun(run: Run, dt: number): void {
  if (pantographsSettled(train.pantographs)) run.t += dt;
  const u = Math.min(run.t / run.duration, 1);
  state.s = run.from + run.delta * runProfile(run, u);
  if (run.winner && !run.platformShown && view.mode === 'platform' && run.duration - run.t < PLATFORM_VIEW.lead) {
    run.platformShown = true;
    const v = platformView(run.winner);
    flyCamera(v.pos, v.target, PLATFORM_VIEW.flight);
  }
  if (run.thenTo && run.backAt !== undefined && Math.sign(run.delta) * (state.s - run.backAt) >= 0) finishRun(run);
  else if (u >= 1 && !run.backAt) finishRun(run);
}

export function finishRun(run: Run): void {
  if (run.winner) return arrive(run.winner);
  if (run.thenTo) {
    // Into the tunnel: out again on the usual path (the run carrying on into the dark meanwhile,
    // till the start takes over), then off to whoever was picked
    const trip = run.thenTo;
    run.thenTo = undefined;
    respawn?.(() => dispatch(() => trip));
    return;
  }
  // Opening run: the train has pulled in at the home station
  state.run = null;
  state.pos = { on: 'lead', track: runTrack(), b: 0, rev: false };
  state.s = posToMid(state.pos);
  pickBtn.disabled = false;
  if (runListener?.home()) return;
  if (queuedTrip) {
    const choose = queuedTrip;
    queuedTrip = null;
    dispatch(choose);
  }
}

function arrive(winner: Station): void {
  state.run = null;
  // (off the usual path, the train stays where the trip brought it: s means nothing as a position)
  if (!state.offRoute) {
    state.pos = { on: 'ring', track: runTrack(), at: stationAt(winner), n: state.names.length, rev: false };
    state.s = posToMid(state.pos);
  }
  state.winner = winner;
  state.picked.add(winner.name);
  refreshStations();
  burstConfetti(winner.group.position.clone().setY(5.125));
  showBanner(() => t('banner.nextStop', { name: parseLabel(winner.name).title }), true);
  pickBtn.disabled = false;
  // Fly in for a close-up of the train at the station; the platform view stays on the
  // platform and the driver's view rides on
  if (view.mode === 'aerial') {
    const view = stationView(winner);
    flyCamera(view.pos, view.target);
  }
  view.inStation = true;
  runListener?.arrived();
}

/**
 * Where the train starts inside the tunnel: its front just out of sight from outside (see
 * tunnelHiddenAngle), the rest further round; in the driver's view the cab's eye just out of sight
 * too, so it can't see out (sight lines go both ways), a metre to spare.
 */
export function tunnelStartS(): number {
  // (s grows out of the tunnel: the eye, at most driverEyeX() ahead of the front vehicle's centre, a metre
  // deeper than the angle; the front vehicle's centre leadAhead ahead of the middle)
  const lead = view.mode === 'driver' ? driverEyeX() + 1 : consist.front;
  return tunnelCurveX - tunnelHiddenAngle() * state.radius - lead - consist.leadAhead;
}

/**
 * Where the train starts its opening run: in the driver's view as tunnelStartS; else just far enough
 * into the tunnel that none of it shows from where the camera is: its front's corners, top to
 * bottom, hidden behind the hill, the portal or the bore's bend, searched between tunnelStartS (out
 * of sight from anywhere) and the home station.
 */
function spawnS(): number {
  const deepest = tunnelStartS();
  if (view.mode === 'driver' || !tunnelOccluder) return deepest;
  const occluder = tunnelOccluder;
  occluder.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const eye = camera.position.clone();
  const hw = consist.dim.width / 2 + 0.1;
  const tops = [RAIL_TOP + 0.4, consist.dim.eaves, consist.dim.eaves + consist.dim.roofRise];
  const hidden = (s: number) => {
    for (const back of [0, 3]) {
      const { x, z, yaw } = trackPose(s + consist.length / 2 - back);
      // (across the track: square to its heading)
      const [ax, az] = [Math.sin(yaw), Math.cos(yaw)];
      for (const side of [-1, 1])
        for (const h of tops) {
          const p = new THREE.Vector3(x + side * hw * ax, h, z + side * hw * az);
          const dist = eye.distanceTo(p);
          ray.set(eye, p.clone().sub(eye).normalize());
          ray.far = dist - 0.05;
          if (!ray.intersectObject(occluder, true).length) return false;
        }
    }
    return true;
  };
  if (hidden(homeMid)) return homeMid;
  // (to a few centimetres: each step's rays cross the whole terrain)
  return bisect(deepest, homeMid, hidden, 12)[0];
}

/** How long the opening run takes, whatever the train and however far it comes. */
const OPENING_RUN = 8;
/** The train comes out of the tunnel and brakes to a stop at the home station (not after a hot reload). */
export function startOpeningRun(): void {
  const from = spawnS();
  const delta = homeMid - from;
  state.s = from;
  state.pos = midToPos(from);
  state.run = { from, delta, duration: OPENING_RUN, t: 0, winner: null, profile: 'brake' };
  // The pick button stays enabled: pressing it now queues a departure for when the train stops.
}
