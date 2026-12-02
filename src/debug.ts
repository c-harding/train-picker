/** Debug flags (?debug=red-rail+no-ballast): extra views for checking the scene. */
export const DEBUG_FLAGS = {
  'red-rail': 'The space the wheels’ flanges need beside each rail',
  'no-ballast': 'Ballast beds hidden, to see what lies on them',
  'no-trees': 'No forest (quicker to load)',
  points: 'Point motors coloured: grey at rest, amber thrown, red locked',
  reach: 'Each track’s reach round the loop (how far its trains’ bodies stand out, without the margin): red the train’s track, blue the outer one',
};

const params = new URLSearchParams(location.search);
export const DEBUG = new Set(
  (params.get('debug') ?? '').split(' ').filter(Boolean), // ('+' in a query reads as a space)
);

/** (dev, with debug in the URL) The panel's debug section shows the flags as checkboxes. */
export const DEBUG_PANEL = import.meta.env.DEV && params.has('debug');
