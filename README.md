# Train picker

A 3D team picker: a model train drives round a ring of stations, one per person, and
stops at a randomly chosen one. Built with [three.js](https://threejs.org) and
TypeScript, bundled with Vite.

Live at **https://picker.charding.dev** · fleet overview at **https://picker.charding.dev/fleet/**

## Using it

- **Pick someone** (or press <kbd>Space</kbd>): the train sets off, does a lap or two and
  pulls in at the chosen person's station. Double-tap <kbd>Tab</kbd> to skip the animation.
- **People**: one name per line. Add line pills in brackets, e.g. `Anna [S1] [TIF]`.
  A name ending in a **space** gets a station but is never picked.
  “Skip people already picked” takes each person out once chosen; “Reset picks” brings
  them back. “Your name” labels the home station by the tunnel (hidden until set).
- **Rolling stock**: the train type, number of carriages (1–12) and carriage length
  (8–30 m; blank for the type's real length).
- **Branding**: the logo and the lettering on the carriages.
- **Environment**: weather (sunny, snow, rain, dusk) and the camera view:
  - *Aerial*: the overview, flying in to a close-up on arrival.
  - *Platform*: down on the chosen station's platform to watch the train arrive.
  - *Driver*: in the cab, leaning out of the window at the platform.
- **Record a clip** saves a video of a whole run.
- **Points**: click a point motor (the grey box beside the switch) to throw it while the train
  stands; the next trips run that way.
- **Driving**: <kbd>G</kbd> opens the driver's controls, then steps the lever to more power,
  <kbd>B</kbd> to more braking (<kbd>Shift</kbd> two notches, <kbd>Alt</kbd> half); after <kbd>G</kbd>
  or <kbd>B</kbd>, <kbd>1</kbd>–<kbd>4</kbd> go straight to that power or brake notch; <kbd>0</kbd>
  coasts, <kbd>N</kbd> is the emergency brake, and in the driver's view
  <kbd>↑</kbd>/<kbd>↓</kbd> step the lever. <kbd>X</kbd> changes direction when standing, with a cab
  at the other end. Driving into the tunnel brings the train back at the start; picking someone
  ends driving.
- <kbd>?</kbd> lists every keyboard shortcut (moving the camera, picking, skipping, driving).

On a phone the panel folds away (the ▸ button), and folds itself when you pick.

### Trains

| Type | Notes |
| --- | --- |
| Toy steam / Steam (DB class 64) | Tank locomotive (shortened, or full size) with classic coaches |
| Taurus (class 182) | DB electric locomotive with EC coaches |
| ÖBB Railjet | Taurus locomotive, Railjet coaches and driving trailer |
| S-Bahn class 423 | Articulated EMU, units of 3–4 cars |
| BRB FLIRT 3 | Articulated EMU, units of 3–6 cars |
| BRB LINT | Diesel railcars, in pairs |
| ÖBB Desiro ML | EMU, each car on its own bogies |
| ÖBB Cityjet KISS | Double-deck EMU |
| ÖBB Railjet KISS | The KISS in Railjet colours |
| RhB Allegra | Metre-gauge articulated EMU (the track narrows to suit) |
| Munich U-Bahn C2 | Walk-through metro set of up to 6 cars, fed from a third rail (no overhead line) |
| Munich U-Bahn A | The original two-car units, also third rail |
| Berlin S-Bahn 481 | Articulated two-car units, third rail |
| DB ICE 2 | Power car, intermediate cars and driving trailer; above 7, two half-trains coupled, each led by its power car |
| DB ICE L | Talgo locomotive, low-floor Talgo cars and driving trailer; a single car combines both ends |
| DB Class 628 | Diesel units of one or two cars, coupled buffer to buffer |
| London Underground 1973 Stock | Tube stock on conductor rails, keeping left |
| Innsbruck Flexity tram | Metre-gauge low-floor tram, stopping at tram stops |
| Munich R2.2 tram | Low-floor tram on grass track |
| Class 165 Networker Turbo | GWR diesel units of two or three cars, keeping left |
| Class 387 Electrostar | GWR electric units of up to four cars |
| Class 180 Adelante | Diesel units, keeping left |
| Class 800 IET | GWR units of up to nine cars; beyond that, two coupled |

The fleet page (`/fleet/`) shows every type side-on at any carriage count and length.

### URL parameters

Everything set in the panel is kept in the address, so a link reproduces it:

| Parameter | Meaning |
| --- | --- |
| `names` | The people, newline- or comma-separated |
| `me` | Your name (the home station) |
| `train` | `compact`, `full`, `taurus`, `railjet`, `s423`, `flirt`, `br628`, `lint`, `desiro`, `kiss`, `rjkiss`, `allegra`, `flexity`, `munichr`, `ubahn`, `ubahna`, `tube73`, `s481`, `ice2`, `icel`, `class165`, `class387`, `class180`, `class800` |
| `carriages` | 1–12 |
| `length` | Carriage length in metres (8–30) |
| `logo`, `lettering` | Branding text |
| `weather` | `clear`, `snow`, `rain`, `dusk` |
| `view` | `aerial`, `platform`, `driver` |
| `lang` | `en`, `de` |

Not in the panel:

| Parameter | Meaning |
| --- | --- |
| `tracks=2` | A second track outside the train's, all the way round and into the tunnel |
| `stations=straight` | The stations on straights: a rounded polygon instead of a circle |
| `reverse` | The whole picture mirrored front to back |

## Development

```sh
yarn install
yarn dev        # http://localhost:5173 (and /fleet/)
yarn build      # type-check and build to dist/
```

### Debugging (dev server only)

With `debug` in the address the panel gains a Debug section: the flags as checkboxes, and a
readout of the train's place, its stop and the camera, as a query string that reproduces the view.

| Parameter | Meaning |
| --- | --- |
| `debug` | Flags, `+`-separated: `red-rail` (the room the flanges need beside each rail), `no-ballast` (beds hidden), `no-trees` (no forest: quicker to load), `points` (point motors coloured: grey at rest, amber thrown, red locked), `reach` (each track's reach round the loop: red the train's, blue the outer) |
| `pos` | The train's middle: `ring,track,at,n` (at, of n + 1, round the ring), `lead,track,b` (b along the lead-in) or `piece,id,u` (0–1 along a piece of track); then `rev` (facing against the track), `off` (off the usual path), `back` (driven from the back) |
| `stop` | The station the train is stopped at (its number), its figure picked |
| `camera` | Aerial view (or platform view away from a station): `x,y,z,dx,dy,dz,fov`; driver's view: `yaw,pitch,fov` (degrees from straight ahead); on a platform: `x,y,z,yaw,pitch,fov` |
| `points` | Each switch's route as a digit, in the layout's order (`010`: the second thrown) |
| `still` | For scripted screenshots: the train standing at home, time frozen, a frame drawn only on a change |

The default logo and lettering come from `.env` (`VITE_LOCO_EMBLEM`,
`VITE_CARRIAGE_LETTERING`) and are baked in at build time.

### Layout

- `src/main.ts`: start-up, hot reload, the animation loop and the dev query
- `src/scene.ts`, `camera.ts`, `cameraState.ts`, `orbit.ts`, `firstPerson.ts`, `closeUps.ts`: the
  renderer and the camera views
- `src/weather.ts`, `forest.ts`, `effects.ts`, `tunnelLight.ts`, `trainLamps.ts`: the weather and
  sky, the forest, smoke, and the light in the tunnel (daylight through its mouth, the train's lamps)
  and the fog
- `src/lineNeeds.ts`, `layout.ts`, `loop.ts`, `bodies.ts`: what the line must give the train, the
  ring sized for it, and vehicles as rigid bodies on curves
- `src/network.ts`, `trackLines.ts`, `junction.ts`, `switches.ts`: the track as a network, the
  junction's rails and the points
- `src/track.ts`, `bed.ts`, `sleepers.ts`, `railway.ts`, `railMaterials.ts`, `conductorRails.ts`,
  `catenary.ts`: rails, ballast, sleepers, third rail and overhead line
- `src/world.ts`, `terrain.ts`: building the world; ground, hill, cutting and tunnel
- `src/stations.ts`, `tramStop.ts`, `sign.ts`, `wallLetters.ts`, `materials.ts`, `brands.ts`:
  stations and tram stops, their signs, raised lettering, brick and tile textures
- `src/trip.ts`, `drive.ts`: picking runs and driving by hand
- `src/ui.ts`, `hud.ts`, `names.ts`, `stock.ts`, `recording.ts`, `fleet.ts`, `debug.ts`: the panel,
  people and rolling stock, clips, the `/fleet/` page and the debug flags
- `src/trains/`: the trains, by vehicle
  - `registry.ts`: every train type, as its traction (a locomotive or a multiple unit) and any
    coaches; `types.ts`, `consist.ts`, `needs.ts`: the types, the current train and what it needs
    of the line; `train.ts`, `chain.ts`, `place.ts`: building and placing a train; `brakes.ts`:
    braking and grip; `liveries.ts`: colours shared between vehicles
  - `kit/`: shared parts (noses, buffers, pantographs, wheels, lettering and dot-matrix displays,
    metro and tram bodies)
  - `locos/`: the steam locomotives and the Taurus
  - `coaches/`: the hauled coaches and driving trailers
  - `units/`: one module per multiple unit (and the ICEs)
- `src/i18n.ts`, `src/locales/*.json`: translations (grouped by panel section)
- `vite.config.ts`: serves and builds the `/fleet/` page

See `CODE_STYLE.md` before changing the code.

### Deployment

Pushing to `main` builds the site and publishes it to GitHub Pages
(`.github/workflows/deploy.yml`), served at `picker.charding.dev`.
