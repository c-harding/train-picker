import * as THREE from 'three';

// Flat outlines filled with triangles on a grid, to be bent onto a curved surface.

/**
 * A tessellated flat mesh's triangles, with any point of one lying on another's edge (where one was
 * split and its neighbour not, or between them lay a sliver) added to that edge, each such
 * triangle fanned from its middle: bent onto a curved surface, those points would otherwise open cracks.
 */
export function sealed(fp: THREE.BufferAttribute): THREE.Vector2[][] {
  const tris: THREE.Vector2[][] = [];
  for (let f = 0; f < fp.count; f += 3) {
    const t = [0, 1, 2].map((k) => new THREE.Vector2(fp.getX(f + k), fp.getY(f + k)));
    // (none thinner than a tenth of a millimetre: flat they cover next to nothing, but bent they'd
    // open into flaps)
    const long = Math.max(t[0].distanceTo(t[1]), t[1].distanceTo(t[2]), t[2].distanceTo(t[0]));
    if (Math.abs(t[1].clone().sub(t[0]).cross(t[2].clone().sub(t[0]))) / long > 1e-4) tris.push(t);
  }
  // (the points in cells of a grid, each point once: to a millionth of a metre)
  const cell = 0.02;
  const key = (i: number, j: number) => i * 1e6 + j;
  const grid = new Map<number, THREE.Vector2[]>();
  const seen = new Set<number>();
  for (const t of tris)
    for (const q of t) {
      const k = Math.round(q.x * 1e6) * 1e8 + Math.round(q.y * 1e6);
      if (seen.has(k)) continue;
      seen.add(k);
      const c = key(Math.floor(q.x / cell), Math.floor(q.y / cell));
      const bucket = grid.get(c);
      if (bucket) bucket.push(q);
      else grid.set(c, [q]);
    }
  /** The points lying on a to b, strictly between them, in order from a (pushed to `ring`). */
  const found: [number, THREE.Vector2][] = [];
  const onEdge = (a: THREE.Vector2, b: THREE.Vector2, ring: THREE.Vector2[]) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const len = Math.sqrt(len2);
    found.length = 0;
    const [i1, j0, j1] = [Math.floor(Math.max(a.x, b.x) / cell), Math.floor(Math.min(a.y, b.y) / cell), Math.floor(Math.max(a.y, b.y) / cell)];
    for (let i = Math.floor(Math.min(a.x, b.x) / cell); i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const bucket = grid.get(key(i, j));
        if (!bucket) continue;
        for (const q of bucket) {
          const wx = q.x - a.x;
          const wy = q.y - a.y;
          const s = (wx * dx + wy * dy) / len2;
          if (s > 1e-6 && s < 1 - 1e-6 && Math.abs(wx * dy - wy * dx) / len < 1e-5) found.push([s, q]);
        }
      }
    }
    if (found.length > 1) found.sort((x, y) => x[0] - y[0]);
    for (const [, q] of found) ring.push(q);
  };
  const out: THREE.Vector2[][] = [];
  for (const [a, b, c] of tris) {
    const ring = [a];
    onEdge(a, b, ring);
    ring.push(b);
    onEdge(b, c, ring);
    ring.push(c);
    onEdge(c, a, ring);
    if (ring.length === 3) {
      out.push(ring);
      continue;
    }
    const mid = a.clone().add(b).add(c).divideScalar(3);
    ring.forEach((q, k) => out.push([mid, q, ring[(k + 1) % ring.length]]));
  }
  return out;
}
/** The part of polygon `poly` where `side` is at least 0 (side linear across the plane), clipped edge by edge. */
export function clipBy(poly: THREE.Vector2[], side: (p: THREE.Vector2) => number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const [sa, sb] = [side(a), side(b)];
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) out.push(a.clone().lerp(b, sa / (sa - sb)));
  });
  return out;
}

/**
 * An outline with holes (each hole convex) filled with triangles on a square grid `cell` apart,
 * lines through the origin: each cell the part of it inside the outline, less the holes; as
 * triangles' corners (x, y, 0), all wound one way.
 */
export function gridFill(outline: THREE.Vector2[], holes: THREE.Vector2[][], cell: number): number[] {
  const out: number[] = [];
  const box = new THREE.Box2().setFromPoints(outline);
  const holeBoxes = holes.map((h) => new THREE.Box2().setFromPoints(h));
  /** The part of piece outside convex hole h: one piece beyond each of its edges, inside those before it. */
  const minus = (piece: THREE.Vector2[], h: THREE.Vector2[]): THREE.Vector2[][] => {
    // (which way round h runs: inside it is to the left of its edges if anticlockwise)
    const turn = Math.sign(THREE.ShapeUtils.area(h)) || 1;
    const edge = (k: number) => {
      const [a, b] = [h[k], h[(k + 1) % h.length]];
      return (p: THREE.Vector2) => turn * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    };
    const pieces: THREE.Vector2[][] = [];
    let rest = piece;
    for (let k = 0; k < h.length && rest.length >= 3; k++) {
      const inside = edge(k);
      const beyond = clipBy(rest, (p) => -inside(p));
      if (beyond.length >= 3) pieces.push(beyond);
      rest = clipBy(rest, inside);
    }
    return pieces;
  };
  const [j0, j1] = [Math.floor(box.min.y / cell), Math.ceil(box.max.y / cell)];
  const [i0, i1] = [Math.floor(box.min.x / cell), Math.ceil(box.max.x / cell)];
  for (let j = j0; j < j1; j++) {
    const [y0, y1] = [j * cell, (j + 1) * cell];
    const strip = clipBy(clipBy(outline, (p) => p.y - y0), (p) => y1 - p.y);
    if (strip.length < 3) continue;
    for (let i = i0; i < i1; i++) {
      const [x0, x1] = [i * cell, (i + 1) * cell];
      const cellBox = new THREE.Box2(new THREE.Vector2(x0, y0), new THREE.Vector2(x1, y1));
      let pieces = [clipBy(clipBy(strip, (p) => p.x - x0), (p) => x1 - p.x)].filter((q) => q.length >= 3);
      holes.forEach((h, k) => {
        if (holeBoxes[k].intersectsBox(cellBox)) pieces = pieces.flatMap((q) => minus(q, h));
      });
      for (const q of pieces) {
        for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(q, [])) {
          const [p, r, t] = [q[a], q[b], q[c]];
          // (anticlockwise, every one)
          const tri = (r.x - p.x) * (t.y - p.y) - (r.y - p.y) * (t.x - p.x) >= 0 ? [p, r, t] : [p, t, r];
          for (const v of tri) out.push(v.x, v.y, 0);
        }
      }
    }
  }
  return out;
}
