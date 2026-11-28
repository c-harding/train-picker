import * as THREE from 'three';
import { langPicker, type MessageKey, t } from './i18n';
import { loadLetterFont } from './wallLetters';
import { box, disposeTree, mat } from './util';
import { RAIL_H, RAIL_W, RAIL_Y } from './railway';
import { type LocoKind, MIN_LENGTH, setStock, stock } from './stock';
import { consist } from './trains/consist';
import { deriveStock, loadTrainType, stockLength } from './trains/registry';
import { state } from './state';
import { setTrackOverride } from './layout';
import { frameWanted, moduleListeners, redraw, renderer } from './scene';
import { buildTrain, partObjects, placeTrain } from './trains/train';

// ---------------------------------------------------------------------------
// Fleet page (/fleet/): every train, side-on, at its possible lengths and carriage
// counts, built with the same code as the layout's train
// ---------------------------------------------------------------------------

export const FLEET = /\/fleet\/?$/.test(location.pathname);
/** The trains in groups, as the main panel's list (index.html): by country, then service. */
const STOCK_GROUPS: [string, LocoKind[]][] = [
  ['steam', ['compact', 'full']],
  ['deLong', ['ice2', 'icel', 'taurus']],
  ['deRegional', ['flirt', 'lint']],
  ['sbahn', ['s423', 's481']],
  ['ubahn', ['ubahna', 'ubahn']],
  ['austria', ['railjet', 'rjkiss', 'kiss', 'desiro']],
  ['swiss', ['allegra']],
  ['london', ['tube73']],
];
const FLEET_KINDS: LocoKind[] = STOCK_GROUPS.flatMap(([, kinds]) => kinds);
const FLEET_COUNTS = Array.from({ length: 12 }, (_, i) => i + 1);
/** Lengths offered (besides each type's default). */
const FLEET_LENGTHS = Array.from({ length: (30 - MIN_LENGTH) / 2 + 1 }, (_, i) => MIN_LENGTH + 2 * i);
/** Height of each row: room for a raised pantograph. */
const FLEET_ROW = 7;

/** The fleet page's controls (so a hot reload can take them over). */
export let fleetUI: { panel: HTMLElement; labels: HTMLElement; sels: HTMLSelectElement[] } | null = null;

