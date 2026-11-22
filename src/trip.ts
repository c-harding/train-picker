import * as THREE from 'three';
import { t } from './i18n';
import { parseLabel } from './sign';
import { mod } from './util';
import { neverPicked, randInt } from './names';
import { consist } from './trains/consist';
import { type Run, state, type Station } from './state';
import { circumference, homeStartS, posToS, ringS, stationDeg, sToPos, tunnelCurveX } from './layout';
import { cameraView, driverLean, flyCamera, frameCamera, inStationView, setInStationView, setLeanBackThen, setUserMovedCamera, stationView } from './camera';
import { refreshStations, stations } from './stations';
import { burstConfetti } from './effects';
import { hideBanner, pickBtn, showBanner } from './hud';

/** Trapezoid speed profile: gentle pull-away, cruise, long suspenseful braking. */
export function travelProfile(u: number): number {
  const a = 0.3;
  const d = 0.5;
  const v = 1 / (1 - a / 2 - d / 2);
  if (u < a) return (v * u * u) / (2 * a);
  if (u < 1 - d) return v * (a / 2 + (u - a));
  const w = 1 - u;
  return 1 - (v * w * w) / (2 * d);
}

/** How fast the next trip runs: 2 twice as fast, 0.5 half as fast. */
let pace = 1;

/** Picks a random person and sends the train there, a couple of laps round first for suspense. */
export function pick(speed = 1): void {
  pace = speed;
  dispatch(() => {
    const candidates = stations.filter((st) => !neverPicked(st.name) && !(state.removeAfterPick && state.picked.has(st.name)));
    if (!candidates.length) return null;
    return { winner: candidates[randInt(candidates.length)], laps: 2 + randInt(2) };
  });
}

/** Track distance from where the train is now to standing at `st`, after `laps` extra laps. */
function tripDistance(st: Station, laps: number): number {
  const C = circumference();
  const onRing = Math.max(state.s, 0);
  const leadIn = onRing - state.s; // distance still to go on the straight, if any
  // Stop with the train's midpoint level with the station, so it fills the platform.
  const target = ringS(st.angle) + consist.leadAhead;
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
let queuedTrip: (() => { winner: Station; laps: number } | null) | null = null;
export function setQueuedTrip(v: typeof queuedTrip): void {
  queuedTrip = v;
}

export function dispatch(choose: () => { winner: Station; laps: number } | null): void {
  if (state.run && !state.run.winner) {
    // Opening run in progress: depart as soon as the train reaches the home station
    queuedTrip = choose;
    pickBtn.disabled = true;
    hideBanner(); // no departing message: the next banner pops up on arrival
    return;
  }
  if (state.run) return;
  if (cameraView === 'driver' && driverLean > 0) {
    // Driver's view, leaning out at a station: lean back in first; driverView departs
    // once facing forward again
    setLeanBackThen(() => dispatch(choose));
    pickBtn.disabled = true;
    hideBanner();
    return;
  }
  const trip = choose();
  if (!trip) {
    showBanner(() => t('banner.everyonePicked', { reset: t('people.reset') }));
    runListener?.nowhereToGo();
    return;
  }
  const { winner, laps } = trip;
  state.winner = null;
  refreshStations();

  const C = circumference();
  const delta = tripDistance(winner, laps);
  const duration = (laps > 0 ? 5 + (delta / C) * 1.4 : 3 + (delta / C) * 5) / pace;
  pace = 1;
  state.run = { from: state.s, delta, duration, t: 0, winner, profile: 'trip' };
  pickBtn.disabled = true;
  if (inStationView) {
    // Back out to the overview to watch the train go round
    setInStationView(false);
    setUserMovedCamera(false);
    if (cameraView !== 'driver') frameCamera(true);
  }
  hideBanner();
}

export function finishRun(run: Run): void {
  if (run.winner) return arrive(run.winner);
  // Opening run: the train has pulled in at the home station
  state.run = null;
  state.pos = { on: 'branch', b: 0 };
  state.s = posToS(state.pos);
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
  state.pos = { on: 'ring', deg: stationDeg(winner) };
  state.s = posToS(state.pos);
  state.winner = winner;
  state.picked.add(winner.name);
  refreshStations();
  burstConfetti(winner.group.position.clone().setY(5.125));
  showBanner(() => t('banner.nextStop', { name: parseLabel(winner.name).title }), true);
  pickBtn.disabled = false;
  // Fly in for a close-up of the train at the station; the platform view stays on the
  // platform and the driver's view rides on
  if (cameraView === 'aerial') {
    const view = stationView(winner);
    flyCamera(view.pos, view.target);
  }
  setInStationView(true);
  runListener?.arrived();
}

/** The train comes out of the tunnel and brakes to a stop at the home station (not after a hot reload). */
export function startOpeningRun(): void {
  // Whole train round the bend inside the tunnel; in the driver's view, far enough (~6·√R)
  // that the mouth is out of sight, though the back of the train stays on the bend
  const R = state.radius;
  const into = cameraView === 'driver' ? THREE.MathUtils.clamp(6 * Math.sqrt(R), 6.15, (Math.PI / 2) * R - consist.length - 2) : 6.15;
  const from = tunnelCurveX - into - consist.front;
  const delta = homeStartS - from;
  state.s = from;
  state.pos = sToPos(from);
  state.run = { from, delta, duration: 1.5 + delta / (8.2 * consist.speedScale), t: 0, winner: null, profile: 'brake' };
  // The pick button stays enabled: pressing it now queues a departure for when the train stops.
}
