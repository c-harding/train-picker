import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Daylight in the tunnel. The sky light (the hemisphere light) and the sun reach every lit surface
// equally, the tunnel's inside too; here, in every lit material's shader, a point inside the bore
// gets only what comes in through the mouth:
// - the sky's: as much as the part of the mouth it can see covers of its view (round the bend, the
//   inner wall hides the mouth's inner side, then all of it), facing it or not (the mouth's
//   projected solid angle, Lambert's polygon formula), of the colour the sky light has that way;
// - the sun's: only if the line to the sun leaves through that part of the mouth.
// What's outside the mouth is taken as the open sky and ground the hemisphere light stands for;
// light bounced off the tunnel's walls is left out.
// And fog: daylit air between the eye and what it sees, so only along the part of the line of
// sight outside the tunnel (none in it lit by daylight to add).
// ---------------------------------------------------------------------------

/**
 * The tunnel as the shaders see it (set by setTunnel):
 * - tunFrame: the mouth's x, the curve's start x (its centre's x too), its centre's z, the track's radius round it
 * - tunMisc: the lead-in's z, the ground's height, the angle round the centre where the bend ends, how many bores
 * - tunBore[k]: a bore's middle (outwards from the track, as a radius is), half-width, its arch's spring and rise
 */
const uniforms = {
  tunFrame: { value: new THREE.Vector4() },
  tunMisc: { value: new THREE.Vector4() },
  tunBore: { value: [new THREE.Vector4(), new THREE.Vector4()] },
  // (not the tunnel's: the fog's glow towards a low sun, as the horizon has it behind; see setFogGlow)
  fogGlow: { value: new THREE.Vector4() },
  fogSunGlow: { value: new THREE.Vector4() },
  fogSunFlat: { value: new THREE.Vector2(1, 0) },
  // (how widely the sun's light spreads, as an angle's tangent: its soft edge through the mouth, see tunSun)
  tunSunSpread: { value: 0.01 },
};

/**
 * How widely the sunlight spreads (radians): the sun's own disc in a clear sky, far wider through
 * cloud. The patch it throws through the tunnel's mouth is as soft-edged as that, the softer the
 * further it falls from the mouth.
 */
export function setSunSpread(radians: number): void {
  uniforms.tunSunSpread.value = Math.tan(radians);
}

/**
 * The fog towards a low sun: as the horizon behind it is, its colour drawn towards `color` by
 * `strength` times the square of the cosine of the angle round from the sun, then towards `sunColor`
 * by `sunStrength` times its 16th power, just round the sun (none: the fog's own colour all round).
 */
export function setFogGlow(g: { color: THREE.Color; strength: number; sunColor: THREE.Color; sunStrength: number; sun: THREE.Vector3 } | null): void {
  if (!g) {
    uniforms.fogGlow.value.w = 0;
    uniforms.fogSunGlow.value.w = 0;
    return;
  }
  // (in sRGB, as three gives the fog's colour: it's mixed in after the colour's turned to sRGB)
  const c = { r: 0, g: 0, b: 0 };
  g.color.getRGB(c, THREE.SRGBColorSpace);
  uniforms.fogGlow.value.set(c.r, c.g, c.b, g.strength);
  g.sunColor.getRGB(c, THREE.SRGBColorSpace);
  uniforms.fogSunGlow.value.set(c.r, c.g, c.b, g.sunStrength);
  uniforms.fogSunFlat.value.set(g.sun.x, g.sun.z).normalize();
}

/** The tunnel's shape, for its daylight (none: no tunnel). */
export function setTunnel(
  t: {
    portalX: number;
    curveStartX: number;
    centreZ: number;
    curveR: number;
    trackZ: number;
    groundY: number;
    bendEnd: number;
    bores: { at: number; w: number; spring: number; rise: number }[];
  } | null,
): void {
  if (!t) {
    uniforms.tunMisc.value.w = 0;
    return;
  }
  uniforms.tunFrame.value.set(t.portalX, t.curveStartX, t.centreZ, t.curveR);
  uniforms.tunMisc.value.set(t.trackZ, t.groundY, t.bendEnd, Math.min(2, t.bores.length));
  t.bores.slice(0, 2).forEach((b, k) => uniforms.tunBore.value[k].set(b.at, b.w, b.spring, b.rise));
}

