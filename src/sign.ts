// Station name boards in the style of DB station signs: a dark blue board with
// the name in white and the lines serving it as coloured pills on the right (or, for
// the U-Bahn, MVG's: white, the name in dark grey; for the London Underground, its blue,
// the name in white capitals; for Great Western, its dark green, the name in white).

import '@fontsource/fira-sans/600.css';
import '@fontsource/fira-sans/700.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource/cabin/600.css';
import '@fontsource/cabin/700.css';
import { GWR_GREEN, LU_BLUE } from './brands';

/** An open stand-in for DB's signage typeface (Great Western's too), MVG's board font (bold only: its one heavy weight), and London's. */
const FONTS = { db: 'Fira Sans', mvg: 'Atkinson Hyperlegible', lu: 'Cabin', gwr: 'Fira Sans' };
let FONT_FAMILY = FONTS.db;

export async function loadSignFonts(): Promise<void> {
  // The fonts are split by script; load the Latin ranges names will use.
  const sample = 'AaZzÄäÖöÜüßÉéŁłŚśČčĞğ0123456789';
  await Promise.all(
    [...new Set(Object.values(FONTS))].flatMap((f) => [document.fonts.load(`600 92px "${f}"`, sample), document.fonts.load(`700 40px "${f}"`, sample)]),
  );
}

const font = (weight: number, px: number) => `${FONT_FAMILY === FONTS.mvg ? 700 : weight} ${px}px "${FONT_FAMILY}", system-ui, sans-serif`;

/** The boards' colours: DB's dark blue with white lettering, MVG's (the U-Bahn) white with dark grey, London's blue and Great Western's green with white. */
const PALETTES = {
  db: { board: '#0c1a63', text: '#f2f2f2', doneBoard: '#4b5263', doneText: '#aab0bc', highlight: '#ffd800' },
  mvg: { board: '#eceeee', text: '#2b2d30', doneBoard: '#b9bdc2', doneText: '#7b8088', highlight: '#ffd800' },
  lu: { board: `#${LU_BLUE.toString(16).padStart(6, '0')}`, text: '#f2f2f2', doneBoard: '#4b5470', doneText: '#aab0bc', highlight: '#ffd800' },
  gwr: { board: `#${GWR_GREEN.toString(16).padStart(6, '0')}`, text: '#f2f2f2', doneBoard: '#4b5a55', doneText: '#aab6b1', highlight: '#ffd800' },
};
let COLORS = PALETTES.db;
/** Whether names are in capitals (London's). */
let CAPITALS = false;
/** Which operator's boards to draw (set before drawing them). */
export function setSignStyle(style: keyof typeof PALETTES): void {
  COLORS = PALETTES[style];
  FONT_FAMILY = FONTS[style];
  CAPITALS = style === 'lu';
}

// Pill colours: well separated hues that all carry white text and stand out
// against the dark boards.
const C = {
  green: '#1f9d3a',
  red: '#d0142c',
  purple: '#7b2d9b',
  orange: '#e86a10',
  blue: '#0a7cc4',
  teal: '#00877a',
  magenta: '#d1237f',
  lime: '#6a8f00',
  slate: '#5c6f84',
  gold: '#b58900',
};
/** Preferred colour for a numbered line, so e.g. S1 is green and S2 red when possible. */
const BY_NUMBER = [C.green, C.red, C.purple, C.orange, C.blue, C.teal, C.magenta, C.lime, C.slate, C.gold];
/** Order in which free colours are handed out: each as different as possible from those before. */
const MOST_DISTINCT = [C.red, C.green, C.blue, C.orange, C.purple, C.teal, C.magenta, C.lime, C.slate, C.gold];

let assigned = new Map<string, string>();

function hashColor(label: string): string {
  let h = 0;
  for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return MOST_DISTINCT[((h % MOST_DISTINCT.length) + MOST_DISTINCT.length) % MOST_DISTINCT.length];
}

/**
 * Give every distinct pill label in the list its own colour (as long as there
 * are colours left): numbered lines get their usual colour unless it is taken,
 * the rest get the most distinct colours still free.
 */
