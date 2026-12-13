import * as THREE from 'three';
import { t } from './i18n';
import { parseLabel } from './sign';
import './style.css';
import { camera, controls, frameWanted, moduleListeners, renderer, scene, STILL } from './scene';
import { updateRainfall, updateSnowfall } from './weather';
import { skipAnimation, updateCamera, updateFog } from './camera';
import { scenery, view } from './cameraState';
import { driver, driverLook, setDriverLook, setWalkFov } from './firstPerson';
import { animateStations, refreshStations, stations } from './stations';
import { applyPointsParam, restoreSwitchPicks, switchPicks, updatePoints } from './switches';
import { buildWorld } from './world';
import { discardTrain, placeTrain, prepareTrain, setTrainReversed, swapTrain, train, trainReversed } from './trains/train';
import { updatePantographs } from './trains/kit/pantograph';
import { updateTrainLamps } from './trainLamps';
import { consist } from './trains/consist';
import { updateConfetti, updateSteam } from './effects';
import { banner, removeInput, showBanner } from './hud';
import { finishRun, startOpeningRun, updateRun } from './trip';
import { alignSwitches, resumeDriving, updateDriving } from './drive';
import { layAt, posAt, route } from './network';
import { FLEET, fleetUI, startFleet } from './fleet';
import { type Drive, state, type TrainPos } from './state';
import { posToMid, runTrack } from './layout';
import { trainOnLine } from './trains/place';
import './ui';
import { recordFrame } from './recording';
import { deriveStock, loadTrainType } from './trains/registry';
import { stock } from './stock';

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------

state.pos = { on: 'lead', track: 1, b: 0, rev: false }; // at the home station; buildWorld turns this into s

// Dev server hot reload: state carried over in memory from the module being replaced;
// a normal reload always starts fresh from the tunnel
interface HotState {
  pos: TrainPos;
  picked: string[];
  removeAfterPick: boolean;
  camPos: number[];
  camTarget: number[];
  userMovedCamera: boolean;
  winner: string | null;
  /** The switches as set by hand; whether off the usual path, and there s at the train's middle (its route's s carries on from it); driving, the lever and speed; driven from the back. */
  switches: ReturnType<typeof switchPicks>;
  offRoute: boolean;
  mid: number;
  drive: Drive | null;
  reversed: boolean;
  look: ReturnType<typeof driverLook>;
}
if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.dispose((data) => {
    if (state.run) finishRun(state.run);
    data.state = {
      pos: state.pos,
      picked: [...state.picked],
      removeAfterPick: state.removeAfterPick,
      camPos: camera.position.toArray(),
      camTarget: controls.target.toArray(),
      userMovedCamera: view.userMoved,
      winner: state.winner?.name ?? null,
      switches: switchPicks(),
      offRoute: state.offRoute,
      mid: state.s,
      drive: state.drive,
      reversed: trainReversed(),
      look: driverLook(),
    } satisfies HotState;
    // Tear down: stop drawing, drop listeners (cloning the panel removes its element
    // listeners), free the GPU and remove the canvas
    renderer.setAnimationLoop(null);
    moduleListeners.abort();
    controls.dispose();
    const hud = document.querySelector('.hud')!;
    hud.replaceWith(hud.cloneNode(true));
    banner.hidden = true;
    // Fleet page: drop the old panel; the new one reads the choices from the history state
    if (fleetUI) {
      fleetUI.panel.remove();
      fleetUI.labels.remove();
    }
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    renderer.dispose();
    renderer.domElement.remove();
  });
}
const hot = import.meta.hot?.data?.state as HotState | undefined;
// The scene starts once the train type's modules have loaded: the layout is sized to the train
loadTrainType(stock.loco)
  .then(start)
  .catch((err) => {
    // (loading the train type's modules, or building the world for it: shown, not only logged)
    console.error('The scene failed to start', err);
    showBanner(() => t('banner.failed', { message: err instanceof Error ? err.message : String(err) }));
  });

