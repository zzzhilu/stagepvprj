import { Vector3 } from 'three';
import { guideLights } from '../guide-lights';
import type { BoxPart, FacetsPart, ProcPart, Vec3 } from '../types';

// Taipei Music Center Concert Hall technical manual, printed pp. 20–23, 26–32,
// 61–62. Visual proxies only. The ground plane and 1.25 m deck belong to the
// existing StagePV model. The house can move the three mother grids.
export const TMC_DECK = 1.25;
export const TMC_GRID_BOTTOM = TMC_DECK + 22.5;
const upstage = -24.22;
const sides = [-1, 1];

function box(name: string, center: Vec3, size: Vec3, finish: BoxPart['finish'] = 'truss', rotX = 0): BoxPart {
    return { kind: 'box', name, center, size, rotX, finish,
        material: finish === 'truss' ? 'matteMetal' : 'blackPlastic' };
}

// Write the lattice into one numeric part. The long chords have six faces,
// diagonals three. Ends meet inside other members so no hidden caps are needed.
function lattice(name: string) {
    const part: FacetsPart = {
        kind: 'facets', name, finish: 'truss', material: 'matteMetal', vertices: [], indices: [],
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
            const t = (i + 0.5) * 2 * Math.PI / faces;
            const c = Math.cos(t) * radius, s = Math.sin(t) * radius;
            for (const p of [a, b])
                vertices.push(p[0] + c * u.x + s * v.x, p[1] + c * u.y + s * v.y, p[2] + c * u.z + s * v.z);
            const j = start + i * 2, k = start + ((i + 1) % faces) * 2;
            indices.push(j, k, k + 1, j, k + 1, j + 1);
        }
    }

    // Horizontal webbing is viewed from below. Two-sided ribbons keep the
    // zig-zag readable in a wide shot without using a tube for every brace.
    function web(a: Vec3, b: Vec3) {
        const i = vertices.length / 3;
        const dx = b[0] - a[0], dz = b[2] - a[2];
        const scale = 0.019 / Math.hypot(dx, dz);
        for (const p of [a, b])
            for (const side of sides)
                vertices.push(p[0] + dz * scale * side, p[1], p[2] - dx * scale * side);
        indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
    }

    function girder(alongZ: boolean, offset: number, start: number, end: number, bottom: number, w: number, h: number) {
        const radius = h > 0.8 ? 0.037 : 0.032;
        const point = (t: number, side: number, level: number): Vec3 => {
            const s = offset + side * (w / 2 - radius);
            const y = bottom + h / 2 + level * (h / 2 - radius);
            return alongZ ? [s, y, t] : [t, y, s];
        };
        const count = Math.max(2, 2 * Math.round((end - start) / (h > 0.8 ? 1.32 : 1.1)));
        const dt = (end - start) / count;
        for (const side of sides) {
            for (const level of sides)
                bar(point(start, side, level), point(end, side, level), radius, 6);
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

function motherGrid(name: string, rails: number[], rows: number[], w: number, h: number) {
    const { part, girder, bar } = lattice(name);
    for (const x of rails) {
        girder(true, x, rows[0] - w / 2, rows[rows.length - 1] + w / 2, TMC_GRID_BOTTOM, w, h);
        for (const z of rows) {
            bar([x, TMC_GRID_BOTTOM + h, z], [x, 26.25, z], 0.021);
            bar([x - w * 0.45, TMC_GRID_BOTTOM + h - 0.04, z],
                [x + w * 0.45, TMC_GRID_BOTTOM + h - 0.04, z], 0.038, 4);
        }
    }
    for (const z of rows) {
        for (let i = 1; i < rails.length; i++)
            girder(false, z, rails[i-1] + w / 2 - 0.035, rails[i] - w / 2 + 0.035, TMC_GRID_BOTTOM, w, h);
    }
    return part;
}

export function tmcOverhead(): ProcPart[] {
    // Outer dimensions match the published U950 and U520 grids. Interior
    // centrelines, side clearance and registration are estimated from the plan.
    const parts: ProcPart[] = [
        motherGrid('中央母桁架 U950', [-11.76, -6.18, 0, 6.18, 11.76],
            [0.29, 5.02, 10.24, 15.47].map(d => upstage + d), 0.58, 1.01),
        box('舞台塔頂', [0, 26.32, -16.9], [35.4, 0.14, 21], 'drape'),
        box('舞台塔後上牆', [0, 23.625, -27.2], [35.4, 5.25, 0.4], 'drape'),
        box('鏡框上方遮光板', [0, 23.625, -6.6], [35.4, 5.25, 0.4], 'drape'),
    ];
    for (const side of sides) {
        const x = 13.92 * side;
        parts.push(
            motherGrid(side > 0 ? '左舞台桁架 U520' : '右舞台桁架 U520', [x - 1.26, x + 1.26],
                [0.26, 4.78, 9.8, 14.32].map(d => upstage + d), 0.52, 0.52),
            box('舞台塔上側牆', [side * 17.7, 23.625, -16.9], [0.4, 5.25, 21], 'drape'),
        );
    }

    // Replace the GLB proxy's solid parapets with two open walkways.
    for (const side of sides) {
        for (const y of [11.8, 17.7]) {
            const x = side * 15.93;
            parts.push(
                box('舞台塔天橋', [side * 16.72, y + 0.55, -17.15], [1.64, 0.3, 15.7], 'shell'),
                box('天橋踢腳板', [x, y + 0.72, -17.15], [0.055, 0.18, 15.7]),
                box('天橋扶手', [x, y + 1.88, -17.15], [0.05, 0.05, 15.7]),
                box('天橋橫杆', [x, y + 1.31, -17.15], [0.035, 0.035, 15.7]),
            );
            for (let i = 0; i <= 10; i++) {
                const z = -24.97 + i * 1.56;
                parts.push(box('天橋欄杆', [x, y + 1.28, z], [0.045, 1.2, 0.045]));
            }
        }
    }
    // Short black legs mask the outer towers while leaving a clear 28 m
    // centre. Their trim and aperture are a preview convention.
    for (const side of sides) {
        for (const z of [-21.81, -17.83, -13.93, -9.18]) {
            const path: [number, number][] = [];
            for (let i = 0; i <= 12; i++)
                path.push([side * (14 + i * 0.152), z + 0.075 * Math.cos(i * Math.PI)]);
            parts.push({
                name: '翼幕', kind: 'wall', path, y: TMC_DECK + 0.03, height: 19.9,
                thickness: 0.024, material: 'blackPlastic', finish: 'drape',
            });
        }
    }

    // The audience roof has longitudinal I-beams and catwalks, not three
    // extra flown trusses. Each row of five motors follows the house plan.
    for (let x = -12; x <= 12; x += 3) {
        for (const y of [22.7, 23.15])
            parts.push(box('外區工字樑翼板', [x, y, 4.45], [0.28, 0.055, 20.7]));
        parts.push(box('外區鋼樑', [x, 22.925, 4.45], [0.06, 0.42, 20.7]));
    }
    for (const [row, z] of [-3.1, 5, 13.95].entries()) {
        const xs = row === 0 ? [-9, -6, 0, 6, 9] : [-12, -6, 0, 6, 12];
        for (const x of xs) {
            parts.push(box('外區馬達', [x, 22.46, z], [0.28, 0.43, 0.46], 'shell'));
            parts.push(box('馬達吊座', [x, 22.6, z], [0.36, 0.12, 0.54]));
        }
    }
    for (const z of [-5.9, 6, 14.8]) {
        parts.push(box('外區貓道', [0, 21.2, z], [30.5, 0.25, 1.22], 'shell'));
        for (const side of sides) {
            parts.push(box('貓道側緣', [0, 21.25, z + side * 0.6], [30.5, 0.22, 0.07]));
            parts.push(box('貓道扶手', [0, 22.38, z + side * 0.6], [30.5, 0.05, 0.05]));
            for (let x = -15; x <= 15; x += 3)
                parts.push(box('貓道立柱', [x, 21.98, z + side * 0.6], [0.04, 1.43, 0.04]));
        }
    }
    // Recessed wayfinding lights on the edges of the audience tiers are a
    // styling cue. Their locations are not measured fixtures.
    const markers: Vec3[] = [];
    for (const [radius, originZ, y] of [[67.68, -46.8, 2.38], [40.64, -17.2, 9.86]]) {
        for (let i = -5; i <= 5; i++) {
            const x = i * 4.65;
            markers.push([x, y, originZ + Math.sqrt(radius * radius - x * x)]);
        }
    }
    parts.push(guideLights(markers));
    return parts;
}

export function tmcPA(): ProcPart[] {
    const parts: ProcPart[] = [];
    const { part, girder, bar } = lattice('主喇叭吊架');
    for (const side of sides) {
        const x = side * 12;
        girder(true, x, -5.95, -2.95, 18.45, 0.52, 0.52);
        for (const z of [-5.55, -4.05]) {
            bar([x, 18.9, z], [x, 22.7, z], 0.025);
            const top = z === -4.05 ? 14.05 : 13.67;
            parts.push(box('吊掛框', [x, top, z], [1.4, 0.095, 0.65]));
            for (const sign of sides)
                bar([x + sign * 0.56, top, z], [x + sign * 0.2, 18.48, z], 0.019);
        }
        // The reference gives 16 mains and 6 flown subs per side, 24 m
        // between arrays. Cabinet shapes, splay and fly frames are schematic.
        let y = 13.99, z = -4.05;
        for (let i = 0; i < 16; i++) {
            const a = -0.12 + 1.25 * (i / 15) ** 2;
            const c = Math.cos(a), s = Math.sin(a);
            const cy = y - c * 0.175, cz = z - s * 0.175;
            parts.push(
                box('線陣列主喇叭', [x, cy, cz], [1.33, 0.325, 0.39], 'shell', a),
                box('主喇叭網罩', [x, cy - s * 0.21, cz + c * 0.21], [1.26, 0.291, 0.031], 'grille', a),
                box('網罩中梁', [x, cy - s * 0.231, cz + c * 0.231], [0.018, 0.316, 0.014], 'truss', a),
            );
            y -= c * 0.35;
            z -= s * 0.35;
        }
        for (let i = 0; i < 6; i++) {
            const cy = 13.34 - i * 0.55;
            parts.push(
                box('吊掛低音', [x, cy, -5.55], [1.34, 0.53, 0.68], 'shell'),
                box('吊掛低音網罩', [x, cy, -5.2], [1.28, 0.48, 0.022], 'grille'),
            );
        }
        for (const dx of [2.15, 3.25]) {
            for (const cy of [0.345, 0.995]) {
                parts.push(
                    box('落地低音', [side * dx, cy, -5.64], [1.08, 0.64, 0.82], 'shell'),
                    box('落地低音網罩', [side * dx, cy, -5.22], [1.02, 0.57, 0.022], 'grille'),
                );
            }
        }
        for (const dx of [1, 6, 9.5, 12.5])
            parts.push(box('台口補聲', [side * dx, TMC_DECK + 0.205, -6.35], [0.25, 0.41, 0.32], 'grille'));
    }
    return [part, ...parts];
}
