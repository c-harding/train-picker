import * as THREE from 'three';
import { mulberry32 } from './util';

const GRID = 16;
const OCTAVES = 4;
/** The cloud's outline never reaches past this fraction of the texture's half-width. */
export const PUFF_EXTENT = 0.92;
/** Width of the feathered edge, as a fraction of the half-width. */
const FEATHER = 0.22;

/** Smoothly interpolated value noise over a tiling grid, summed over octaves; returns 0..1. */
function fractalNoise(random: () => number): (x: number, y: number) => number {
  const grid = Array.from({ length: GRID * GRID }, random);
  const at = (i: number, j: number) => grid[(((j % GRID) + GRID) % GRID) * GRID + (((i % GRID) + GRID) % GRID)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const value = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y);
    const fx = ease(x - i), fy = ease(y - j);
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fx;
    const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
    return top + (bottom - top) * fy;
  };
  return (x, y) => {
    let sum = 0, amp = 0.5, freq = 1.6;
    for (let o = 0; o < OCTAVES; o++, amp /= 2, freq *= 2) sum += value(x * freq + 5, y * freq + 9) * amp;
    return sum / (1 - 0.5 ** OCTAVES);
  };
}

/** A soft, lumpy puff of steam, lit from above, as a texture for a camera-facing sprite. */
export function smokeTexture(seed: number, size = 128): THREE.CanvasTexture {
  const noise = fractalNoise(mulberry32(seed));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) / size) * 2 - 1, v = ((y + 0.5) / size) * 2 - 1;
      const n = noise(u, v);
      const radius = Math.min(PUFF_EXTENT - FEATHER, 0.3 + 0.6 * n);
      const t = THREE.MathUtils.clamp((radius + FEATHER - Math.hypot(u, v)) / FEATHER, 0, 1);
      const alpha = t * t * (3 - 2 * t) * Math.min(1, 0.75 + 0.5 * n);
      const shade = 0.84 + 0.15 * (1 - v) * 0.5 + 0.25 * (n - 0.5);
      const k = (y * size + x) * 4;
      image.data[k] = image.data[k + 1] = image.data[k + 2] = Math.min(255, 255 * shade);
      image.data[k + 3] = Math.min(255, 255 * alpha);
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