const PARS = /* glsl */ `
uniform vec4 fogGlow;
uniform vec4 fogSunGlow;
uniform vec2 fogSunFlat;
uniform vec4 tunFrame;
uniform vec4 tunMisc;
uniform float tunSunSpread;
uniform vec4 tunBore[2];
// (the arch's height at u across from its middle)
float tunArch(vec4 b, float u) {
  float t = clamp(u / b.y, -1.0, 1.0);
  return b.z + b.w * sqrt(1.0 - t * t);
}
// Whether P is inside a bore, which, and the part of its mouth P can see, from o0 to o1 across it
// (measured as its middle is: outwards from the track; nothing if o1 <= o0)
struct TunLight { bool inside; vec4 bore; float o0; float o1; };
TunLight tunAt(vec3 P) {
  TunLight T = TunLight(false, vec4(0.0), 0.0, 0.0);
  int count = int(tunMisc.w + 0.5);
  if (count == 0 || P.x >= tunFrame.x) return T;
  float y = P.y - tunMisc.y;
  vec2 C = tunFrame.yz;
  bool curve = P.x < C.x;
  float rho = 0.0;
  float phi = 0.0;
  float o;
  if (curve) {
    vec2 d = P.xz - C;
    rho = length(d);
    phi = atan(d.y, d.x);
    if (phi > 0.0) phi -= 2.0 * PI;
    if (phi < tunMisc.z - 0.01) return T;
    o = rho - tunFrame.w;
  } else o = tunMisc.x - P.z;
  for (int k = 0; k < 2; k++) {
    if (k >= count) break;
    vec4 b = tunBore[k];
    float u = o - b.x;
    if (abs(u) > b.y + 0.05 || y > tunArch(b, u) + 0.05 || y < -1.0) continue;
    T = TunLight(true, b, b.x - b.y, b.x + b.y);
    if (curve) {
      // Round the bend the inner wall hides the mouth's inner side: the line from P touching it
      // (where it's still curved) meets the mouth's plane at the edge of what P sees
      float rin = tunFrame.w + b.x - b.y;
      float phiT = phi + acos(clamp(rin / rho, -1.0, 1.0));
      if (phiT < -0.5 * PI) {
        // (along the wall's tangent there, towards the mouth: from P on the wall, P's own)
        vec2 D = vec2(-sin(phiT), cos(phiT));
        vec2 Tp = C + rin * vec2(cos(phiT), sin(phiT));
        if (D.x <= 1e-4) T.o1 = T.o0;
        else T.o0 = max(T.o0, tunMisc.x - (Tp.y + D.y * (tunFrame.x - Tp.x) / D.x));
      }
    }
    return T;
  }
  return T;
}
// How much of the sky light reaches P on a surface facing N (world space) through the part of
// the mouth it sees, as a share of what the open sky would give (1); dir: the way to it
float tunSky(vec3 P, vec3 N, TunLight T, out vec3 dir) {
  dir = vec3(1.0, 0.0, 0.0);
  if (T.o1 <= T.o0) return 0.0;
  // The part of the mouth seen: across its bottom, then back over the arch
  vec3 V[11];
  float a = T.bore.x;
  V[0] = vec3(tunFrame.x, tunMisc.y, tunMisc.x - T.o0) - P;
  V[1] = vec3(tunFrame.x, tunMisc.y, tunMisc.x - T.o1) - P;
  for (int j = 0; j <= 8; j++) {
    float oj = mix(T.o1, T.o0, float(j) / 8.0);
    V[2 + j] = vec3(tunFrame.x, tunMisc.y + tunArch(T.bore, oj - a), tunMisc.x - oj) - P;
  }
  // Only what's in front of the surface
  vec3 W[12];
  int m = 0;
  for (int i = 0; i < 11; i++) {
    vec3 A = V[i];
    vec3 B = V[(i + 1) % 11];
    float da = dot(A, N);
    float db = dot(B, N);
    if (da > 0.0) W[m++] = A;
    if ((da > 0.0) != (db > 0.0)) W[m++] = A + (B - A) * (da / (da - db));
  }
  if (m < 3) return 0.0;
  // Lambert's formula: the polygon's projected solid angle over pi
  float sum = 0.0;
  vec3 mid = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    if (i >= m) break;
    vec3 p = normalize(W[i]);
    vec3 q = normalize(W[(i + 1) % m]);
    vec3 c = cross(p, q);
    float l = length(c);
    if (l > 1e-6) sum += acos(clamp(dot(p, q), -1.0, 1.0)) * dot(N, c / l);
    mid += p;
  }
  dir = normalize(mid);
  return abs(sum) / (2.0 * PI);
}
// The share of the line of sight from E to P that's outside the tunnel: all of it with neither
// inside; none with both; else up to or from where it crosses the mouth's plane
float tunOutside(vec3 E, vec3 P) {
  bool pin = tunAt(P).inside;
  bool ein = tunAt(E).inside;
  if (pin == ein) return pin ? 0.0 : 1.0;
  float dx = E.x - P.x;
  if (abs(dx) < 1e-4) return 1.0;
  // (from the mouth's plane to whichever end is outside, over the whole line's length along x)
  return clamp(pin ? (E.x - tunFrame.x) / dx : (P.x - tunFrame.x) / -dx, 0.0, 1.0);
}
// How much of the sun (the way L, world space) shines on P through the part of the mouth it sees:
// where its ray leaves the mouth's plane, how far inside the opening's edge, against a soft edge as
// wide as the light's spread over the way there
float tunSun(vec3 P, vec3 L, TunLight T) {
  if (T.o1 <= T.o0 || L.x <= 1e-4) return 0.0;
  vec3 H = P + L * ((tunFrame.x - P.x) / L.x);
  float o = tunMisc.x - H.z;
  float y = H.y - tunMisc.y;
  float inside = min(min(o - T.o0, T.o1 - o), tunArch(T.bore, clamp(o, T.o0, T.o1) - T.bore.x) - y);
  float w = max(1e-3, distance(P, H) * tunSunSpread);
  return smoothstep(-w, w, inside);
}
`;