function start(): void {
  if (moduleListeners.signal.aborted) return; // hot-swapped out while loading
  deriveStock();
  buildWorld(consist.needs, trainOnLine);
  // (the world shown first; the train once built, unless another has been asked for meanwhile)
  const forTrain = consist;
  prepareTrain(forTrain)
    .then((p) => {
      if (consist !== forTrain || moduleListeners.signal.aborted) return discardTrain(p);
      swapTrain(p);
      placeTrain(train);
    })
    .catch((err) => console.warn('The train failed to build', err));
  if (hot) {
    // (a position saved by an older version, in another form: back at the home station)
    state.pos = hot.pos && 'rev' in hot.pos ? hot.pos : { on: 'lead', track: runTrack(), b: 0, rev: false };
    state.picked = new Set(hot.picked);
    state.removeAfterPick = hot.removeAfterPick;
    removeInput.checked = hot.removeAfterPick;
    restoreSwitchPicks(hot.switches ?? {});
    // (where it was, as a rebuild puts it back; off the usual path, its route's s carrying on as before)
    state.offRoute = !!hot.offRoute;
    const laid = layAt(state.pos, hot.mid ?? 0);
    if (laid !== null) state.s = laid;
    else {
      state.offRoute = false;
      state.pos = { on: 'lead', track: runTrack(), b: 0, rev: false };
      state.s = posToMid(state.pos);
    }
    alignSwitches();
    if (hot.reversed) setTrainReversed(true, true);
    if (hot.drive) resumeDriving(hot.drive);
    if (hot.look) setDriverLook(hot.look);
    state.winner = stations.find((st) => st.name === hot.winner) ?? null;
    refreshStations();
    if (state.winner) {
      const name = parseLabel(state.winner.name).title;
      showBanner(() => t('banner.nextStop', { name }), false);
    }
    camera.position.fromArray(hot.camPos);
    controls.target.fromArray(hot.camTarget);
    view.userMoved = hot.userMovedCamera;
    controls.update();
    // Driver's view: straight to leaning out if standing at someone's station
    driver.lean = state.winner ? 1 : 0;
  }
  // (dev: the points as the query has them, ?points=010; not on a hot reload, which keeps them as they were)
  const pointsQuery = import.meta.env.DEV && !hot ? new URLSearchParams(location.search).get('points') : null;
  if (pointsQuery) applyPointsParam(pointsQuery);
  // (dev: the train, the station it's stopped at and the camera as the query has them, as the debug
  // panel gives them: see fromQuery; not on a hot reload)
  const q = import.meta.env.DEV && !hot ? fromQuery(new URLSearchParams(location.search)) : null;
  if (q?.pos) {
    state.offRoute = q.pos.off;
    const laid = layAt(q.pos.pos, 0);
    if (laid !== null) {
      state.pos = q.pos.pos;
      state.s = laid;
    }
    if (q.pos.back) setTrainReversed(true, true);
    alignSwitches();
  }
  if (q?.stop !== undefined && stations[q.stop]) {
    state.winner = stations[q.stop];
    refreshStations();
    const name = parseLabel(state.winner.name).title;
    showBanner(() => t('banner.nextStop', { name }), false);
    driver.lean = 1;
  }
  if (q?.camera) {
    const c = q.camera;
    const rad = THREE.MathUtils.degToRad;
    if (view.mode === 'driver' && c.length === 3) setDriverLook({ yaw: rad(c[0]), pitch: rad(c[1]), fov: c[2] });
    else if (view.mode === 'platform' && c.length === 6 && state.winner) {
      // (standing on the platform: where, facing which way, how wide)
      const [x, y, z, yaw, pitch, fov] = c;
      view.inStation = true;
      camera.position.set(x, y, z);
      camera.lookAt(x + Math.cos(rad(pitch)) * Math.cos(rad(yaw)), y + Math.sin(rad(pitch)), z + Math.cos(rad(pitch)) * Math.sin(rad(yaw)));
      setWalkFov(fov);
      view.userMoved = true;
    } else if (c.length === 7) {
      const [x, y, z, dx, dy, dz, fov] = c;
      camera.position.set(x, y, z);
      // (its focus where it looks down to the ground the orbit keeps its focus on, else that would move it)
      let k = 10;
      if (dy < 0) for (let i = 0; i < 30; i++) k = Math.max(0, (scenery.focusHeight(x + k * dx) - y) / dy);
      controls.target.set(x + k * dx, y + k * dy, z + k * dz);
      view.userMoved = true;
      view.fov = fov;
      controls.update();
    }
  }
  if (!hot && !STILL && !q?.pos && !q?.camera) startOpeningRun();
  placeTrain(train);

  // Dev only: lets scripted screenshots aim the camera
  if (import.meta.env.DEV) {
    const cars = () => train.cars.map((c) => ({ x: c.obj.position.x, z: c.obj.position.z, offset: c.offset }));
    Object.assign(window, { __debug: { scene, camera, controls, renderer, state, cars, switchPicks, restoreSwitchPicks } });
  }

  let last = performance.now();
  renderer.setAnimationLoop((now: number) => {
    const step = Math.min((now - last) / 1000, 0.05);
    const dt = STILL ? 0 : step;
    if (STILL) skipAnimation();
    last = now;

    if (state.run) updateRun(state.run, dt);
    else updateDriving(dt);
    if (route) state.pos = posAt(state.s);

    placeTrain(train);
    updatePantographs(train.pantographs, dt);
    updateTrainLamps();
    updateSteam(dt, train);
    updateConfetti(dt);
    updatePoints(dt);
    animateStations(STILL ? 0 : now / 1000);
    updateCamera(dt, step);
    updateSnowfall(dt);
    updateRainfall(dt);
    updateFog();
    if (frameWanted(camera, state.s)) {
      renderer.render(scene, camera);
      recordFrame();
    }
  });
  if (FLEET) startFleet();
}

