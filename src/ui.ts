import { DEBUG, DEBUG_FLAGS, DEBUG_PANEL } from './debug';
import { getLang, langPicker, t, translatePage } from './i18n';
import { assignPillColors, loadSignFonts } from './sign';
import { DEFAULT_NAMES, homeName, ME_KEY, myName, parseNames, randInt, saveNames, setMyName } from './names';
import { DEFAULT_EMBLEM, DEFAULT_LETTERING, type LocoKind, parseStock, type RollingStock, setStock, stock, stockOptgroups } from './stock';
import { installConsist, loadTrainType, stockConsist, TRAINS } from './trains/registry';
import { consist } from './trains/consist';
import { trainOnLine } from './trains/place';
import { state, type TrainPos } from './state';
import { CROSSOVER_RADIUS, crossoverAt, scissors, slip2At, slipAt, TRACK_SPACING, TRACKS } from './layout';
import { loopShape, STRAIGHT_STATIONS } from './loop';
import * as THREE from 'three';
import { camera, controls, moduleListeners, pointerNdc, renderer, REVERSED } from './scene';
import { setCameraView, skipAnimation } from './camera';
import { parseCameraView, safeInsets, view, walking } from './cameraState';
import { driverLook } from './firstPerson';
import { parseWeather, setWeather, showWeather, weather } from './weather';
import { drawSign, homeStation, refreshStations, showHomeStation, stations } from './stations';
import { buildWorld } from './world';
import { pointsParam, pointsSummary, pointsUnder } from './switches';
import { canReverse, placeTrain, rebrandTrain, discardTrain, prepareTrain, setTrainReversed, swapTrain, train, trainReversed } from './trains/train';
import { route } from './network';
import { banner, bannerText, fitHudUnderBanner, hideBanner, namesInput, pickBtn, removeInput, showBanner } from './hud';
import { finishRun, pick } from './trip';
import './recording';

/** (debug) A position (see TrainPos) in brief. */
function posText(p: TrainPos): string {
  const where = p.on === 'ring' ? `ring ${p.track} at ${p.at.toFixed(2)} of ${p.n + 1}` : p.on === 'lead' ? `lead-in ${p.track} at ${p.b.toFixed(2)}` : `${p.id} ${(p.u * 100).toFixed(0)}% along`;
  return where + (p.rev ? ', against its way' : '');
}

/** Updates the page's URL parameters in place, without reloading; flags without a value (?still) stay bare. */
function updateUrl(change: (q: URLSearchParams) => void): void {
  const q = new URLSearchParams(location.search);
  change(q);
  const search = q.toString().replace(/=(?=&|$)/g, '');
  history.replaceState(null, '', location.pathname + (search ? `?${search}` : ''));
}

{
  const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="weather"]')];
  for (const radio of radios) {
    radio.checked = radio.value === weather;
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      setWeather(parseWeather(radio.value));
      showWeather();
      updateUrl((q) => (weather !== 'clear' ? q.set('weather', weather) : q.delete('weather')));
    });
  }
}
{
  const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="camera-view"]')];
  for (const radio of radios) {
    radio.checked = radio.value === view.mode;
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      setCameraView(parseCameraView(radio.value));
      updateUrl((q) => (view.mode !== 'aerial' ? q.set('view', view.mode) : q.delete('view')));
    });
  }
  controls.enabled = view.mode !== 'driver';
}

namesInput.value = state.names.join('\n');

/** Shift: a fast trip, Alt: a slow one. */
const paceOf = (e: KeyboardEvent | MouseEvent) => (e.shiftKey ? 2 : e.altKey ? 0.5 : 1);
pickBtn.addEventListener('click', (e) => {
  pickBtn.blur(); // (out of the sidebar, so Space and Escape work straight away)
  pick(paceOf(e));
});

