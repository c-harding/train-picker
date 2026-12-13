import { t } from './i18n';
import { boreRadii, leadAt, leadMarks, midToPos, TRACK_SPACING, TRACKS, tunnelCurveX, tunnelHiddenAngle, TUNNEL_BEND } from './layout';
import { trainEnds } from './trains/place';
import { layAt, route } from './network';
import { loopLength } from './loop';
import { moduleListeners, setReservedRight } from './scene';
import { view } from './cameraState';
import { setDriverLook } from './firstPerson';
import { freezeSwitches, releaseSwitches, setSwitch, setSwitchLock, type SwitchId, switchRoute } from './switches';
import { hideBanner, pickBtn, showBanner } from './hud';
import { refreshStations } from './stations';
import { runSpeed, setDrivePick, setOff, setQueuedTrip, setRespawn, tripDuration, tunnelStartS } from './trip';
import { type Drive, state, type TrainPos, type Trip } from './state';
import { consist, driverEyeX } from './trains/consist';
import { brakeRate } from './trains/brakes';
import { canReverse, placeTrain, setTrainReversed, train, trainReversed } from './trains/train';
import { pantographsSettled } from './trains/kit/pantograph';
import { bisect } from './util';

/**
 * Driving by hand. One lever, from full braking through coast (no power) to full power, set
 * anywhere between (marked in four notches each way; the keys move a notch at a time), and the
 * emergency brake below. Under power the train pulls with all it can up to its base speed, then
 * with its full power (pull falling off as 1/speed), against rolling resistance and air drag, so
 * full power levels off at its top speed. Braking: each notch a quarter of the train's full service
 * braking (its kind's, at its speed, held back by grip in snow: see brakes.ts); coasting it just
 * rolls to a stop, far more gently.
 */

/**
 * Everything happens this many times faster than on a real railway (pulling away, braking,
 * coasting): real distances to stop are long against a layout this size. (Scaled alike, every
 * train still levels off at its own top speed.)
 */
const QUICKER = 3;
const EMERGENCY_NOTCH = -5;
/** Rolling resistance (m/s²): what's left coasting slowly. */
const ROLLING = 0.04;
/**
 * How much faster than its top speed a train's full power could take it (where it would just
 * balance the resistance): real trains keep some in hand at their top speed, their controls
 * holding them there.
 */
const POWER_IN_HAND = 1.1;
/**
 * The train's pull and resistance, per unit mass: the most it can pull (its starting
 * acceleration), its power (W/kg; reaching that pull up to power/pull), as its type gives them
 * (see TrainType.performance), and air drag's coefficient (so full power just balances it all
 * POWER_IN_HAND past its top speed). A type without its own figures: a multiple unit (motors
 * under every few axles) pulling 1.0 m/s², a locomotive hauling coaches 0.5, each reaching it up
 * to a sixth of its top speed.
 */
function model() {
  const vMax = consist.type.topSpeed / 3.6;
  const own = consist.type.performance;
  const pull = own?.pull ?? (consist.unit ? 1.0 : 0.5);
  const power = own ? own.power : (pull * vMax) / 6;
  const vBalance = own ? POWER_IN_HAND * vMax : vMax;
  const drag = Math.max(0, (power / vBalance - ROLLING) / (vBalance * vBalance));
  return { pull, power, drag, vMax };
}
/** Acceleration (m/s², along the way it's going) at speed v with the lever at `notch` (no power until the pantographs are up). */
function acceleration(v: number, notch: number): number {
  const { pull, power, drag, vMax } = model();
  const resistance = ROLLING + drag * v * v;
  if (notch > 0 && !pantographsSettled(train.pantographs)) return v > 0 ? -QUICKER * resistance : 0;
  // (at its top speed, no more pull than holds it there)
  if (notch > 0) return QUICKER * (Math.min((notch / 4) * Math.min(pull, power / Math.max(v, 1e-3)), v >= vMax ? resistance : Infinity) - resistance);
  // (each brake notch a quarter of full service braking: the train's own, at its speed, in the weather)
  return -QUICKER * (resistance + brakeRate(consist.type.brakes, notch === EMERGENCY_NOTCH ? 'emergency' : -notch / 4, v));
}

/** Which way along the route the train is driven, and its leading end that way (its front, or driving from the back its back). */
const dirOf = () => (trainReversed() ? -1 : 1);
const leadingEnd = (dir = dirOf()) => (dir > 0 ? trainEnds().front : trainEnds().rear);

