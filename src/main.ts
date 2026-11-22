import * as THREE from 'three';
import { t } from './i18n';
import { parseLabel } from './sign';
import './style.css';
import { camera, controls, frameWanted, groundMat, moduleListeners, renderer, scene, STILL } from './scene';
import { updateRainfall, updateSnowfall } from './weather';
import { cameraView, driverView, flight, flyCamera, insideSolid, moveByKeys, PLATFORM_VIEW, platformView, setDriverLean, setFlight, setSkipRequested, setUserMovedCamera, skipAnimation, treeGrid, updateFlight, updateFog, userMovedCamera } from './camera';
import { animateStations, refreshStations, stations } from './stations';
import { updatePoints } from './track';
import { buildWorld } from './world';
import { placeTrain, showTrain, train } from './trains/train';
import { updateConfetti, updateSteam } from './effects';
import { banner, removeInput, showBanner } from './hud';
import { finishRun, startOpeningRun, travelProfile } from './trip';
import { FLEET, fleetUI, startFleet } from './fleet';
import { consist } from './trains/consist';
import { bogieInset, unitDoors } from './trains/kit/units';
import { state, type TrainPos } from './state';
import { posToS, sToPos, tunnelMouthX } from './layout';
import './ui';
import { deriveStock, loadTrainType } from './trains/registry';
import { stock } from './stock';

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------

state.pos = { on: 'branch', b: 0 }; // at the home station; buildWorld turns this into s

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
      userMovedCamera,
      winner: state.winner?.name ?? null,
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
  .catch((err) => console.error('Train type failed to load', err));

function start(): void {
  if (moduleListeners.signal.aborted) return; // hot-swapped out while loading
  deriveStock();
  buildWorld();
  showTrain();
  if (hot) {
    state.pos = hot.pos;
    state.picked = new Set(hot.picked);
    state.removeAfterPick = hot.removeAfterPick;
    removeInput.checked = hot.removeAfterPick;
    state.s = posToS(state.pos);
    state.winner = stations.find((st) => st.name === hot.winner) ?? null;
    refreshStations();
    if (state.winner) {
      const name = parseLabel(state.winner.name).title;
      showBanner(() => t('banner.nextStop', { name }), false);
    }
    camera.position.fromArray(hot.camPos);
    controls.target.fromArray(hot.camTarget);
    setUserMovedCamera(hot.userMovedCamera);
    controls.update();
    // Driver's view: straight to leaning out if standing at someone's station
    setDriverLean(state.winner ? 1 : 0);
  }
  if (!hot && !STILL) startOpeningRun();
  placeTrain(train);

  // Dev only: lets scripted screenshots aim the camera
  if (import.meta.env.DEV) Object.assign(window, { __debug: { scene, camera, controls, renderer, state, joints: () => train.joints, cars: () => train.cars.map((c) => ({ x: c.obj.position.x, z: c.obj.position.z, offset: c.offset })), stockCars: () => (consist.unit ? [...consist.unitCars, ...consist.coaches] : []), desiroDoors: () => consist.unitCars.map((c) => unitDoors(c).length).join(","), lintInfo: () => consist.unitCars.map((c) => unitDoors(c).map((d) => d.toFixed(1)).join("/") + "@" + (c.cabFront ? bogieInset(c, true).toFixed(2) : "-")).join(" "), trainLength: () => consist.length, insideSolid: (p: THREE.Vector3) => insideSolid(p), aTree: () => [...treeGrid.values()][5][0], groundHoles: () => { const ray = new THREE.Raycaster(); const meshes: THREE.Object3D[] = []; scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).material === groundMat) meshes.push(o); }); const R = state.radius; const out: string[] = []; const span = Math.max(656, R * 10) * 1.6; for (let i = 0; i < 200; i++) for (let j = 0; j < 200; j++) { const x = -span / 2 + (span * i) / 200 + 0.37; const z = -span / 2 + (span * j) / 200 + 0.21; ray.set(new THREE.Vector3(x, 500, z), new THREE.Vector3(0, -1, 0)); if (!ray.intersectObjects(meshes, false).length) out.push(`${x.toFixed(0)},${z.toFixed(0)}`); } return out.length + " " + out.slice(0, 12).join(" "); }, flying: () => !!flight, terrainX: () => tunnelMouthX, platformView: (i: number) => platformView(stations[i]) } });

  let last = performance.now();
  renderer.setAnimationLoop((now: number) => {
    const step = Math.min((now - last) / 1000, 0.05);
    const dt = STILL ? 0 : step;
    if (STILL) skipAnimation();
    last = now;

    const run = state.run;
    if (run) {
      run.t += dt;
      const u = Math.min(run.t / run.duration, 1);
      const p = run.profile === 'brake' ? 1 - (1 - u) * (1 - u) : travelProfile(u);
      state.s = run.from + run.delta * p;
      state.pos = sToPos(state.s);
      // Platform view: PLATFORM_VIEW.lead seconds before the train stops, the camera flies
      // down to the picked station's platform to watch it pull in
      if (run.winner && !run.platformShown && cameraView === 'platform' && run.duration - run.t < PLATFORM_VIEW.lead) {
        run.platformShown = true;
        const view = platformView(run.winner);
        flyCamera(view.pos, view.target, PLATFORM_VIEW.flight);
      }
      if (u >= 1) finishRun(run);
    }

    placeTrain(train);
    updateSteam(dt, train);
    updateConfetti(dt);
    updatePoints(dt);
    animateStations(STILL ? 0 : now / 1000);
    if (cameraView === 'driver') {
      setFlight(null);
      driverView(dt);
    } else {
      updateFlight(dt);
      moveByKeys(step);
      controls.update();
    }
    setSkipRequested(false);
    updateSnowfall(dt);
    updateRainfall(dt);
    updateFog();
    if (frameWanted(camera, state.s)) renderer.render(scene, camera);
  });
  if (FLEET) startFleet();
}