// Clicking the top of a point motor while the train stands throws its points (a click, not the
// end of a drag round the view); the cursor shows where that works
{
  const el = renderer.domElement;
  const ray = new THREE.Raycaster();
  const aim = (e: PointerEvent) => {
    ray.setFromCamera(pointerNdc(e), camera);
    return ray;
  };
  let down: { x: number; y: number } | null = null;
  const opts = { signal: moduleListeners.signal };
  el.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }), opts);
  el.addEventListener('pointerup', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) pointsUnder(aim(e), true);
    down = null;
  }, opts);
  el.addEventListener('pointermove', (e) => {
    if (!down) el.style.cursor = { free: 'pointer', locked: 'not-allowed', none: '' }[pointsUnder(aim(e), false) ?? 'none'];
  }, opts);
}

// The keyboard shortcuts list: ? shows or hides it, Escape or a click outside it hides it. Escape otherwise
// skips one step of the animation (see skipAnimation)
const shortcuts = document.getElementById('shortcuts')!;
addEventListener('keydown', (e) => {
  const el = document.activeElement;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return;
  if (e.key === '?') shortcuts.hidden = !shortcuts.hidden;
  else if (e.key === 'Escape') {
    if (shortcuts.hidden && !e.repeat) skipAnimation();
    shortcuts.hidden = true;
  }
}, { signal: moduleListeners.signal });
// (a click on the list itself leaves it open: only one outside it closes it)
shortcuts.addEventListener('click', (e) => e.target === shortcuts && (shortcuts.hidden = true), { signal: moduleListeners.signal });

addEventListener('keydown', (e) => {
  if (e.repeat) return; // holding a key mustn't fire again the moment the train stops
  const el = document.activeElement;
  const typing = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement;
  if (e.code === 'Space') {
    if (typing || el instanceof HTMLButtonElement) return;
    e.preventDefault();
    pick(paceOf(e));
  }
}, { signal: moduleListeners.signal });

