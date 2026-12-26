import { BufferGeometry, Float32BufferAttribute } from 'three';
import { lattice } from './lattice';

// Build the lattice in metres. Undo the parent's final scale so resizing a
// span changes its bay count without stretching the tube cross sections.
export function trussGeometry(length: number, height: number, depth: number) {
    const clamp = (v: number, min: number, max: number) =>
        Number.isFinite(v) ? Math.min(max, Math.max(min, Math.abs(v))) : min;
    const l = clamp(length, .2, 150), h = clamp(height, .12, 4), d = clamp(depth, .12, 4);
    const { girder, part } = lattice('Truss');
    girder(false, 0, -l/2, l/2, -h/2, d, h);
    // End ties and diagonal tube radii can overhang the requested end planes.
    // Clip the terminal vertices, preserving the rest of the bay spacing.
    for (let i = 0; i < part.vertices.length; i += 3)
        part.vertices[i] = Math.min(l/2, Math.max(-l/2, part.vertices[i]));
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(part.vertices, 3));
    geometry.setIndex(part.indices);
    geometry.computeVertexNormals();
    geometry.scale(1/l,1/h,1/d);
    geometry.computeBoundingBox();
    return geometry;
}
