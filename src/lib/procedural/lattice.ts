import { Vector3 } from 'three';
import type { FacetsPart, Vec3 } from './types';

const sides = [-1, 1];

// Write the lattice into one numeric part. The long chords have six faces,
// diagonals three. Ends meet inside other members so no hidden caps are needed.
export function lattice(name: string) {
    const part: FacetsPart = {
        kind: 'facets',
        name,
        finish: 'truss',
        material: 'matteMetal',
        vertices: [],
        indices: [],
    };
    const { vertices, indices } = part;
    function bar(a: Vec3, b: Vec3, radius: number, faces = 3) {
        const start = vertices.length / 3;
        const axis = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
        const u = new Vector3(0, 1, 0);
        if (Math.abs(axis.y) > 0.95) u.set(0, 0, 1);
        u.cross(axis).normalize();
        const v = new Vector3().crossVectors(axis, u);
        for (let i = 0; i < faces; i++) {
            const t = ((i + 0.5) * 2 * Math.PI) / faces;
            const c = Math.cos(t) * radius,
                s = Math.sin(t) * radius;
            for (const p of [a, b])
                vertices.push(p[0] + c * u.x + s * v.x, p[1] + c * u.y + s * v.y, p[2] + c * u.z + s * v.z);
            const j = start + i * 2,
                k = start + ((i + 1) % faces) * 2;
            indices.push(j, k, k + 1, j, k + 1, j + 1);
        }
    }

    // Horizontal webbing is viewed from below. Two-sided ribbons keep the
    // zig-zag readable in a wide shot without using a tube for every brace.
    function web(a: Vec3, b: Vec3) {
        const i = vertices.length / 3;
        const dx = b[0] - a[0],
            dz = b[2] - a[2];
        const scale = 0.019 / Math.hypot(dx, dz);
        for (const p of [a, b])
            for (const side of sides) vertices.push(p[0] + dz * scale * side, p[1], p[2] - dx * scale * side);
        indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
    }

    function girder(
        alongZ: boolean,
        offset: number,
        start: number,
        end: number,
        bottom: number,
        w: number,
        h: number,
    ) {
        const radius = h > 0.8 ? 0.037 : 0.032;
        const point = (t: number, side: number, level: number): Vec3 => {
            const s = offset + side * (w / 2 - radius);
            const y = bottom + h / 2 + level * (h / 2 - radius);
            return alongZ ? [s, y, t] : [t, y, s];
        };
        const count = Math.max(2, 2 * Math.round((end - start) / (h > 0.8 ? 1.32 : 1.1)));
        const dt = (end - start) / count;
        for (const side of sides) {
            for (const level of sides) bar(point(start, side, level), point(end, side, level), radius, 6);
            for (let i = 0; i <= count; i++) {
                const t = start + i * dt;
                if (i === 0 || i === count || i % 4 === 0) {
                    bar(point(t, side, -1), point(t, side, 1), 0.023);
                    web(point(t, -1, side), point(t, 1, side));
                }
                if (i === count) break;
                const sign = i % 2 === 0 ? 1 : -1;
                bar(point(t, side, sign), point(t + dt, side, -sign), 0.024);
                web(point(t, sign, side), point(t + dt, -sign, side));
            }
        }
    }
    return { part, bar, girder };
}