export function assignPillColors(rawNames: string[]): void {
  const labels = [...new Set(rawNames.flatMap((n) => parseLabel(n).pills))];
  const num = (l: string) => /(\d+)$/.exec(l)?.[1];
  const numbered = labels.filter(num).sort((a, b) => Number(num(a)) - Number(num(b)) || a.localeCompare(b));
  const others = labels.filter((l) => !num(l)).sort((a, b) => a.localeCompare(b));
  const used = new Set<string>();
  const map = new Map<string, string>();
  const give = (label: string, preferred?: string) => {
    const color =
      (preferred && !used.has(preferred) ? preferred : MOST_DISTINCT.find((c) => !used.has(c))) ?? hashColor(label);
    used.add(color);
    map.set(label, color);
  };
  for (const l of numbered) give(l, BY_NUMBER[(Number(num(l)) - 1 + BY_NUMBER.length * 100) % BY_NUMBER.length]);
  for (const l of others) give(l);
  assigned = map;
}

function pillColor(label: string): string {
  return assigned.get(label) ?? hashColor(label);
}

interface StationLabel {
  title: string;
  pills: string[];
}

/** "Lukas [S1] [S2]" → { title: "Lukas", pills: ["S1", "S2"] } */
export function parseLabel(raw: string): StationLabel {
  const pills: string[] = [];
  let title = raw.trim();
  const trailingPill = /\s*\[([^[\]]+)\]\s*$/;
  for (let m = trailingPill.exec(title); m; m = trailingPill.exec(title)) {
    pills.unshift(m[1].trim());
    title = title.slice(0, m.index).trimEnd();
  }
  return { title: title || raw.trim(), pills: title ? pills : [] };
}

export type SignMode = 'normal' | 'winner' | 'done';

const H = 160;
const PAD_X = 44;
const TITLE_PX = 92;
const PILL_W = 150; // constant width, whatever the label
const PILL_H = 78;
const PILL_GAP = 18;
const TITLE_TO_PILLS = 36;
const MAX_W = 1400;

/** Draws a board for the given station name, sized to fit its text. */
export function drawSignCanvas(raw: string, mode: SignMode): HTMLCanvasElement {
  const label = parseLabel(raw);
  const title = CAPITALS ? label.title.toLocaleUpperCase() : label.title;
  const { pills } = label;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;

  // Measure first, shrinking very long names, then size the canvas to fit.
  const pillsW = pills.length ? TITLE_TO_PILLS + pills.length * PILL_W + (pills.length - 1) * PILL_GAP : 0;
  let titlePx = TITLE_PX;
  ctx.font = font(600, titlePx);
  let titleW = ctx.measureText(title).width;
  while (PAD_X * 2 + titleW + pillsW > MAX_W && titlePx > 40) {
    titlePx -= 4;
    ctx.font = font(600, titlePx);
    titleW = ctx.measureText(title).width;
  }
  c.width = Math.ceil(Math.max(260, PAD_X * 2 + titleW + pillsW));
  c.height = H;
  const w = c.width;
  // (left-aligned, unless the board's least width leaves room: then centred)
  const x0 = (w - titleW - pillsW) / 2;

  const done = mode === 'done';
  ctx.fillStyle = done ? COLORS.doneBoard : COLORS.board;
  ctx.beginPath();
  ctx.roundRect(0, 0, w, H, 10);
  ctx.fill();

  if (mode === 'winner') {
    // (a ring 12 px wide: its outside the board's own edge, so their corners match; its inside a
    // little rounded, not square)
    ctx.fillStyle = COLORS.highlight;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, H, 10);
    ctx.roundRect(12, 12, w - 24, H - 24, 4);
    ctx.fill('evenodd');
  }

  // Name, left-aligned like the real boards (a very short one centred)
  const midY = H / 2;
  ctx.font = font(600, titlePx);
  ctx.fillStyle = done ? COLORS.doneText : COLORS.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, x0, midY + titlePx * 0.04);
  if (done) {
    ctx.strokeStyle = COLORS.doneText;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(x0, midY);
    ctx.lineTo(x0 + titleW, midY);
    ctx.stroke();
  }

  // Line pills
  let x = x0 + titleW + TITLE_TO_PILLS;
  for (const label of pills) {
    ctx.globalAlpha = done ? 0.5 : 1;
    ctx.fillStyle = pillColor(label);
    ctx.beginPath();
    ctx.roundRect(x, midY - PILL_H / 2, PILL_W, PILL_H, PILL_H / 2);
    ctx.fill();
    let px = 56;
    ctx.font = font(700, px);
    while (ctx.measureText(label).width > PILL_W - 28 && px > 24) {
      px -= 2;
      ctx.font = font(700, px);
    }
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + PILL_W / 2, midY + 2);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
    x += PILL_W + PILL_GAP;
  }
  return c;
}
