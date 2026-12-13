import * as THREE from 'three';
import { TUNNEL_BEND, WALL_DEPTH } from './railway';
import { GROUND_Y } from './layout';
import { bisect } from './util';

// Ground: flat around the ring, rising in an S-curve into a hill off to the
// left. The lead-in runs through a cutting in the slope and into a tunnel.

const HILL_HEIGHT = 15;
const HILL_RUN = 72; // horizontal distance over which the hill rises
/** Ground height at the tunnel mouth (above the arch, so the portal sits in the slope). */
const PORTAL_GROUND = 7.585;
const CUT_FLOOR_HALF = 3.28; // flat floor either side of the track centre line
const CUT_SLOPE = 1.4; // rise per unit across the cutting sides
const CUT_ROUND = 2; // how far (in height) the cutting's top edge is rounded off

/** Height of the arch's straight sides (by default): high enough that the arch clears the roof near the train's sides, and an overhead wire. */
const ARCH_SPRING_DEFAULT = 4.408;

/**
 * Brightness inside the tunnel, by distance in from the portal's front face. Shadows only
 * block the sun, not the sky light, so the dark is painted on, starting as dim as the archway.
 */
const tunnelShade = (depthFromPortal: number) => 0.06 + 0.5 * Math.max(0, 1 - depthFromPortal / SHADE_DEPTH);
/** How far in from the portal the tunnel reaches its darkest. */
const SHADE_DEPTH = 10.25;
/**
 * Brightness of the track round the bore's curve, by distance along it: lit as outside where it
 * starts (the track through the portal wall is lit), fading to the lining's dark by SHADE_DEPTH.
 */
export const trackShade = (along: number) =>
  tunnelShade(WALL_DEPTH + along) + (1 - tunnelShade(WALL_DEPTH)) * Math.max(0, 1 - along / (SHADE_DEPTH - WALL_DEPTH));

/** The tunnel mouth's middle (set by makeTerrain), as a shader uniform. */
const tunnelMouth = { value: new THREE.Vector3() };

/**
 * The train's lamps as they light the tunnel (set each frame: see trainLamps.ts): the headlights'
 * beam ahead of its front, the tail lamps' red glow behind its back. Each from a point, along a
 * direction, within a cone (the cosines of its edge and of where it's full), its colour (its
 * strength in it), fading with distance past `range`.
 */
export const trainLamps = {
  lampPos: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  lampDir: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0)] },
  lampColor: { value: [new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0)] },
  lampCone: { value: [new THREE.Vector2(0.9, 0.97), new THREE.Vector2(0.2, 0.7)] },
  lampRange: { value: [15, 3] },
};
const LAMP_UNIFORMS = `
uniform vec3 lampPos[2];
uniform vec3 lampDir[2];
uniform vec3 lampColor[2];
uniform vec2 lampCone[2];
uniform float lampRange[2];
varying vec3 vLampWorld;`;
/** The lamps' light on a point, of the colour it has unshaded (lampAlbedo), seen face on or not (its facet's normal from the screen). */
const LAMP_LIGHT = `
{
  vec3 lampN = normalize(cross(dFdx(vLampWorld), dFdy(vLampWorld)));
  for (int i = 0; i < 2; i++) {
    vec3 toPoint = vLampWorld - lampPos[i];
    float d = length(toPoint);
    vec3 l = toPoint / max(d, 1e-4);
    float cone = smoothstep(lampCone[i].x, lampCone[i].y, dot(l, lampDir[i]));
    float r = lampRange[i];
    float fall = (1.0 - smoothstep(4.0 * r, 6.0 * r, d)) / (1.0 + d * d / (r * r));
    outgoingLight += lampAlbedo * lampColor[i] * cone * fall * abs(dot(lampN, l));
  }
}
`;

/**
 * Fog for things inside the tunnel: as thick as at the mouth, no thicker with depth. Fog is daylit
 * air between the eye and what it sees; in the tunnel there's no daylight in the air to add. And
 * the train's lamps lighting them (see trainLamps): the colour they're painted darker with depth
 * stands for the daylight reaching in, which the lamps add to, lighting their own colour.
 */
