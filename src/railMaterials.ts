import * as THREE from 'three';
import { mat } from './util';
import { RAIL_TOP } from './railway';

// ---------------------------------------------------------------------------
// The rails' materials: steel, worn tops, guard rails, tram grooves.
// ---------------------------------------------------------------------------

/** (grass track) The grooves' insides: the rails' steel, a little darker (its floor and walls lit apart, so it reads as a slot). */
const GROOVE_COLOR = 0x4a5056;
/**
 * (grass track) A groove: a box from its floor up to its opening just over the grass, drawn twice.
 * Its top, after everything else at its place, marks the screen where its opening shows (stencil
 * 1, drawing nothing); then its inside (seen from within: its floor and walls) is drawn there over
 * whatever hid it, the grass included: each part of the opening shows one of them, so the order
 * among them doesn't matter.
 */
const grooveMask = () => new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
const grooveInside = () => mat(GROOVE_COLOR, { roughness: 0.6, metalness: 0.3, side: THREE.BackSide, depthTest: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc });
export function grooveMeshes(geo: THREE.BufferGeometry): THREE.Object3D[] {
  const [mask, inside] = [new THREE.Mesh(geo, grooveMask()), new THREE.Mesh(geo, grooveInside())];
  mask.renderOrder = 1;
  inside.renderOrder = 2;
  for (const m of [mask, inside]) m.castShadow = m.receiveShadow = false;
  return [mask, inside];
}
/** (grass track) How deep a plain guard rail reaches below the rails' tops: only its top shows over the grass. */
export const GUARD_DEPTH = 0.05;
/** How far plain rails run on into the junction's where they meet (see buildJunction). */
export const JOIN_OVERLAP = 0.01;

export const railMatOnce = () => polishedTops(plainRailMat());
/** The rails' steel without the bright top. */
export const plainRailMat = () => mat(0x9aa3ab, { metalness: 0.8, roughness: 0.35 });
/** Guard rails (wing and check rails): darker, as wheels don't wear them bright. */
export const guardRailMat = () => mat(0x5d656c, { metalness: 0.8, roughness: 0.45 });

/**
 * The running rails' tops, worn bright by the wheels: a rail material drawn lighter on faces
 * pointing up at the rails' top height (by the geometry's normal, which unlit materials have too). Check rails, a little lower, and the panels between keep
 * the plain grey; where they meet a running rail its bright top is the higher face.
 */
export function polishedTops<T extends THREE.Material>(m: T): T {
  const before = m.onBeforeCompile.bind(m);
  m.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    const decl = '#include <common>\nvarying float vRailTop;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', decl)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vRailTop = step(0.9, normalize(mat3(modelMatrix) * normal).y) * step(${(RAIL_TOP - 0.004).toFixed(4)}, (modelMatrix * vec4(transformed, 1.0)).y);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', decl)
      // (a light silver, and less metallic: metal with nothing to reflect looks dark)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.52, 0.55), vRailTop);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.45, vRailTop);');
  };
  m.customProgramCacheKey = () => 'polished-rail-tops';
  return m;
}

