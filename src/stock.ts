import * as THREE from 'three';
import { type MessageKey, t } from './i18n';

/** The train types, in the groups (and order) the picker and the fleet page offer them in: each group's name (stock.groups.…) and its types. */
const STOCK_GROUPS = [
  ['steam', ['compact', 'full']],
  ['deLong', ['ice2', 'icel', 'taurus']],
  ['deRegional', ['br628', 'flirt', 'lint']],
  ['sbahn', ['s423', 's481']],
  ['ubahn', ['ubahna', 'ubahn']],
  ['austria', ['railjet', 'rjkiss', 'kiss', 'desiro']],
  ['swiss', ['allegra']],
  ['britain', ['class165', 'class180', 'class387', 'class800']],
  ['london', ['tube73']],
  ['tram', ['flexity', 'munichr']],
] as const;
export type LocoKind = (typeof STOCK_GROUPS)[number][1][number];
export const LOCO_KINDS: readonly LocoKind[] = STOCK_GROUPS.flatMap(([, kinds]) => kinds);

/** The train types as a select's option groups (translated now, and again with the page). */
export function stockOptgroups(): HTMLOptGroupElement[] {
  return STOCK_GROUPS.map(([group, kinds]) => {
    const og = document.createElement('optgroup');
    og.dataset.i18nLabel = `stock.groups.${group}`;
    og.label = t(og.dataset.i18nLabel as MessageKey);
    for (const k of kinds) {
      const o = new Option(t(`stock.${k}` as MessageKey), k);
      o.dataset.i18n = `stock.${k}`;
      og.append(o);
    }
    return og;
  });
}
/** Rolling stock: which train type, how many carriages, and how long they are. */
export interface RollingStock {
  loco: LocoKind;
  /** How many, or null for the train type's default (stockCarriages()). */
  carriages: number | null;
  /** Carriage length in metres, or null for the train type's default (stockLength()). */
  length: number | null;
  /** Text in the locomotive / driving trailer emblem (default from .env). */
  emblem: string;
  /** Lettering along the carriages' sides (default from .env). */
  lettering: string;
}
/** Shortest carriage length allowed, for any train. */
export const MIN_LENGTH = 8;
export const DEFAULT_EMBLEM = import.meta.env.VITE_LOCO_EMBLEM ?? '';
export const DEFAULT_LETTERING = import.meta.env.VITE_CARRIAGE_LETTERING ?? '';
/** Rolling stock from URL parameters (?train= &carriages= &length= &logo= &lettering=), with defaults. */
export function parseStock(search: string): RollingStock {
  const q = new URLSearchParams(search);
  const v = q.get('train');
  return {
    loco: LOCO_KINDS.find((k) => k === v) ?? 'compact',
    carriages: Number(q.get('carriages')) ? THREE.MathUtils.clamp(Math.round(Number(q.get('carriages'))), 1, 12) : null,
    length: Number(q.get('length')) ? THREE.MathUtils.clamp(Number(q.get('length')), MIN_LENGTH, 30) : null,
    emblem: (q.get('logo') ?? DEFAULT_EMBLEM).trim(),
    lettering: (q.get('lettering') ?? DEFAULT_LETTERING).trim(),
  };
}
export let stock = parseStock(location.search);
export function setStock(v: typeof stock): void {
  stock = v;
}