export function tunnelFog<T extends THREE.Material>(m: T): T {
  const before = m.onBeforeCompile.bind(m);
  const key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.tunnelMouth = tunnelMouth;
    Object.assign(shader.uniforms, trainLamps);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLampWorld;`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 lampWorld = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          lampWorld = instanceMatrix * lampWorld;
        #endif
        vLampWorld = (modelMatrix * lampWorld).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 tunnelMouth;${LAMP_UNIFORMS}`)
      .replace('#include <color_fragment>', 'vec3 lampAlbedo = diffuseColor.rgb;\n#include <color_fragment>')
      .replace('#include <opaque_fragment>', `${LAMP_LIGHT}#include <opaque_fragment>`)
      .replace('#include <fog_fragment>', THREE.ShaderChunk.fog_fragment.replaceAll('vFogDepth', 'min(vFogDepth, distance(cameraPosition, tunnelMouth))'));
  };
  m.customProgramCacheKey = () => `${key()}-tunnel-fog`;
  return m;
}

export interface Terrain {
  /** Ground height at (x, z). */
  height: (x: number, z: number) => number;
  /** x of the tunnel portal's outer face. */
  portalX: number;
  /** x of the back of the portal wall, where the bore starts to curve. */
  curveStartX: number;
  /** Height of the bore's roof, by distance across from its middle. */
  roof: (across: number) => number;
  /** The hill's smooth rise at x, ignoring the cutting and the portal wall's step (for the camera's focus). */
  rise: (x: number) => number;
  group: THREE.Group;
}

