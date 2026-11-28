import * as THREE from 'three';

const LOCO_KINDS = ['compact', 'full', 'taurus', 'railjet', 's423', 'flirt', 'lint', 'desiro', 'kiss', 'rjkiss', 'allegra', 'ubahn', 'ubahna', 'tube73', 's481', 'ice2', 'icel'] as const;
export type LocoKind = (typeof LOCO_KINDS)[number];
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