// (world space from view space: the view matrix's rotation, transposed)
const START = /* glsl */ `
vec3 tunP = cameraPosition + (vec4(geometryPosition, 0.0) * viewMatrix).xyz;
TunLight tunL = tunAt(tunP);
vec3 tunDir = vec3(1.0, 0.0, 0.0);
float tunSkyShare = tunL.inside ? tunSky(tunP, normalize((vec4(geometryNormal, 0.0) * viewMatrix).xyz), tunL, tunDir) : 1.0;
// (the way to the mouth, in view space, as the hemisphere light has its own)
vec3 tunDirView = normalize((viewMatrix * vec4(tunDir, 0.0)).xyz);
`;

const chunks = THREE.ShaderChunk as Record<string, string>;
// (from three's own chunks, kept the first time: a hot reload runs this again, three's left as it was)
const PATCHED = ['common', 'lights_fragment_begin', 'fog_pars_vertex', 'fog_vertex', 'fog_pars_fragment', 'fog_fragment'];
const kept = chunks as unknown as { tunnelLightOriginals?: Record<string, string> };
kept.tunnelLightOriginals ??= Object.fromEntries(PATCHED.map((name) => [name, chunks[name]]));
for (const name of PATCHED) chunks[name] = kept.tunnelLightOriginals[name];
const patch = (name: string, from: string, to: string) => {
  if (!chunks[name].includes(from)) throw new Error(`tunnelLight: ${name} has changed`);
  chunks[name] = chunks[name].replace(from, to);
};
chunks.common += PARS;
patch('lights_fragment_begin', 'vec3 geometryViewDir =', `${START}\nvec3 geometryViewDir =`);
patch(
  'lights_fragment_begin',
  'getDirectionalLightInfo( directionalLight, directLight );',
  'getDirectionalLightInfo( directionalLight, directLight );\n\t\tif ( tunL.inside ) directLight.color *= tunSun( tunP, ( vec4( directLight.direction, 0.0 ) * viewMatrix ).xyz, tunL );',
);
patch(
  'lights_fragment_begin',
  'irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );',
  'irradiance += tunL.inside ? getHemisphereLightIrradiance( hemisphereLights[ i ], tunDirView ) * tunSkyShare : getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );',
);

// Fog: the share of the line of sight from the eye to the point that's outside the tunnel (by where
// it crosses the mouth's plane), the point's world position from its view position
patch('fog_pars_vertex', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogWorld;');
patch('fog_vertex', 'vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogWorld = cameraPosition + ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;');
patch('fog_pars_fragment', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogWorld;');
chunks.fog_fragment = chunks.fog_fragment
  .replace('#ifdef USE_FOG', '#ifdef USE_FOG\n\tfloat tunFogDepth = vFogDepth * tunOutside( cameraPosition, vFogWorld );')
  .replaceAll('vFogDepth', 'tunFogDepth')
  .replace('float tunFogDepth = tunFogDepth', 'float tunFogDepth = vFogDepth')
  .replace(
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    `vec2 fogFlat = vFogWorld.xz - cameraPosition.xz;
\tfloat fogToSun = length( fogFlat ) > 1e-4 ? max( 0.0, dot( normalize( fogFlat ), fogSunFlat ) ) : 0.0;
\tvec3 fogCol = mix( fogColor, fogGlow.rgb, fogGlow.w * fogToSun * fogToSun );
\tfogCol = mix( fogCol, fogSunGlow.rgb, fogSunGlow.w * pow( fogToSun, 16.0 ) );
\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, fogFactor );`,
  );

// Every material's shader gets the tunnel's uniforms (a material that sets its own onBeforeCompile
// calls this one first: see polishedTops). Without them its tunnel count is 0: no tunnel.
THREE.Material.prototype.onBeforeCompile = function (shader) {
  Object.assign(shader.uniforms, uniforms);
};