/** Smootherstep: an S-curve from 0 to 1 with flat ends. */
const smoother = (u: number) => {
  const t = Math.min(1, Math.max(0, u));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/**
 * How far beyond a point on the ground the hill must start for every sight line rising from it
 * at `deg` above the horizontal, or steeper, to pass over it: where it rises fastest against such
 * a line (beyond its top, flat, the line only climbs further).
 */
export function hillClearance(deg: number): number {
  const slope = Math.tan(THREE.MathUtils.degToRad(deg));
  let most = 0;
  for (let i = 1; i <= 100; i++) most = Math.max(most, (HILL_HEIGHT * smoother(i / 100)) / slope - (i / 100) * HILL_RUN);
  return most;
}

/**
 * @param trackZ z of the lead-in's centre line
 * @param slopeStart x where the ground starts to rise (the hill is to the left of it)
 */
export function makeTerrain(
  trackZ: number,
  slopeStart: number,
  material: THREE.Material,
  /**
   * Half-width of the tunnel's opening and bore: the bed's reach on the curve, so the bore is
   * exactly as wide as the bed there (and the bed narrowing outside the portal stays within it).
   */
  archHalfW: number,
  /**
   * Radius of the bore's curve. Behind the portal wall it bends TUNNEL_BEND (towards +z,
   * left as you go in), so you can't see to the end from outside.
   */
  curveR: number,
  /** Width of the (square) ground; it grows with the layout so its edge stays in the fog. */
  groundSize = 656,
  /** Width the ground reaches out to, if more than groundSize (0: just that). */
  outerSize = 0,
  /** How much wider the cutting's floor is either side (half the distance between two tracks). */
  floorWiden = 0,
  /**
   * (a tube) The arch's straight sides' height, if lower than the usual (no overhead wire to clear);
   * and with two tracks, a bore of this half-width round each (twin tunnels), not one round both.
   */
  tube: { spring: number; twin: number | null } | null = null,
): Terrain {
  const floorHalf = CUT_FLOOR_HALF + floorWiden;
  const ARCH_SPRING = tube?.spring ?? ARCH_SPRING_DEFAULT;
  /** The bores: each one's middle across from trackZ, half-width and rise (an arch, semicircular or flattened). */
  const bores = tube?.twin
    ? [-floorWiden, floorWiden].map((at) => ({ at, w: tube.twin!, rise: tube.twin! }))
    : [
        {
          at: 0,
          w: archHalfW,
          // Wide enough for one track the arch is a semicircle; wider, it flattens to an ellipse that
          // leaves each track (floorWiden either side of the middle) the headroom of one track alone.
          rise: (archHalfW - floorWiden) / Math.sqrt(1 - (floorWiden / archHalfW) ** 2),
        },
      ];
  /** A bore's arch's rise at half-width w (a band round it keeps its thickness). */
  const riseAt = (b: (typeof bores)[number], w: number) => b.rise + w - b.w;
  const roof = (across: number) => {
    const b = bores.reduce((p, q) => (Math.abs(across - q.at) < Math.abs(across - p.at) ? q : p));
    return ARCH_SPRING + b.rise * Math.sqrt(Math.max(0, 1 - ((across - b.at) / b.w) ** 2));
  };
  const hill = (x: number) => (x >= slopeStart ? 0 : HILL_HEIGHT * smoother((slopeStart - x) / HILL_RUN));

  // Portal where the hillside reaches PORTAL_GROUND
  const [lo, hi] = bisect(slopeStart - HILL_RUN, slopeStart, (x) => hill(x) > PORTAL_GROUND, 40);
  const portalX = (lo + hi) / 2;
  tunnelMouth.value.set(portalX, GROUND_Y + ARCH_SPRING / 2, trackZ);

  // The cutting runs through the portal wall and ends just behind it, where the ground
  // steps up to the hillside out of sight.
  const cutEnd = portalX - WALL_DEPTH + 0.041;
  /** Margin behind the portal wall that it must hide; also pads the hole for the bore. */
  const cell = 1.367;

  const height = (x: number, z: number) => {
    const h = hill(x);
    if (h === 0 || x < cutEnd) return h;
    const across = Math.abs(z - trackZ);
    // The cutting's sides meet the hillside in a rounded edge (a sharp crease would cut across
    // the grid in steps)
    const cut = Math.max(0, (across - floorHalf) * CUT_SLOPE);
    const k = Math.max(0, 1 - Math.abs(h - cut) / CUT_ROUND);
    return Math.max(0, Math.min(h, cut) - (k * k * CUT_ROUND) / 4);
  };

  const group = new THREE.Group();

  // Ground mesh: grid lines only where the shape needs them, so a few thousand vertices
  // however big the layout. Height varies only along x except in the cutting: lines across
  // every 0.5 m over the slope and at the step; lines along only in the cutting and the bore's hole.
  const half = Math.max(outerSize, groundSize) / 2;
  const boreHalf = archHalfW + cell * 1.5;
  const xSet = new Set<number>([-half, half, cutEnd - 0.01, cutEnd]);
  for (let x = slopeStart - HILL_RUN; x <= slopeStart; x += 0.5) xSet.add(x);
  xSet.add(slopeStart);
  const cutHalf = floorHalf + HILL_HEIGHT / CUT_SLOPE + 1;
  const zSet = new Set<number>([-half, half, trackZ - boreHalf, trackZ + boreHalf]);
  for (let z = -cutHalf; z <= cutHalf; z += 0.5) zSet.add(trackZ + z);
  const xs = [...xSet].filter((x) => x >= -half && x <= half).sort((a, b) => a - b);
  const zs = [...zSet].filter((z) => z >= -half && z <= half).sort((a, b) => a - b);
  const NX = xs.length;
  const verts: number[] = [];
  for (const z of zs) for (const x of xs) verts.push(x, height(x, z), z);
  const kept: number[] = [];
  for (let j = 0; j < zs.length - 1; j++) {
    for (let i = 0; i < NX - 1; i++) {
      // The hole where the bore meets the hillside: the step's row, across the bore
      const inStep = xs[i] < cutEnd && xs[i + 1] >= cutEnd;
      const inBore = Math.abs(zs[j] - trackZ) <= boreHalf && Math.abs(zs[j + 1] - trackZ) <= boreHalf;
      if (inStep && inBore) continue;
      const a = j * NX + i;
      kept.push(a, a + NX, a + 1, a + NX, a + NX + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(kept);
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, material);
  ground.receiveShadow = true;
  ground.castShadow = true; // so the hill darkens the inside of the tunnel
  group.add(ground);

  // Portal: a stone wall across the end of the cutting with an arched opening
  // High enough to hide the step to the hillside, which can sit up to a cell behind the wall
  const wallTop = hill(cutEnd - cell) + 0.82;
  const wallHalfW = floorHalf + wallTop / CUT_SLOPE + 0.82;

  /**
   * A band following the arch between half-widths w0 and w1, open at the bottom:
   * no floor face to fight with the ground or ballast.
   */
  const archBand = (b: (typeof bores)[number], w0: number, w1: number) => {
    const sh = new THREE.Shape();
    sh.moveTo(b.at - w1, 0);
    sh.lineTo(b.at - w1, ARCH_SPRING);
    sh.absellipse(b.at, ARCH_SPRING, w1, riseAt(b, w1), Math.PI, 0, true);
    sh.lineTo(b.at + w1, 0);
    sh.lineTo(b.at + w0, 0);
    sh.lineTo(b.at + w0, ARCH_SPRING);
    sh.absellipse(b.at, ARCH_SPRING, w0, riseAt(b, w0), 0, Math.PI, false);
    sh.lineTo(b.at - w0, 0);
    sh.closePath();
    return sh;
  };

  // (across the bottom from one side, up and over each opening in turn, to the other side and back along the top)
  const wallShape = new THREE.Shape();
  wallShape.moveTo(-wallHalfW, 0);
  for (const b of bores) {
    wallShape.lineTo(b.at - b.w, 0);
    wallShape.lineTo(b.at - b.w, ARCH_SPRING);
    wallShape.absellipse(b.at, ARCH_SPRING, b.w, b.rise, Math.PI, 0, true);
    wallShape.lineTo(b.at + b.w, 0);
  }
  wallShape.lineTo(wallHalfW, 0);
  wallShape.lineTo(wallHalfW, wallTop);
  wallShape.lineTo(-wallHalfW, wallTop);
  wallShape.closePath();

  // Shape is drawn in (across, up); turn it so "across" runs along z and the
  // extrusion runs along -x, into the hill.
  // rotateY(-90°) maps (across, up, depth) to (-depth, up, across), so the
  // extrusion ends up spanning [x - depth, x].
  const toPortal = (g: THREE.BufferGeometry, x: number) => g.rotateY(-Math.PI / 2).translate(x, 0, trackZ);

  const stone = new THREE.MeshStandardMaterial({ color: 0x8d8a83, roughness: 0.95 });
  const wallGeo = toPortal(new THREE.ExtrudeGeometry(wallShape, { depth: WALL_DEPTH, bevelEnabled: false }), portalX);
  const wall = new THREE.Mesh(wallGeo, stone);
  wall.castShadow = true;
  wall.receiveShadow = true;
  group.add(wall);

  // A darker ring of arch stones standing slightly proud of the wall
  // (twin bores: as wide as the pier between them leaves room for, both the same)
  const ringW = tube?.twin ? Math.min(0.718, floorWiden - tube.twin) : 0.718;
  for (const b of bores) {
    const ringGeo = toPortal(new THREE.ExtrudeGeometry(archBand(b, b.w, b.w + ringW), { depth: 0.246, bevelEnabled: false }), portalX + 0.246);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshStandardMaterial({ color: 0x6f6b64, roughness: 0.9 }));
    ring.castShadow = true;
    group.add(ring);
  }

  // Coping along the top of the wall
  const coping = new THREE.Mesh(
    new THREE.BoxGeometry(WALL_DEPTH + 0.513, 0.41, wallHalfW * 2 + 0.513),
    new THREE.MeshStandardMaterial({ color: 0x6f6b64, roughness: 0.9 }),
  );
  coping.position.set(portalX - WALL_DEPTH / 2, wallTop + 0.205, trackZ);
  coping.castShadow = true;
  group.add(coping);

  // The bore: a stone-lined arch that curves TUNNEL_BEND behind the wall, swept along the
  // track's arc. Only the inside surface is built (the outside is buried in the
  // hill). It darkens with depth, and a black wall closes it off round the bend.
  const curveStartX = portalX - WALL_DEPTH;
  const cx = curveStartX;
  const cz = trackZ + curveR;
  const ARC_STEPS = 16;
  // Closed profile: up one side, over the arch, down the other side and back across
  // the floor. The floor spans the whole bore (wider than the ballast on the curve),
  // just above ground level so it doesn't fight the cutting floor at the mouth.
  const FLOOR_Y = 0.021;
  const profileAt = (b: (typeof bores)[number], w: number): [number, number][] => {
    const pts: [number, number][] = [[b.at - w, FLOOR_Y]];
    for (let i = 0; i <= ARC_STEPS; i++) {
      const t = Math.PI - (i / ARC_STEPS) * Math.PI;
      pts.push([b.at + w * Math.cos(t), ARCH_SPRING + riseAt(b, w) * Math.sin(t)]);
    }
    pts.push([b.at + w, FLOOR_Y]);
    pts.push([b.at - w, FLOOR_Y]); // floor
    return pts;
  };
  for (const b of bores) {
    // Just inside the archway, so the unlit lining covers the wall's reveal faces
    const boreW = b.w - 0.021;

    // Sections run from the portal's front face: straight through the wall, then round the curve.
    const arcLen = TUNNEL_BEND * curveR;
    const total = WALL_DEPTH + arcLen;
    const sections = Math.max(8, Math.ceil(total / 0.615));
    const positions: number[] = [];
    const colors: number[] = [];
    const boreIndex: number[] = [];
    for (let j = 0; j <= sections; j++) {
      const d = (j / sections) * total; // distance in from the portal face
      const light = tunnelShade(d);
      const phi = -Math.PI / 2 - (Math.max(0, d - WALL_DEPTH) / arcLen) * TUNNEL_BEND;
      const ux = Math.cos(phi);
      const uz = Math.sin(phi);
      const ox = d < WALL_DEPTH ? WALL_DEPTH - d : 0; // still within the wall: shift back along the straight
      const profile = profileAt(b, boreW);
      for (const [out, y] of profile) {
        positions.push(cx + ox + (curveR + out) * ux, y, cz + (curveR + out) * uz);
        colors.push(light, light, light);
      }
    }
    const P = ARC_STEPS + 4;
    for (let j = 0; j < sections; j++) {
      for (let i = 0; i < P - 1; i++) {
        const a = j * P + i;
        const b = a + 1;
        const c = a + P;
        const d = c + 1;
        boreIndex.push(a, c, b, b, c, d);
      }
    }
    const boreGeo = new THREE.BufferGeometry();
    boreGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    boreGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    boreGeo.setIndex(boreIndex);
    boreGeo.computeVertexNormals();
    // Unlit: the shading is entirely the depth fade, so no sunlight or shadow edges inside.
    const bore = new THREE.Mesh(
      boreGeo,
      tunnelFog(new THREE.MeshBasicMaterial({ color: 0x6b6760, vertexColors: true, side: THREE.DoubleSide })),
    );
    group.add(bore);

    // Black end wall, square to the track at the end of the bend
    const endPhi = -Math.PI / 2 - TUNNEL_BEND;
    const across = new THREE.Vector3(Math.cos(endPhi), 0, Math.sin(endPhi));
    const ahead = new THREE.Vector3(Math.sin(endPhi), 0, -Math.cos(endPhi));
    const endShape = new THREE.Shape(profileAt(b, boreW).map(([u, v]) => new THREE.Vector2(u, v)));
    const endGeo = new THREE.ShapeGeometry(endShape).applyMatrix4(
      new THREE.Matrix4()
        .makeBasis(across, new THREE.Vector3(0, 1, 0), ahead)
        .setPosition(cx + curveR * Math.cos(endPhi), 0, cz + curveR * Math.sin(endPhi)),
    );
    group.add(new THREE.Mesh(endGeo, tunnelFog(new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide }))));
  }

  // (built from its own level, then stood at the ground's: see GROUND_Y; its heights given as they end up)
  group.position.y = GROUND_Y;
  return { height: (x, z) => GROUND_Y + height(x, z), portalX, curveStartX, roof: (across) => GROUND_Y + roof(across), rise: (x) => GROUND_Y + hill(x), group };
}