// (dev) Debug flags as checkboxes; each change rebuilds the scene and updates the URL
if (DEBUG_PANEL) {
  // (a hot reload's new section takes the old one's place, open or shut as it was: the old one
  // stays meanwhile, so the heading doesn't vanish while the new modules load)
  const old = document.getElementById('debug-panel') as HTMLDetailsElement | null;
  const section = Object.assign(document.createElement('details'), { id: 'debug-panel', open: old?.open ?? false });
  section.innerHTML = '<summary>Debug</summary>';
  for (const [flag, title] of Object.entries(DEBUG_FLAGS)) {
    const label = document.createElement('label');
    label.className = 'check';
    label.title = title;
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: DEBUG.has(flag) });
    box.addEventListener('change', () => {
      if (box.checked) DEBUG.add(flag);
      else DEBUG.delete(flag);
      const url = new URL(location.href);
      url.searchParams.set('debug', [...DEBUG].join(' '));
      history.replaceState(null, '', url);
      buildWorld(consist.needs, trainOnLine);
    });
    label.append(box, flag);
    section.append(label);
  }
  // The layout's radii and the train's speed, kept up to date
  const readout = Object.assign(document.createElement('p'), { className: 'debug-readout' });
  // The settings in force, in small print (for reports: what was being looked at)
  const settings = Object.assign(document.createElement('p'), { className: 'debug-settings' });
  section.append(readout, settings);
  /** The radii (worked out again only when the layout changes). */
  let radii = { key: '', text: '' };
  const radiiText = () => {
    const key = `${state.radius}/${TRACK_SPACING}`;
    if (key === radii.key) return radii.text;
    const R = state.radius;
    const [slip, slip2] = [slipAt(R), slip2At(R)];
    const sc = scissors();
    const link = slip ? `slips ${slip.radius.toFixed(1)} m (outer)${slip2 ? `, ${slip2.radius.toFixed(1)} m (inner)` : ''}` : crossoverAt(R) ? `crossover ${CROSSOVER_RADIUS} m` : sc && !STRAIGHT_STATIONS ? `scissors ${sc.length.toFixed(1)} m (radius ${sc.radius.toFixed(0)} m)` : null;
    const shape = loopShape();
    const ring = STRAIGHT_STATIONS
      ? `loop: ${shape.sides} straights ${shape.straight.toFixed(1)} m, corners ${shape.corner.toFixed(1)} m${TRACKS === 2 ? ` (tracks ${TRACK_SPACING.toFixed(2)} m apart), scissors ${scissors()?.length.toFixed(1)} m (radius ${scissors()?.radius.toFixed(0)} m)` : ''}`
      : `ring ${R.toFixed(1)} m${TRACKS === 2 ? `, outer ${(R + TRACK_SPACING).toFixed(1)} m (tracks ${TRACK_SPACING.toFixed(2)} m apart)` : ''}`;
    const text = [ring, ...(link ? [link] : [])].join('\n');
    radii = { key, text };
    return text;
  };
  // Ten times a second: the speed from how far along the track the train has moved for the time
  // its run has gone on (its own clock: a slow frame moves it less than the time that passed);
  // none between runs (and no new reading if no frame has moved it on meanwhile)
  let last: { s: number; run: typeof state.run; t: number } | null = null;
  const tick = setInterval(() => {
    // (the layout needs the train; in a span as the lines that follow it are, so the first replaces it)
    if (!train.cars.length) return readout.replaceChildren(Object.assign(document.createElement('span'), { textContent: 'loading…' }));
    const run = state.run;
    if (!state.drive && run && last?.run === run && run.t === last.t) return;
    const v = state.drive ? state.drive.v : run && last?.run === run && run.t > last.t ? Math.abs(state.s - last.s) / (run.t - last.t) : 0;
    last = { s: state.s, run, t: run?.t ?? 0 };
    // Each line its own span, rewritten only when it changes: rewriting loses a selection's ends
    // inside it, so those move to its edges (the start to its beginning, the end to its end); ends
    // elsewhere stay put. A line given in parts (the settings' query string) has each in a span
    // of its own, kept whole when the line wraps.
    const show = (el: HTMLElement, line: string | string[]) => {
      const text = typeof line === 'string' ? line : line.join('');
      if (el.textContent === text) return;
      const sel = getSelection();
      const r = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      const [startIn, endIn] = [r && el.contains(r.startContainer), r && el.contains(r.endContainer)];
      const [start, end] = r ? [[r.startContainer, r.startOffset] as const, [r.endContainer, r.endOffset] as const] : [null, null];
      if (typeof line === 'string') el.textContent = line;
      else el.replaceChildren(...line.map((part) => Object.assign(document.createElement('span'), { textContent: part })));
      if (!r || !(startIn || endIn)) return;
      const kept = document.createRange();
      if (startIn) kept.setStart(el, 0);
      else kept.setStart(...start!);
      if (endIn) kept.setEnd(el, el.childNodes.length);
      else kept.setEnd(...end!);
      sel!.removeAllRanges();
      sel!.addRange(kept);
    };
    const xz = (p?: THREE.Vector3) => (p ? `${p.x.toFixed(1)}, ${p.z.toFixed(1)}` : '?');
    const showLines = (block: HTMLElement, lines: (string | string[])[]) => {
      while (block.children.length > lines.length) block.lastElementChild!.remove();
      while (block.children.length < lines.length) block.append(document.createElement('span'));
      lines.forEach((line, i) => show(block.children[i] as HTMLElement, line));
    };
    showLines(readout, [...radiiText().split('\n'), `speed ${v.toFixed(1)} m/s (${(v * 3.6).toFixed(0)} km/h)`]);
    showLines(settings, [
      settingsQuery(),
      // (the safe area's size in CSS pixels, clear of notches and rounded corners, and the pixel ratio:
      // to frame the view the same way again)
      ((s) => `screen ${innerWidth - s.l - s.r} × ${innerHeight - s.t - s.b} at ${devicePixelRatio}× (safe area)`)(safeInsets()),
      // Where the train is (along its route, on which piece of track; its front car's middle) and the camera
      `at s ${state.s.toFixed(1)} on ${route?.span(state.s, state.s)[0]?.id ?? '?'}${state.offRoute ? ' (off the usual path)' : ''}${trainReversed() ? ', reversed' : ''}${state.drive ? ', driving' : ''}`,
      `middle ${posText(state.pos)}`,
      `front car (${xz(train.cars[0]?.obj.position)})`,
      `points: ${pointsSummary() || 'none'}`,
    ]);
  }, 100);
  if (old) old.replaceWith(section);
  else document.querySelector('.hud')!.append(section);
  moduleListeners.signal.addEventListener('abort', () => clearInterval(tick));
}

