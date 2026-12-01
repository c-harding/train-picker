import { t } from './i18n';

const STORAGE_KEY = 'train-picker:names';
export const DEFAULT_NAMES = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Jamie'];
/**
 * Home station on the lead-in, behind where the train starts. Never picked.
 * Set in the People panel (saved in the browser) or with ?me=Name.
 */
export const ME_KEY = 'train-picker:me';
function loadMyName(): string {
  const fromUrl = new URLSearchParams(location.search).get('me')?.trim();
  if (fromUrl) return fromUrl;
  try {
    return localStorage.getItem(ME_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}
export let myName = loadMyName();
export function setMyName(v: typeof myName): void {
  myName = v;
}
export const homeName = () => myName || t('people.homeName');

/**
 * The people: from ?names= (a list), else as saved, else the defaults. ?names=5 (a count) takes
 * the first that many of those instead, made up to it with name4, name5, … if there are fewer
 * (only shown: the saved list stays as it was).
 */
export function loadNames(): string[] {
  const fromUrl = new URLSearchParams(location.search).get('names')?.trim();
  const count = fromUrl && /^\d+$/.test(fromUrl) ? Number(fromUrl) : 0;
  if (fromUrl && !count) {
    const parsed = parseNames(fromUrl);
    if (parsed.length) return parsed;
  }
  const saved = savedNames();
  return count ? Array.from({ length: count }, (_, i) => saved[i] ?? `name${i + 1}`) : saved;
}
/** The saved names, else the defaults. */
function savedNames(): string[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = parseNames(stored);
      if (parsed.length) return parsed;
    }
  } catch {
    /* storage unavailable */
  }
  return [...DEFAULT_NAMES];
}

export function saveNames(names: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, names.join('\n'));
  } catch {
    /* storage unavailable */
  }
}

/**
 * Names from a list (one per line, or comma-separated), trimmed and without repeats. A
 * name typed with a space after it keeps one trailing space: that person has a station
 * but is never picked (see neverPicked).
 */
export function parseNames(text: string): string[] {
  const seen = new Set<string>();
  return text
    .replace(/\r/g, '')
    .split(/[\n,]/)
    .map((s) => {
      const name = s.trim();
      return name && /[ \t]$/.test(s) ? `${name} ` : name;
    })
    .filter((s) => s && !seen.has(s.trim()) && (seen.add(s.trim()), true));
}

/** Whether a name was typed with a trailing space: a station, but never picked. */
export const neverPicked = (name: string) => name.endsWith(' ');

/** Unbiased random integer in [0, n) using the crypto RNG. */
export function randInt(n: number): number {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}