// ---------------------------------------------------------------------------
// The controls: a strip at the window's right, hidden until driving
// ---------------------------------------------------------------------------

const STRIP_W = 96;
document.getElementById('drive')?.remove(); // (hot reload: the new version's strip replaces it)
const strip = Object.assign(document.createElement('aside'), { id: 'drive', className: 'drive' });
strip.innerHTML = `
  <div class="drive-speedo"><svg viewBox="-50 -50 100 100" aria-hidden="true"><path class="dial" /><line class="needle" x1="0" y1="0" x2="0" y2="-38" /></svg><output></output><span class="unit"></span></div>
  <button class="drive-reverse" type="button"><span class="facing"></span> ⇄</button>
  <p class="drive-note" role="status"></p>
  <div class="drive-lever"><ol class="notches"></ol><div class="lever-track"><input type="range" min="${EMERGENCY_NOTCH}" max="4" step="any" value="0" /><span class="speed-mark" aria-hidden="true"></span></div><ol class="speeds" aria-hidden="true"></ol></div>`;
document.body.append(strip);
moduleListeners.signal.addEventListener('abort', () => strip.remove());
const lever = strip.querySelector('input')!;
const note = strip.querySelector<HTMLElement>('.drive-note')!;
let noteTimer = 0;
/** A note in the strip (why a key or button did nothing): for a few seconds, or until the controls go if `lasting`. */
function showNote(text: string, lasting = false): void {
  note.textContent = text;
  note.classList.add('shown');
  clearTimeout(noteTimer);
  if (!lasting) noteTimer = window.setTimeout(() => note.classList.remove('shown'), 3000);
}
/** The direction button: which way the train faces (▶ driven from the front, ◀ from the back), lit when it can change. */
const reverseBtn = strip.querySelector<HTMLButtonElement>('.drive-reverse')!;
reverseBtn.addEventListener('click', () => {
  reverseBtn.blur(); // (so Space still picks)
  reverse();
}, { signal: moduleListeners.signal });
const speedOut = strip.querySelector('output')!;
const needle = strip.querySelector<SVGLineElement>('.needle')!;
// (the dial: a 240° arc, open at the bottom)
const DIAL = (240 * Math.PI) / 180;
const arcAt = (a: number) => [40 * Math.sin(a), -40 * Math.cos(a)].map((n) => n.toFixed(2)).join(' ');
strip.querySelector('.dial')!.setAttribute('d', `M ${arcAt(-DIAL / 2)} A 40 40 0 1 1 ${arcAt(DIAL / 2)}`);
const showLabels = () => {
  strip.querySelector('.unit')!.textContent = t('drive.speed');
  reverseBtn.title = t('drive.reverse');
  reverseBtn.setAttribute('aria-label', t('drive.reverse'));
  lever.setAttribute('aria-label', t('drive.lever'));
  strip.querySelector('.notches')!.innerHTML = [4, 3, 2, 1, 0, -1, -2, -3, -4, EMERGENCY_NOTCH]
    .map((n) => `<li title="${n > 0 ? t('drive.power') : n === 0 ? t('drive.coast') : n === EMERGENCY_NOTCH ? t('drive.emergency') : t('drive.brake')}">${n > 0 ? `P${n}` : n === 0 ? '0' : n === EMERGENCY_NOTCH ? '!' : `B${-n}`}</li>`)
    .join('');
};
showLabels();
/**
 * The lever moves smoothly (any power or braking in between the notches), but snaps to coast near
 * it, and below full braking to the emergency brake.
 */
const leverAt = (v: number) => (Math.abs(v) < 0.3 ? 0 : v < -4.5 ? EMERGENCY_NOTCH : Math.max(v, -4));
lever.addEventListener('input', () => {
  if (!state.drive) return;
  state.drive.notch = leverAt(Number(lever.value));
  lever.value = String(state.drive.notch);
}, { signal: moduleListeners.signal });

/** The speed (km/h) each power notch levels off at, and coasting (0): where its pull just balances the resistance. */
function notchSpeeds(): number[] {
  const { pull, power, drag } = model();
  return [4, 3, 2, 1, 0].map((notch) => {
    const [lo] = bisect(0, consist.type.topSpeed / 3.6, (v) => (notch / 4) * Math.min(pull, power / v) > ROLLING + drag * v * v, 40);
    return Math.round(lo * 3.6);
  });
}
/**
 * Where on the lever the speed v (m/s) is: the power that levels off at it (as the marks beside the
 * power notches; not evenly, as power falls off with speed and drag grows with it), standing at 0.
 */