/**
 * (debug panel) The settings as a query string, to open the same layout again, in its parameters
 * (each with the ? or & before it): the people only as a count (names=5: the first five of the
 * list there, made up with name4, name5, …), and me= a placeholder.
 */
function settingsQuery(): string[] {
  const q = [`train=${stock.loco}`];
  if (stock.carriages !== null) q.push(`carriages=${stock.carriages}`);
  if (stock.length !== null) q.push(`length=${stock.length}`);
  if (stock.emblem !== DEFAULT_EMBLEM) q.push(`logo=${encodeURIComponent(stock.emblem)}`);
  if (stock.lettering !== DEFAULT_LETTERING) q.push(`lettering=${encodeURIComponent(stock.lettering)}`);
  if (TRACKS === 2) q.push('tracks=2');
  if (STRAIGHT_STATIONS) q.push('stations=straight');
  if (REVERSED) q.push('reverse');
  q.push(`names=${state.names.length}`);
  if (myName) q.push('me=me');
  if (view.mode !== parseCameraView(null)) q.push(`view=${view.mode}`);
  if (weather !== parseWeather(null)) q.push(`weather=${weather}`);
  if (import.meta.env.DEV) q.push(`points=${pointsParam()}`);
  q.push(`lang=${getLang()}`, DEBUG.size ? `debug=${[...DEBUG].join('+')}` : 'debug');
  // (dev: the train's place on the track, the station it's stopped at, the camera: see main's fromQuery;
  // last, as they change the most)
  if (import.meta.env.DEV) {
    const r = (n: number, d: number) => +n.toFixed(d);
    const deg = (a: number) => r(THREE.MathUtils.radToDeg(a), 2);
    const p = state.pos;
    const flags = [p.rev && 'rev', state.offRoute && p.on !== 'piece' && 'off', trainReversed() && 'back'].filter(Boolean);
    const where = p.on === 'ring' ? ['ring', p.track, r(p.at, 3), p.n] : p.on === 'lead' ? ['lead', p.track, r(p.b, 3)] : ['piece', p.id, r(p.u, 4)];
    q.push(`pos=${[...where, ...flags].join(',')}`);
    if (state.winner) q.push(`stop=${stations.indexOf(state.winner)}`);
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const at = camera.position.toArray().map((n) => r(n, 3));
    let cam: number[];
    if (view.mode === 'driver') {
      const l = driverLook();
      cam = [deg(l.yaw), deg(l.pitch), r(l.fov, 2)];
    } else if (walking()) cam = [...at, deg(Math.atan2(dir.z, dir.x)), deg(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1))), r(camera.fov, 2)];
    else cam = [...at, ...dir.toArray().map((n) => r(n, 4)), r(camera.fov, 2)];
    q.push(`camera=${cam.join(',')}`);
  }
  // (a zero-width space after each comma, so a long list breaks there; the query's reader strips them)
  return q.map((p, i) => `${i ? '&' : '?'}${p.replaceAll(',', ',\u200b')}`);
}

document.getElementById('apply')!.addEventListener('click', () => {
  if (state.run) return;
  const names = parseNames(namesInput.value);
  if (!names.length) {
    showBanner(() => t('banner.needName'));
    return;
  }
  state.names = names;
  state.picked = new Set([...state.picked].filter((n) => names.includes(n)));
  namesInput.value = names.join('\n');
  saveNames(names);
  buildWorld(consist.needs, trainOnLine);
  hideBanner();
});

