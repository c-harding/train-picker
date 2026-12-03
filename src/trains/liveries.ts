import type { CoachLivery, LocoLivery, RailjetBands } from './types';
import { BODY_BOTTOM } from './kit/parts';
import { CARRIAGE_EAVES } from './kit/carriage';

/** London Underground's corporate blue: the 1973 stock's skirt, and its station signs. */
export const LU_BLUE = 0x10279c;
/** DB traffic red. */
export const DB_RED = 0xec0016;
/** BRB FLIRT livery: light grey body, blue window band and roof curves, yellow doors. */
export const BRB = { grey: 0xc3c8cc, blue: 0x1f4e9c, yellow: 0xf2cf1d };
/** The 423's dark grey (its stripes and roof stripe; also the LINT's roof). */
export const DARK_GREY = 0x4a4f55;
/** The ICEs' grey lettering. */
export const ICE_LETTERS = 0xb4b9bf;

/** Lighter glass for windows set in a black band, so the panes still show against it. */
export const BAND_GLASS = 0x5f7678;
export const RJ = { red: 0xa4343a, bright: 0xc8102e, anthracite: 0x2b2d30, silver: 0xbfc3c7, lettering: 0xd9dcdf };

/** The coaches' floor height. */
export const COACH_FLOOR = 1.722;
const COACH_GLASS = 0x22302f;
const DB_BELTLINE = 2.829;
/** DB ocean blue / beige, as on the classic 1970s–80s coaches, which have step wells below their doors. */
export const DB_COACHES: CoachLivery = {
  lower: 0x1f3d6e, band: 0xe6dcbc, stripe: 0xf3ecd2, red: 0xf3ecd2, under: 0x2a2d31,
  roof: 0x8a949c, bodyLower: 0x1f3d6e, endDoor: 0x14294a, letters: 0xf3ecd2, glass: COACH_GLASS,
  stepWells: true,
  windowBand: [DB_BELTLINE, CARRIAGE_EAVES],
  line: { y: COACH_FLOOR + 0.267, h: 0.062 },
  windows: { gap: 0.246, pitch: 1.148, h: 0.779, y: DB_BELTLINE + 0.595 },
  letterY: (COACH_FLOOR + 0.297 + DB_BELTLINE) / 2,
};
/** The EC and Railjet coaches' grey window band, the windows centred in it, and their bottom stripe. */
const EC_BAND: [number, number] = [COACH_FLOOR + 1.0, COACH_FLOOR + 2.04];
const EC_SIDES = {
  windowBand: EC_BAND,
  line: { y: BODY_BOTTOM + 0.1, h: 0.2 },
  windows: { gap: 0.65, pitch: 1.75, h: 0.9, y: (EC_BAND[0] + EC_BAND[1]) / 2 },
};
/** The modern EC coaches: light grey lower body, mid grey band, white stripe, red roof, dark grey underframe. */
export const EC_COACHES: CoachLivery = {
  lower: 0xc9cdd0, band: 0x858b90, stripe: 0xf2f3f4, red: DB_RED, under: 0x3a3d41, roof: DB_RED, bodyLower: 0xc9cdd0,
  skirt: 0x3a3d41, endDoor: DB_RED, letters: DB_RED, glass: COACH_GLASS,
  ...EC_SIDES,
  letterY: (BODY_BOTTOM + 0.2 + EC_BAND[0]) / 2,
};
/** The Taurus in DB traffic red. */
export const DB_LOCO: LocoLivery = { body: DB_RED, dark: 0x3d4246 };

/**
 * The Railjet's bright red stripe runs along the whole train at one height: centred
 * on the bottom edge of the coaches' black window surround (window bottoms at floor
 * 1.722 m + 1.07 m, surround 0.06 m below), and carried on along the locomotive.
 */
export const RJ_WINDOW_MARGIN = 0.06;
export const RJ_STRIPE_Y = COACH_FLOOR + 1.07 - RJ_WINDOW_MARGIN;
export const RJ_STRIPE_H = 0.3;
const RJ_BANDS: RailjetBands = { stripe: RJ.bright, below: RJ.anthracite, roofStripe: RJ.anthracite };
/** The Railjet coaches: dark red body, anthracite below and on the roof's stripe, silver skirt panels. */
export const RJ_COACHES: CoachLivery = {
  lower: RJ.red, band: RJ.red, stripe: RJ.bright, red: RJ.anthracite, under: RJ.anthracite,
  roof: RJ.red, bodyLower: RJ.anthracite, skirt: RJ.silver, endDoor: RJ.red, letters: RJ.lettering, glass: BAND_GLASS, doorSkirt: RJ.silver,
  midSkirt: true, shortCoupled: true, bands: RJ_BANDS,
  ...EC_SIDES,
  letterY: (BODY_BOTTOM + (RJ_STRIPE_Y - RJ_STRIPE_H / 2)) / 2,
};
export const RJ_LOCO: LocoLivery = { body: RJ.red, dark: RJ.anthracite, sideGlass: BAND_GLASS, skirt: RJ.silver, bands: RJ_BANDS };
