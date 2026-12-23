import type { FacetsPart, Vec3 } from './types';

// Two triangles per recessed marker. Batch with fixed equipment. No live
// point lights, shadow maps, or additional texture layers on mobile.
export function guideLights(centers: Vec3[]): FacetsPart {
    const vertices: number[] = [], indices: number[] = [];
    for (const [x, y, z] of centers) {
        const i = vertices.length / 3;
        vertices.push(
            x - 0.12, y - 0.031, z, x + 0.12, y - 0.031, z,
            x + 0.12, y + 0.031, z, x - 0.12, y + 0.031, z,
        );
        indices.push(i, i + 2, i + 1, i, i + 3, i + 2);
    }
    return {
        kind: 'facets', name: '走道引導燈', finish: 'shell', material: 'matteMetal',
        guideLight: true, vertices, indices,
    };
}