function leverForSpeed(v: number): number {
  if (v <= 0) return 0;
  const { pull, power, drag } = model();
  return Math.min(4, (4 * (ROLLING + drag * v * v)) / Math.min(pull, power / v));
}
/** Beside the lever, against each power notch, the speed it levels off at (for this train). */
const speedMarks = strip.querySelector('.speeds')!;
/** The speed on the lever's scale: a red mark up its right side, level with the power that would hold it. */
const speedMark = strip.querySelector<HTMLElement>('.speed-mark')!;
let markedFor: unknown = null;
function showNotchSpeeds(): void {
  if (markedFor === consist.type) return;
  markedFor = consist.type;
  const speeds = notchSpeeds();
  speedMarks.innerHTML = Array.from({ length: 4 - EMERGENCY_NOTCH + 1 }, (_, i) => `<li>${speeds[i] ?? ''}</li>`).join('');
}

let couldReverse: boolean | null = null;
/** Shows the speed and the lever's notch. */
function showGauges(): void {
  const d = state.drive;
  if (!d) return;
  const kmh = d.v * 3.6;
  speedOut.textContent = kmh.toFixed(0);
  const scale = Math.ceil(consist.type.topSpeed / 20) * 20;
  needle.setAttribute('transform', `rotate(${((Math.min(kmh / scale, 1) - 0.5) * DIAL * 180) / Math.PI})`);
  lever.value = String(d.notch);
  /** How far along the lever (0 the emergency brake, 1 full power) a notch is. */
  const along = (notch: number) => String((notch - EMERGENCY_NOTCH) / (4 - EMERGENCY_NOTCH));
  lever.style.setProperty('--fill', along(d.notch));
  speedMark.style.setProperty('--at', along(leverForSpeed(d.v)));
  showNotchSpeeds();
  reverseBtn.querySelector('.facing')!.textContent = trainReversed() ? '◀' : '▶';
  reverseBtn.setAttribute('aria-disabled', String(!canReverse() || d.v > 0));
  // (a train that can't change direction says so all along, from the moment it's driven)
  if (canReverse() !== couldReverse) {
    couldReverse = canReverse();
    if (!couldReverse) showNote(t('drive.noCab'), true);
    else note.classList.remove('shown');
  }
}

function showStrip(shown: boolean): void {
  strip.classList.toggle('shown', shown);
  if (!shown) couldReverse = null; // (the note shown afresh next time)
  setReservedRight(shown ? STRIP_W : 0);
}

// ---------------------------------------------------------------------------
// Taking the controls, and handing them back
// ---------------------------------------------------------------------------

/**
 * Takes the controls (G or B the first time): the lever at coast, any trip given up where it is,
 * at its speed (trips race round for suspense: faster than the train's top speed, drag slows it
 * there), every station unpicked, the switches held as they are.
 */
function startDriving(): void {
  const run = state.run;
  const v = run ? Math.abs(runSpeed(run)) : 0;
  state.run = null;
  setQueuedTrip(null);
  state.winner = null;
  refreshStations();
  hideBanner();
  pickBtn.disabled = false;
  freezeSwitches();
  state.offRoute = true;
  state.drive = { notch: 0, v, dir: dirOf() };
  showStrip(true);
  showGauges();
}
/** Hands back the controls (a pick): the switches go back to rest, except where the train is. */
function stopDriving(): void {
  state.drive = null;
  showStrip(false);
  releaseSwitches((id) => locked([id]));
}