/**
 * (dev) The debug panel's view as the query gives it (any zero-width spaces dropped):
 * - pos= the train's middle on the track: ring,track,at,n (at, of n + 1 along the ring),
 *   lead,track,b (along the lead-in) or piece,id,u (that far along the piece, 0 to 1); then
 *   rev if facing against the track's way, off if off the usual path, back if driven from the back
 * - stop= the station (its number among them) the train is stopped at, its figure picked
 * - camera= as the view has it: in the aerial view (or the platform view not at a station)
 *   x,y,z,dx,dy,dz,fov: where, the way it looks, its field of view; in the driver's view
 *   yaw,pitch,fov: degrees turned and tilted from straight ahead; standing on the platform
 *   x,y,z,yaw,pitch,fov: where, degrees round from +x towards +z and up
 */
function fromQuery(params: URLSearchParams): { pos?: { pos: TrainPos; off: boolean; back: boolean }; stop?: number; camera?: number[] } {
  const out: ReturnType<typeof fromQuery> = {};
  // (without the zero-width spaces the debug panel puts after its commas)
  const p = { get: (k: string) => params.get(k)?.replaceAll('\u200b', '') ?? null };
  const posQ = p.get('pos')?.split(',');
  if (posQ) {
    const flags = new Set<string>();
    while (['rev', 'off', 'back'].includes(posQ.at(-1) ?? '')) flags.add(posQ.pop()!);
    const [on, a, b, c] = posQ;
    const rev = flags.has('rev');
    const track = +a === 2 ? 2 : 1;
    const pos: TrainPos | null =
      on === 'ring' && Number.isFinite(+b) && Number.isInteger(+c) ? { on, track, at: +b, n: +c, rev }
      : on === 'lead' && Number.isFinite(+b) ? { on, track, b: +b, rev }
      : on === 'piece' && a && Number.isFinite(+b) ? { on, id: a, u: +b, rev }
      : null;
    if (pos) out.pos = { pos, off: flags.has('off') || on === 'piece', back: flags.has('back') };
  }
  const stop = p.get('stop');
  if (stop !== null && Number.isInteger(+stop)) out.stop = +stop;
  const cam = p.get('camera')?.split(',').map(Number);
  if (cam?.every(Number.isFinite)) out.camera = cam;
  return out;
}
