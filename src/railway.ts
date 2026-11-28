/** Standard track gauge, in metres (the distance between the rails). */
export const STANDARD_GAUGE = 1.435;
/** Height of the rails' centre line above the ground, and the rails' height (their top is where the wheels run). */
export const RAIL_Y = 0.349;
export const RAIL_H = 0.185;
/** Top of the rails, where the wheels run (real heights like platforms are measured from here). */
export const RAIL_TOP = RAIL_Y + RAIL_H / 2;
/** Contact wire height: the standard 5.5 m above the rails. */
export const CONTACT_WIRE_Y = RAIL_TOP + 5.5;
/** How far round the track bends inside the tunnel, back under the hill towards the layout. */
export const TUNNEL_BEND = Math.PI;
/** The tunnel portal's wall: how thick (the mouth that far out from where the bend starts). */
export const WALL_DEPTH = 2.05;
/** How far the contact wire zigzags either side of the track's centre (at the supports). */
export const STAGGER = 0.4;
/** Third rail: centre out from the track's centre, its underside (where the shoes run) and its size. */
export const THIRD_RAIL = { off: 1.45, bottom: RAIL_TOP + 0.05, h: 0.09, w: 0.07 };
/**
 * London's four rails (contact on top, both bare on insulators): the positive rail beside the track,
 * its centre out from the track's centre, its top above the running rails', its height and width;
 * and the negative rail in the track's middle, a little lower. (Unverified: 16 in out, 3 in and
 * 1.5 in up.)
 */
export const POSITIVE_RAIL = { off: STANDARD_GAUGE / 2 + 0.406, top: RAIL_TOP + 0.076, h: 0.1, w: 0.07 };
export const CENTRE_RAIL = { top: RAIL_TOP + 0.038, h: 0.1, w: 0.07 };
/** Rail width: the cross-section is a rectangle twice as tall as it is wide. */
export const RAIL_W = 0.092;
/** The clear gap a wheel's flange runs in, beside each running rail on its track's inner side. */
export const FLANGEWAY = 0.05;