/** After G (power) or B (brake), until any other key but a digit, 1–4 set the lever to that notch: G 1 2 to P1, then P2. */
let notchKeys: 1 | -1 | null = null;
addEventListener('keydown', (e) => {
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
  const sign = notchKeys;
  if (!digit && !['Shift', 'Alt', 'Control', 'Meta'].includes(e.key)) notchKeys = e.code === 'KeyG' ? 1 : e.code === 'KeyB' ? -1 : null;
  const el = document.activeElement;
  if (e.repeat || e.ctrlKey || e.metaKey || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return;
  const d = state.drive;
  // (a notch either way, two with Shift, half with Alt, from wherever the lever is; B stopping at
  // full service braking; from the emergency brake, G lifts it to that)
  const step = (by: number) => {
    if (!d) return startDriving();
    const next = d.notch + by * (e.altKey ? 0.5 : e.shiftKey ? 2 : 1);
    d.notch = d.notch === EMERGENCY_NOTCH ? (by > 0 ? -4 : EMERGENCY_NOTCH) : Math.max(-4, Math.min(4, next));
  };
  if (e.code === 'KeyG') step(1);
  else if (e.code === 'KeyB') step(-1);
  else if (e.code === 'KeyX' && !e.altKey) reverse();
  else if (!d || e.altKey) return;
  else if (digit?.[1] === '0') d.notch = 0;
  else if (digit && sign && Number(digit[1]) <= 4) d.notch = sign * Number(digit[1]);
  else if (e.code === 'KeyN') d.notch = EMERGENCY_NOTCH;
  else if ((e.code === 'ArrowUp' || e.code === 'ArrowDown') && view.mode === 'driver') step(e.code === 'ArrowUp' ? 1 : -1);
  else return;
  e.preventDefault();
  showGauges();
}, { signal: moduleListeners.signal });

/**
 * Changes direction, standing, with a cab at the other end: the train is driven from there (and
 * picks run that way). Driving, it says why not where it can't; otherwise it just doesn't.
 */
function reverse(): void {
  const d = state.drive;
  if (fading || (!d && state.run)) return;
  if (!canReverse()) return d ? showNote(t('drive.noCab')) : undefined;
  if (d && d.v > 0) return showNote(t('drive.stopFirst'));
  // (so deep in the tunnel that the other cab would see its end wall, or the train be out of
  // sight: back to the start, fading from this cab)
  if (tunnelDue(-dirOf() as 1 | -1, 0)) return respawn(() => {}, tunnelExit(-dirOf() as 1 | -1));
  setTrainReversed(!trainReversed());
  // (facing the other way, its usual path's distances no longer apply: picks are planned along the route)
  state.offRoute = true;
  if (d) d.dir = dirOf();
  placeTrain(train);
}

// ---------------------------------------------------------------------------
// Moving
// ---------------------------------------------------------------------------

/** Moves the train on by the lever, over dt seconds: points it comes to from behind thrown its way, the tunnel taking it back to the start. */
export function updateDriving(dt: number): void {
  const d = state.drive;
  // (fading out, it carries on into the dark)
  if (!d || state.run) return;
  const wasMoving = d.v > 0;
  const { vMax } = model();
  const wasBelowTop = d.v < vMax;
  d.v = Math.max(0, d.v + acceleration(d.v, d.notch) * dt);
  if (wasMoving && d.v === 0) d.notch = 0; // (come to a stand: the lever back to coast)
  // (come up to top speed under power: the lever back to the power that holds it there)
  if (wasBelowTop && d.v >= vMax && d.notch > 0) d.notch = Math.min(d.notch, leverForSpeed(vMax));
  state.s += d.dir * d.v * dt;
  trailPoints();
  if (!fading && tunnelDue()) respawn(() => {}, tunnelExit());
  showGauges();
}

/** The switches between s0 and s1 (along the route, either way) and how the train meets each going `dir`: trailing, and the route it comes from. */
function switchesBetween(s0: number, s1: number, dir: number): { id: SwitchId; trailing: boolean; route: 0 | 1 }[] {
  if (!route) return [];
  const [lo, hi] = [Math.min(s0, s1), Math.max(s0, s1)];
  return route
    .span(lo, hi)
    .filter((g) => g.passage && g.s0 > lo && g.s0 <= hi)
    .map((g) => ({ id: g.passage!.id, trailing: dir > 0 ? !g.passage!.facing : g.passage!.facing, route: g.passage!.route }));
}
/** Points the train is coming to from behind (from one of its routes), set the other way: thrown to let it through. */
function trailPoints(): void {
  const d = state.drive!;
  const lead = leadingEnd();
  for (const sw of switchesBetween(lead, lead + d.dir * (10 + 2 * d.v), d.dir)) if (sw.trailing && switchRoute(sw.id) !== sw.route) setSwitch(sw.id, sw.route);
}
/** How far a switch reaches from its toe towards its routes: its blades and crossing. */
const SWITCH_REACH = 25;
/**
 * Whether any of these switches is locked: the train on it (between its toe and the end of its
 * crossing, on its routes' side) or reaching it before its blades have moved across (0.6 s).
 */
function locked(ids: SwitchId[]): boolean {
  if (!route) return false;
  const d = state.drive;
  const reach = (d?.v ?? 0) * 0.6 + 0.3;
  const dir = d?.dir ?? 1;
  const { rear, front } = trainEnds();
  // (where the train is and will be by then)
  const [t0, t1] = dir > 0 ? [rear, front + reach] : [rear - reach, front];
  return route
    .span(t0 - SWITCH_REACH, t1 + SWITCH_REACH)
    .some((g) => {
      if (!g.passage || !ids.includes(g.passage.id)) return false;
      // (its routes lie ahead of the toe if it faces the way of the route, behind it if not)
      const [z0, z1] = g.passage.facing ? [g.s0, g.s0 + SWITCH_REACH] : [g.s0 - SWITCH_REACH, g.s0];
      return z0 < t1 && z1 > t0;
    });
}
setSwitchLock(locked);
/**
 * (the train laid afresh: a rebuild or a hot reload) Sets each switch the train is on (as `locked`
 * sees it) to the route it lies on, at once: changed since the train cleared it, it would otherwise
 * be set against a train now longer, or laid on another path.
 */
export function alignSwitches(): void {
  if (!route) return;
  const { rear, front } = trainEnds();
  for (const g of route.span(rear - SWITCH_REACH, front + SWITCH_REACH)) {
    if (!g.passage) continue;
    const [z0, z1] = g.passage.facing ? [g.s0, g.s0 + SWITCH_REACH] : [g.s0 - SWITCH_REACH, g.s0];
    if (z0 < front && z1 > rear) setSwitch(g.passage.id, g.passage.route, true);
  }
}

/**
 * How far short of a tunnel's black end wall (where its track ends, round its bend of length
 * `len`, TUNNEL_BEND round) the wall's far corner comes into sight from the cab: the bore runs
 * round the bend with its inner wall at R − c and its outer at R + s + c (the train's ring R, tracks s apart, the bed's
 * reach c either side), so from radius r (the track's) the sight line grazing the inner wall
 * reaches round an angle acos((R − c)/r) + acos((R − c)/(R + s + c)) to the outer corner. (A
 * metre more, for the cab behind the train's end; from the mouth if it's in sight all the way.)
 */
function tunnelSight(len: number): number {
  const r = len / TUNNEL_BEND;
  const { inner, outer } = boreRadii();
  return Math.min(r * (Math.acos(inner / r) + Math.acos(inner / outer)), len) + 1;
}
/**
 * The tunnel the train is heading into going `dir`, if any: its entrance along the route, and how
 * far in (along its track, from there) the leading end will be when the whole train is out of
 * sight from outside (its back round past tunnelHiddenAngle) and when the end wall would come into
 * sight from the cab.
 */
function tunnelAhead(dir = dirOf()): { entrance: number; hidden: number; wall: number; track: 1 | 2 } | null {
  if (!route) return null;
  const lead = leadingEnd(dir);
  for (const g of route.span(lead - 1, lead + 1)) {
    // (the tunnel runs from its far end (the piece's start) to its entrance: in the route, the
    // other way round if run backwards)
    if (!g.id.endsWith('.tunnel') || !(g.rev ? dir > 0 : dir < 0)) continue;
    const len = g.s1 - g.s0;
    const hidden = tunnelHiddenAngle() * (len / TUNNEL_BEND) + consist.length;
    return { entrance: g.rev ? g.s0 : g.s1, hidden, wall: len - tunnelSight(len), track: g.id.startsWith('t2.') ? 2 : 1 };
  }
  return null;
}
/**
 * How far into the tunnel the leading end goes before the train goes back to the start: out of
 * sight from outside, or in the driver's view fully faded before the end wall shows (however hard
 * it's driven meanwhile: from speed v, at its strongest pull).
 */
function tunnelLimit(t: { hidden: number; wall: number }, v: number): number {
  if (view.mode !== 'driver') return t.hidden;
  const fade = FADE_MS / 1000;
  return Math.min(t.hidden, t.wall - v * fade - (QUICKER * model().pull * fade * fade) / 2 - 1);
}
/**
 * Driven into the tunnel going `dir`, how it comes out again: on the other track (with two), the
 * same end leading out as led in, as if back from beyond (the cars face +s, so going -s it went in
 * last car first).
 */
function tunnelExit(dir = dirOf()): { track: 1 | 2; back: boolean } {
  const into = tunnelAhead(dir)?.track ?? 1;
  return { track: (TRACKS + 1 - into) as 1 | 2, back: canReverse() && dir < 0 };
}
/**
 * Where the train stands in a track's tunnel to come out of it, facing out (`back`, its last car
 * leading): as tunnelStartS, the leading cab's eye (or its end, watched from outside) just out of
 * sight, round that track's bend; the route laid through it so s grows out of the tunnel, or into it
 * with the last car leading (which then drives out going backwards along s).
 */
function tunnelExitPos(track: 1 | 2, back: boolean): TrainPos {
  const r = state.radius + (track === 2 ? TRACK_SPACING : 0);
  const deep = tunnelCurveX - tunnelHiddenAngle() * r - (view.mode === 'driver' ? 1 : 0);
  // (from the middle to the leading cab's eye, or the leading end; from the back, the same
  // short of the last car's end as the front cab's is of the first's)
  const ahead = consist.leadAhead + (view.mode === 'driver' ? driverEyeX() : consist.front);
  const { rear, front } = trainEnds();
  const reach = back ? state.s - rear - (front - state.s - ahead) : ahead;
  return { on: 'lead', track, b: leadAt(deep - reach, leadMarks(r)), rev: back };
}
/** Whether the leading end has gone that far in, going `dir` at speed v. */
function tunnelDue(dir = dirOf(), v = state.drive?.v ?? 0): boolean {
  const t = tunnelAhead(dir);
  return !!t && Math.abs(leadingEnd(dir) - t.entrance) >= tunnelLimit(t, v);
}

// ---------------------------------------------------------------------------
// Back to the start through the tunnel (in the driver's view, behind a fade to black)
// ---------------------------------------------------------------------------

let fading = false;
document.getElementById('fade')?.remove();
const fade = Object.assign(document.createElement('div'), { id: 'fade', className: 'fade' });
document.body.append(fade);
moduleListeners.signal.addEventListener('abort', () => fade.remove());
const FADE_MS = 500;

/**
 * Puts the train back in the tunnel, standing, its lever where it was (in the driver's view behind
 * a fade to black), then carries on with `then`: on the starting track facing forwards, or, driven
 * in, coming out as `exit` has it (see tunnelExit).
 */
function respawn(then: () => void, exit?: { track: 1 | 2; back: boolean }): void {
  const back = () => {
    // (worked out where the train is now, before it's moved: its ends' reach from its middle)
    const at = exit && state.drive ? tunnelExitPos(exit.track, exit.back) : null;
    route?.reset();
    // (driving on, it may leave the usual path again)
    state.offRoute = !!state.drive;
    setTrainReversed(!!at?.rev, true);
    // (in the tunnel on the starting track, standing; the lever left where it was)
    state.s = tunnelStartS();
    state.pos = midToPos(state.s);
    if (at) {
      state.pos = at;
      state.s = layAt(at, state.s) ?? state.s;
    }
    if (state.drive) Object.assign(state.drive, { v: 0, dir: dirOf() });
    state.run = null; // (a trip into the tunnel ends here: the next starts from the start)
    setDriverLook(null); // (looking straight ahead again)
    placeTrain(train);
    showGauges();
  };
  // (watching from outside, the train is out of sight in the tunnel already: straight back)
  if (view.mode !== 'driver') {
    back();
    then();
    return;
  }
  if (fading) return;
  fading = true;
  fade.classList.add('shown');
  setTimeout(() => {
    back();
    fade.classList.remove('shown');
    setTimeout(() => {
      fading = false;
      then();
    }, FADE_MS);
  }, FADE_MS);
}
setRespawn(respawn);

// ---------------------------------------------------------------------------
// Picking someone while driving: the trip carries on from here
// ---------------------------------------------------------------------------

/**
 * A pick while driving (or standing off the usual path): the controls handed back, the trip carries on the way the train is going,
 * the switches at rest (so it keeps to the ring it's on, or the one it's heading for): round that
 * ring to the station's platform beside it, the laps first. Heading for the tunnel instead, it goes
 * in, and out again at the start, from where the trip runs as usual.
 */
function pickWhileDriving(choose: () => Trip | null): void {
  const trip = choose();
  if (!trip) {
    showBanner(() => t('banner.everyonePicked', { reset: t('people.reset') }));
    return;
  }
  const v0 = state.drive?.v ?? 0;
  stopDriving();
  /**
   * A trip of `delta` (taking `duration`) starting at the speed the train is going: slowing to its
   * cruise if that's slower, but not to a crawl (its average at least a quarter of the start).
   */
  const trip0 = (delta: number, duration: number) => ({ from: state.s, delta, duration: v0 > 0 ? Math.min(duration, (4 * Math.abs(delta)) / v0) : duration, t: 0, profile: 'trip' as const, v0 });
  if (!route) return;
  const dir = dirOf();
  const mid = state.s;
  // The ring it's on, or the first it comes to
  const ahead = route.span(Math.min(mid, mid + dir * 3000), Math.max(mid, mid + dir * 3000)).sort((g, h) => dir * (g.s0 - h.s0));
  const onRing = ahead.find((g) => /^r[12]/.test(g.id) && (dir > 0 ? g.s1 > mid : g.s0 < mid));
  if (!onRing) {
    // (towards the tunnel: in as far as it goes before going back to the start, standing there)
    const t = tunnelAhead(dir) ?? (() => {
      const last = ahead.at(-1)!;
      const len = last.s1 - last.s0;
      return { entrance: dir > 0 ? last.s0 : last.s1, hidden: tunnelHiddenAngle() * (len / TUNNEL_BEND) + consist.length, wall: len - tunnelSight(len) };
    })();
    // (on in at its cruise, without braking: back to the start where it's due to at that speed,
    // and on past there while it fades)
    const toEnd = (depth: number) => t.entrance + dir * depth - leadingEnd();
    const duration = tripDuration(toEnd(tunnelLimit(t, 0)), loopLength(), 0, trip.pace);
    const cruise = (Math.abs(toEnd(tunnelLimit(t, 0))) / duration) * (1 / (1 - 0.15));
    const back = tunnelLimit(t, cruise);
    const fadeOn = view.mode === 'driver' ? cruise * (FADE_MS / 1000) : 0;
    const delta = toEnd(back) + dir * fadeOn;
    state.run = { ...trip0(delta, duration), profile: 'enter', winner: null, thenTo: trip, backAt: state.s + toEnd(back) };
    setOff();
    return;
  }
  // Each time the midpoint comes level with the station, round that ring: the laps-th of those
  const ring = onRing.id.slice(0, 2);
  const pieces = route.network.pieces;
  // (its length: the loop's, and a turn's worth more for each metre out from the train's track)
  const C = loopLength() + 2 * Math.PI * (pieces.get(onRing.id)!.ring?.o ?? 0);
  const far = mid + dir * (trip.laps + 2) * C + dir * 500;
  const stops: number[] = [];
  for (const g of route.span(Math.min(mid, far), Math.max(mid, far)).sort((u, w) => dir * (u.s0 - w.s0))) {
    const p = pieces.get(g.id)!;
    if (!g.id.startsWith(ring) || !p.ring) continue;
    // (level with the station on this piece, if it is: so far along it its own way, unless run backwards)
    const { d0, d1 } = p.ring;
    const k = (((trip.winner.d - d0) % loopLength()) + loopLength()) % loopLength();
    if (k > d1 - d0) continue;
    const own = (k / (d1 - d0)) * p.len;
    const s = g.s0 + (g.rev ? p.len - own : own);
    if (dir * (s - mid) > 1) stops.push(s);
  }
  stops.sort((u, w) => dir * (u - w));
  const stop = stops[Math.min(trip.laps, stops.length - 1)];
  if (stop === undefined) return;
  const delta = stop - state.s;
  state.winner = null;
  refreshStations();
  state.run = { ...trip0(delta, tripDuration(delta, C, trip.laps, trip.pace)), winner: trip.winner };
  setOff();
}
setDrivePick(pickWhileDriving);

/** (a hot reload) Driving again as before the reload: the lever, speed and direction as they were. */
export function resumeDriving(d: Drive): void {
  state.drive = { ...d };
  showStrip(true);
  showGauges();
}

/** (a rebuilt layout: its route is laid afresh on the usual path) Driving carries on from there, standing, facing forwards. */
export function layoutRebuilt(): void {
  state.offRoute = !!state.drive;
  setTrainReversed(false, true);
  if (state.drive) Object.assign(state.drive, { v: 0, dir: 1 });
}
