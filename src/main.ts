import * as THREE from 'three';
import { t } from './i18n';
import { parseLabel } from './sign';
import './style.css';
import { camera, controls, frameWanted, moduleListeners, renderer, scene, STILL } from './scene';
import { updateRainfall, updateSnowfall } from './weather';
import { skipAnimation, updateCamera, updateFog } from './camera';
import { view } from './cameraState';
import { driver, driverLook, setDriverLook } from './firstPerson';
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
  if (!hot && !STILL) startOpeningRun();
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