// Shuffles the list in the text box only; "Update stations" then applies it.
document.getElementById('shuffle')!.addEventListener('click', () => {
  const names = parseNames(namesInput.value);
  for (let i = names.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [names[i], names[j]] = [names[j], names[i]];
  }
  namesInput.value = names.join('\n');
});

document.getElementById('reset')!.addEventListener('click', () => {
  state.picked.clear();
  refreshStations();
  hideBanner();
});

removeInput.addEventListener('change', () => {
  state.removeAfterPick = removeInput.checked;
  refreshStations();
});

// Rolling stock: train type, number and length of carriages. Applying rebuilds the train
// and the layout in place, keeping the train's position, and updates the URL so a reload or
// a shared link shows the same train.
let stockRequest = 0;
/** Switch to new rolling stock without reloading, once its train type has loaded; false if another was asked for meanwhile. */
async function applyStock(next: RollingStock): Promise<boolean> {
  const request = ++stockRequest;
  await loadTrainType(next.loco);
  const stale = () => request !== stockRequest || moduleListeners.signal.aborted; // another asked for meanwhile, or hot-swapped out
  if (stale()) return false;
  // (the new train built while the old one runs on; then both it and the world for it swapped in at once)
  setStock(next);
  const c = stockConsist();
  const parts = await prepareTrain(c);
  if (stale()) {
    discardTrain(parts);
    return false;
  }
  if (state.run) finishRun(state.run); // it was planned in the old train's metres
  // (driven from the back, the new train is too if it has a cab there; else from the front)
  const reversed = trainReversed();
  installConsist(c);
  swapTrain(parts);
  if (reversed && canReverse()) setTrainReversed(true, true);
  if (state.drive) state.drive.dir = trainReversed() ? -1 : 1;
  buildWorld(consist.needs, trainOnLine); // places the train from state.pos; the camera back to its default view if the track moved
  placeTrain(train);
  syncStockUrl();
  return true;
}

/** Branding (logo, lettering) only changes the train's paintwork: rebuild just that, in place. */
function applyBranding(emblem: string, lettering: string): void {
  setStock({ ...stock, emblem, lettering });
  rebrandTrain();
  syncStockUrl();
}

/** Keeps the URL in step with the rolling stock (defaults left out to keep it short), without reloading. */
function syncStockUrl(): void {
  updateUrl((q) => {
    if (stock.loco !== 'compact') q.set('train', stock.loco);
    else q.delete('train');
    if (stock.carriages !== null) q.set('carriages', String(stock.carriages));
    else q.delete('carriages');
    if (stock.length !== null) q.set('length', String(stock.length));
    else q.delete('length');
    if (stock.emblem !== DEFAULT_EMBLEM) q.set('logo', stock.emblem);
    else q.delete('logo');
    if (stock.lettering !== DEFAULT_LETTERING) q.set('lettering', stock.lettering);
    else q.delete('lettering');
  });
}
{
  const locoSelect = document.getElementById('loco') as HTMLSelectElement;
  locoSelect.replaceChildren(...stockOptgroups());
  const carriagesInput = document.getElementById('carriages') as HTMLInputElement;
  const lengthInput = document.getElementById('carriage-length') as HTMLInputElement;
  const emblemInput = document.getElementById('emblem') as HTMLInputElement;
  const letteringInput = document.getElementById('lettering') as HTMLInputElement;
  // (left empty, each field takes the train type's default, shown greyed)
  const showLengthDefault = () => {
    const entry = TRAINS[locoSelect.value as LocoKind];
    lengthInput.placeholder = String(+(entry?.length ?? 9).toFixed(2)); // (to the centimetre)
    carriagesInput.placeholder = String(entry?.carriages ?? 1);
  };
  locoSelect.addEventListener('change', showLengthDefault);
  const showStock = () => {
    locoSelect.value = stock.loco;
    carriagesInput.value = stock.carriages === null ? '' : String(stock.carriages);
    lengthInput.value = stock.length === null ? '' : String(stock.length);
    showLengthDefault();
  };
  showStock();
  document.getElementById('rolling-apply')!.addEventListener('click', () => {
    const q = new URLSearchParams();
    q.set('train', locoSelect.value);
    q.set('carriages', carriagesInput.value);
    q.set('length', lengthInput.value);
    q.set('logo', stock.emblem); // branding has its own section
    q.set('lettering', stock.lettering);
    applyStock(parseStock(q.toString())).then((applied) => applied && showStock()); // parseStock clamps to the allowed ranges
  });
  // Enter in any of the fields applies, like submitting a form
  for (const el of [locoSelect, carriagesInput, lengthInput]) {
    el.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') {
        e.preventDefault();
        document.getElementById('rolling-apply')!.click();
      }
    });
  }
  document.getElementById('rolling-reset')!.addEventListener('click', () => {
    // (back to the train type's defaults, keeping the train type)
    applyStock({ ...parseStock(''), loco: stock.loco, emblem: stock.emblem, lettering: stock.lettering }).then((applied) => applied && showStock());
  });

  // Branding: applies as you type (coalesced to one rebuild per frame)
  const showBranding = () => {
    emblemInput.value = stock.emblem;
    letteringInput.value = stock.lettering;
  };
  showBranding();
  let pending = 0;
  for (const el of [emblemInput, letteringInput]) {
    el.addEventListener('input', () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => applyBranding(emblemInput.value.trim(), letteringInput.value.trim()));
    });
  }
  document.getElementById('branding-reset')!.addEventListener('click', () => {
    applyBranding(DEFAULT_EMBLEM, DEFAULT_LETTERING);
    showBranding();
  });
}