export function startFleet(): void {
  const fleetScene = new THREE.Scene();
  fleetScene.background = new THREE.Color(0xf4f6f8);
  fleetScene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f94, 1.6));
  const light = new THREE.DirectionalLight(0xffffff, 1.8);
  light.position.set(10, 20, 30);
  fleetScene.add(light);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  cam.position.set(0, 0, 50);
  const rows = new THREE.Group();
  fleetScene.add(rows);

  // Controls: a panel in place of the picker's (hidden, not removed: the picker's code
  // still looks its elements up, also after a hot reload)
  document.querySelector<HTMLElement>('.hud')!.style.display = 'none';
  // The choices are kept in the history entry's state (not the URL), so a reload shows the same
  const kept = (history.state as { fleet?: string[] } | null)?.fleet ?? [];
  const panel = document.createElement('div');
  panel.className = 'hud fleet-panel';
  const kindName = (k: LocoKind) => t(`stock.${k}` as MessageKey);
  // Texts carry data-i18n, so translatePage re-translates them on a change of language
  const tr = <E extends HTMLElement>(el: E, key: MessageKey): E => {
    el.dataset.i18n = key;
    el.textContent = t(key);
    return el;
  };
  const option = (value: string, key?: MessageKey, text?: string) => {
    const o = new Option(text ?? '', value);
    if (key) tr(o, key);
    return o;
  };
  const select = (label: MessageKey, options: (HTMLOptionElement | HTMLOptGroupElement)[], initial: string) => {
    const field = document.createElement('label');
    field.className = 'field';
    const span = tr(document.createElement('span'), label);
    const sel = document.createElement('select');
    sel.add(option('all', 'fleet.all'));
    for (const o of options) sel.add(o);
    sel.value = initial;
    field.append(span, sel);
    panel.append(field);
    return sel;
  };
  const setTitle = () => (document.title = `${t('fleet.title')} - ${t('app.title')}`);
  setTitle();
  // Heading and the language picker, as on the main page's panel
  const headRow = document.createElement('div');
  headRow.className = 'hud-head';
  const head = tr(document.createElement('h1'), 'fleet.title');
  const langSel = document.createElement('select');
  langSel.dataset.i18nAriaLabel = 'app.language';
  headRow.append(head, langSel);
  panel.append(headRow);
  // Under the same headings as the main panel's list
  const kindSel = select(
    'stock.train',
    STOCK_GROUPS.map(([group, kinds]) => {
      const og = document.createElement('optgroup');
      og.dataset.i18nLabel = `stock.groups.${group}`;
      og.label = t(`stock.groups.${group}` as MessageKey);
      for (const k of kinds) og.append(option(k, `stock.${k}` as MessageKey));
      return og;
    }),
    kept?.[0] ?? 'all',
  );
  const countSel = select('stock.carriages', FLEET_COUNTS.map((n) => option(String(n), undefined, String(n))), kept?.[1] ?? '3');
  const lengthSel = select('stock.length', [option('default', 'fleet.default'), ...FLEET_LENGTHS.map((l) => option(String(l), undefined, `${l} m`))], kept?.[2] ?? 'default');
  // A kept choice no longer offered falls back to the first option
  for (const sel of [kindSel, countSel, lengthSel]) if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  document.body.append(panel);
  const labels = document.createElement('div');
  labels.className = 'fleet-labels';
  document.body.append(labels);
  const sels = [kindSel, countSel, lengthSel];
  fleetUI = { panel, labels, sels };
  // "All" in more than one list: keep the first, the others to their defaults
  sels.forEach((sel, i) => {
    if (sel.value === 'all' && sels.slice(0, i).some((o) => o.value === 'all')) sel.value = ['all', '3', 'default'][i];
  });
  // "All" in one list only: it's offered in each while none of the others is on it
  const updateAll = () => {
    for (const sel of sels) (sel.options[0] as HTMLOptionElement).disabled = sels.some((o) => o !== sel && o.value === 'all');
  };

  let rowInfo: { y: number; loco: LocoKind; carriages: number; carLen: number; len: number }[] = [];
  let widest = 10;
  const fit = () => {
    const w = innerWidth;
    const h = innerHeight;
    const margin = 3;
    const left = -widest - margin;
    const right = margin;
    const top = FLEET_ROW + 1;
    const bottom = -FLEET_ROW * Math.max(rowInfo.length - 1, 0) - 1;
    // Fit both ways, keeping the aspect ratio
    const sx = (right - left) / w;
    const sy = (top - bottom) / h;
    const sc = Math.max(sx, sy);
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    Object.assign(cam, { left: cx - (w * sc) / 2, right: cx + (w * sc) / 2, top: cy + (h * sc) / 2, bottom: cy - (h * sc) / 2 });
    cam.updateProjectionMatrix();
    labels.replaceChildren(
      ...rowInfo.map((r) => {
        const el = document.createElement('div');
        el.textContent = `${kindName(r.loco)} · ${r.carriages} × ${+r.carLen.toFixed(2)} m · ${r.len.toFixed(1)} m`;
        // Above the train, right-aligned to its front, so it never runs off the page's edge
        const p = new THREE.Vector3(0, r.y + 5.2, 0).project(cam);
        el.style.left = `${((p.x + 1) / 2) * w}px`;
        el.style.top = `${((1 - p.y) / 2) * h}px`;
        return el;
      }),
    );
  };

  let generation = 0;
  // Also stale once hot-swapped out, else a newer module's rows would mix with this one's
  const stale = (gen: number) => gen !== generation || moduleListeners.signal.aborted;
  // Dev only: whether the rows are built, for scripted screenshots
  const flag = (v: 'building' | 'built') => {
    if (import.meta.env.DEV) document.body.dataset.fleet = v;
  };
  const build = async () => {
    const gen = ++generation;
    flag('building');
    updateAll();
    for (const c of [...rows.children]) {
      rows.remove(c);
      disposeTree(c);
    }
    const pick = <T,>(sel: HTMLSelectElement, all: T[], one: (v: string) => T) => (sel.value === 'all' ? all : [one(sel.value)]);
    const kinds = pick(kindSel, FLEET_KINDS, (v) => v as LocoKind);
    const counts = pick(countSel, FLEET_COUNTS, Number);
    const lengths = pick<number | null>(lengthSel, [null, ...FLEET_LENGTHS], (v) => (v === 'default' ? null : Number(v)));
    await loadLetterFont();
    if (stale(gen)) return; // changed again meanwhile
    rowInfo = [];
    widest = 10;
    setTrackOverride((sx: number) => ({ x: sx, z: 0, yaw: 0 }));
    let i = 0;
    for (const loco of kinds) {
      for (const carriages of counts) {
        for (const length of lengths) {
          await loadTrainType(loco);
          if (stale(gen)) return;
          setStock({ ...stock, loco, carriages, length });
          deriveStock();
          const parts = buildTrain();
          state.s = -consist.front; // the front of the train at x = 0
          placeTrain(parts);
          const row = new THREE.Group();
          row.position.y = -i * FLEET_ROW;
          rows.add(row);
          for (const o of partObjects(parts)) row.add(o);
          widest = Math.max(widest, consist.length);
          rowInfo.push({ y: -i * FLEET_ROW, loco, carriages, carLen: stockLength(stock), len: consist.length });
          i++;
        }
      }
    }
    // A length of track under each train: the near rail
    const railMat = mat(0x4a4f55, { metalness: 0.4, roughness: 0.5 });
    const from = -widest - 2;
    const to = 2;
    for (const row of rows.children) {
      const track = new THREE.Group();
      track.add(box(to - from, RAIL_H, RAIL_W, railMat, (from + to) / 2, RAIL_Y, consist.halfGauge));
      row.add(track);
    }
    fit();
    redraw();
    flag('built');
  };
  const remember = () => history.replaceState({ ...(history.state ?? {}), fleet: sels.map((sel) => sel.value) }, '');
  for (const sel of sels) {
    sel.addEventListener('change', () => {
      remember();
      build();
    });
  }
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    fit();
  }, { signal: moduleListeners.signal });
  langPicker(langSel, () => {
    setTitle(); // translatePage just set the main page's
    fit(); // the row labels
  });
  renderer.setAnimationLoop(() => {
    if (frameWanted(cam)) renderer.render(fleetScene, cam);
  });
  build();
}