const langSelect = document.getElementById('lang') as HTMLSelectElement;

// The panel folds away to just its heading and the pick button; on a phone it starts
// folded, as it would cover most of the view
{
  const hud = document.querySelector<HTMLElement>('.hud')!;
  const toggle = document.getElementById('hud-toggle') as HTMLButtonElement;
  const setCollapsed = (collapsed: boolean) => {
    hud.classList.toggle('collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    fitHudUnderBanner();
  };
  const small = matchMedia('(max-width: 600px), (max-height: 500px)'); // a phone, upright or sideways
  // While the example names are still there it stays open with People shown, so the list
  // gets filled in first
  const defaultNames = () => state.names.join('\n') === DEFAULT_NAMES.join('\n');
  if (defaultNames()) (document.getElementById('settings') as HTMLDetailsElement).open = true;
  setCollapsed(small.matches && !defaultNames());
  toggle.addEventListener('click', () => setCollapsed(!hud.classList.contains('collapsed')));
  // Picking someone folds it away on a small screen, to watch the train go
  document.getElementById('pick')!.addEventListener('click', () => {
    if (small.matches && !defaultNames()) setCollapsed(true);
  });
}

function applyLanguage(): void {
  translatePage();
  if (bannerText) banner.textContent = bannerText();
  if (!myName) updateHomeSign();
}

function redrawAllSigns(): void {
  for (const st of [...stations, ...(homeStation ? [homeStation] : [])]) drawSign(st, st.mode ?? 'normal', true);
}

function updateHomeSign(): void {
  if (!homeStation) return;
  homeStation.name = homeName();
  showHomeStation();
  // Your name may bring its own pills, which can shift the colour assignment.
  assignPillColors([...state.names, homeStation.name]);
  redrawAllSigns();
}

const meInput = document.getElementById('me') as HTMLInputElement;
meInput.value = myName;
meInput.addEventListener('input', () => {
  setMyName(meInput.value.trim());
  try {
    if (myName) localStorage.setItem(ME_KEY, myName);
    else localStorage.removeItem(ME_KEY);
  } catch {
    /* storage unavailable */
  }
  updateHomeSign();
});

// Signs are first drawn with a fallback font; redraw once the sign font is in.
loadSignFonts()
  .then(redrawAllSigns)
  .catch((err) => console.warn('Sign font failed to load', err));

langPicker(langSelect, applyLanguage);

applyLanguage();
