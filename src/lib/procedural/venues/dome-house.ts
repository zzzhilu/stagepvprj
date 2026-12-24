import { lattice } from '../lattice';
import { Bowl, blend, lift, rad, sides } from './bowl';
import { lowerIn, lowerOut, middleIn, middleOut, vipSides, level4, level5 } from './dome-rows';
import type { Vec2, Vec3 } from '../types';

// Normal angles and perpendicular offsets (metres) of the infield
// terraces. The base construction line crosses home plate at z=137.62.
// Successive storeys share the same survey grid. Do not fit a circle here.
const axes = [
    [0, 45.67],
    [5.65, 51.8],
    [11.3, 58.56],
    [16.95, 65.89],
    [22.6, 73.71],
    [28.25, 81.94],
    [33.9, 90.52],
    [45.12, 106.58],
    [56.34, 119.76],
    [67.56, 129.55],
    [78.78, 135.58],
    [90, 137.62],
].map(([a, d]) => ({ x: Math.cos(a * rad), z: Math.sin(a * rad), d }));

function joint(index: number, depth: number): Vec2 {
    if (index === 0) return [axes[0].d + depth, 55];
    const a = axes[index - 1],
        b = axes[index];
    const det = a.x * b.z - a.z * b.x;
    return [((a.d + depth) * b.z - (b.d + depth) * a.z) / det, (a.x * (b.d + depth) - b.x * (a.d + depth)) / det];
}

type Pair = [Vec2, Vec2];

function edge(index: number, depth: number, side: number, wing = false): Pair {
    let a = joint(Math.max(0, index), depth);
    const b = index < 0 ? a : index === 11 ? ([-a[0], a[1]] as Vec2) : joint(index + 1, depth);
    if (index === -1) a = [a[0], 46];
    if (wing && index === 4) a = blend(a, b, -0.22);
    // Right-handed row with the chair backs toward the rear.
    return side === 1
        ? [b, a]
        : [
              [-a[0], a[1]],
              [-b[0], b[1]],
          ];
}

function infield(room: Bowl) {
    function tiers(
        data: number[][],
        start: number,
        first: number,
        base: number,
        rise: number,
        step: number,
        pitch: number,
        split = 0,
        aisle = 1.1,
    ) {
        for (let i = 0; i < data.length; i++) {
            const side = i < data.length / 2 ? 1 : -1;
            const index = start + Math.min(i, data.length - 1 - i);
            const row = data[i];
            const begin = row.findIndex((n) => n > 0);
            if (begin < 0) continue;
            const end =
                row.length -
                row
                    .slice()
                    .reverse()
                    .findIndex((n) => n > 0);
            const front = edge(index, first + begin * step, side, start === 4);
            const rear = edge(index, first + end * step, side, start === 4);
            room.section({
                front,
                rear,
                counts: row.slice(begin, end),
                y: base + rise * begin,
                rise,
                pitch,
                aisle,
                split: index === 11 ? 0 : split,
                ground: start === 0,
                portal: index % 2 === 1,
            });
        }
    }
    tiers(lowerIn, 0, -0.425, 0.25, 0.161, 0.85, 0.492);
    tiers(middleIn, -1, 19.72, 10.9, 0.392, 0.85, 0.485);

    // Open VIP boxes around the plate and two projecting side terraces.
    for (const side of sides) {
        for (let i = 4; i <= 11; i++) {
            if (i === 11 && side < 0) continue;
            const box = i >= 8;
            const a = box ? 30.75 : 28.86;
            const b = box ? 35.55 : 36.06;
            const counts = box ? Array(4).fill(i === 11 ? 10 : 9) : vipSides[i - 4];
            const front = edge(i, a, side, true),
                rear = edge(i, b, side, true);
            room.section({
                front,
                rear,
                counts,
                y: 20.55,
                rise: box ? 0.49 : 0.42,
                pitch: box ? 0.88 : 0.56,
                split: box ? 1.65 : 0,
                aisle: 1.2,
            });
            room.shadow.vertical(rear[0], rear[1], 20.4, 26.44);
            room.panels.vertical(rear[0], rear[1], 25.85, 26.44);
            for (const t of [0, 0.333, 0.667, 1]) {
                const p = blend(...rear, t);
                room.steel.bar(lift(p, 22), lift(p, 26.45), 0.067, 4);
            }
        }
    }
    // L4 has mid-block aisles, so one worksheet block straddles two
    // adjacent structural facets. Preserve each odd chair exactly once.
    const sections = [];
    for (let i = 0; i < 7; i++) {
        const counts = level4[i].map(
            (n, r) =>
                (i === 0 ? n : Math.ceil(n / 2)) + (i === 6 ? level4[7][r] : Math.floor(level4[i + 1][r] / 2)),
        );
        sections.push(counts);
    }
    tiers([...sections, level4[8], ...sections.slice().reverse()], 4, 35.46, 26.87, 0.54, 0.85, 0.483, 1.45, 0.25);
    tiers(level5, 5, 43.15, 33.15, 0.57, 0.85, 0.483, 1.14, 0.28);
}

function outfield(room: Bowl) {
    const arc = (angle: number, r: number): Vec2 => [r * Math.sin(angle * rad), 77.07 - r * Math.cos(angle * rad)];
    function ring(data: number[][], radius: number, base: number, rise: number) {
        for (let i = 0; i < data.length; i++) {
            const start = (i - data.length / 2) * 9;
            const row = data[i];
            const n =
                row.length -
                row
                    .slice()
                    .reverse()
                    .findIndex((count) => count > 0);
            const cut = (r: number): Pair => [arc(start + 9, r), arc(start, r)];
            const front = cut(radius),
                rear = cut(radius + 0.85 * n);
            room.section({
                front,
                rear,
                counts: row.slice(0, n),
                y: base,
                rise,
                pitch: 0.49,
                ground: base < 5,
                portal: i % 2 === 0,
            });
        }
    }
    ring(lowerOut, 77.33, 3.2, 0.22);
    ring(middleOut, 84.8, 8.55, 0.56);

    // Sixteen suites and the two end blocks of the outfield balcony.
    for (let i = 0; i < 12; i++) {
        const a = (i - 6) * 9;
        const front: Pair = [arc(a + 9, 92.2), arc(a, 92.2)];
        const rear: Pair = [arc(a + 9, 94.98), arc(a, 94.98)];
        const end = i === 0 || i === 11;
        const seats = [0, 10, 11, 10, 11, 11, 11, 11, 10, 11, 10, 0][i];
        room.section({
            front,
            rear,
            counts: end ? [32, 26] : [seats, seats],
            y: 21.2,
            rise: 0.54,
            pitch: end ? 0.45 : 0.87,
            aisle: 0.43,
            split: end ? 0 : 1,
        });
        room.shadow.vertical(...rear, 20.9, 25.35);
        room.panels.vertical(...rear, 24.85, 25.35);
    }
    // Static scoreboard surround from the elevation, separate from the
    // active show screens. It must remain dark when the show is blacked out.
    room.parts.push(
        { kind: 'box', name: '外野計分板框', center: [0, 39.6, -24], size: [31.4, 18, 0.8], finish: 'panel' },
        {
            kind: 'box',
            name: '計分板 30.72 × 17.28 m',
            center: [0, 39.6, -23.53],
            size: [30.72, 17.28, 0.21],
            finish: 'shell',
        },
    );
}

function roof(room: Bowl, overhead: boolean) {
    const slices = 64,
        rings = 10;
    function point(i: number, t: number, offset = 0): Vec3 {
        const a = (i * Math.PI * 2) / slices;
        const curve = (n: number) => Math.sign(n) * Math.abs(n) ** 0.8;
        const x = 87.5 * curve(Math.sin(a)) * t,
            z = 85 + 114 * curve(Math.cos(a)) * t;
        const y = 68.4 - (13 - (8 * (z - 75)) / 115) * t * t - 16 * t ** 6;
        return [x, y + offset, z];
    }
    for (let i = 0; i < slices; i++) {
        const a = point(i, 1),
            b = point(i + 1, 1);
        room.acoustic.quad(a, b, [b[0], 0, b[2]], [a[0], 0, a[2]]);
        for (let j = 0; j < rings; j++) {
            const t = 0.02 + (0.98 * j) / rings,
                u = 0.02 + (0.98 * (j + 1)) / rings;
            room.acoustic.quad(point(i, t), point(i + 1, t), point(i + 1, u), point(i, u));
            if (!overhead) continue;
            const p = point(i, t, -0.16),
                q = point(i, u, -0.16),
                r = point(i, u, -2.32);
            if (i % 2 === 0) {
                room.steel.bar(p, q, 0.126, 4);
                room.steel.bar(point(i, t, -2.32), r, 0.105);
                room.webs.web(p, r, 0.16);
                room.webs.web(q, r, 0.15);
            }
            if (j % 2 === 1) room.steel.bar(r, point(i + 1, u, -2.32), 0.105);
            if (j >= 5) room.webs.web(p, point(i + (i % 2 ? 1 : -1), u, -1.85), 0.11);
        }
        if (overhead) {
            room.steel.bar([a[0], 0, a[2]], a, 0.17, 4);
            room.webs.web([a[0], 14, a[2]], b, 0.22);
        }
    }
    room.parts.push({
        kind: 'box',
        name: '拱頂中央蓋板',
        center: [0, 68.41, 85],
        size: [3.62, 0.08, 4.62],
        finish: 'acoustic',
    });
}

function motherGrid(room: Bowl) {
    const grid = lattice('固定母桁架 · 38.87 × 30.38 m');
    const width = 0.62;
    const x = Array.from({ length: 10 }, (_, i) => (i / 9 - 0.5) * (38.87 - width));
    const z = Array.from({ length: 8 }, (_, i) => 65.15 + (i / 7 - 0.5) * (30.38 - width));
    for (const px of x) {
        // The end braces project 20 mm past the chord centrelines.
        grid.girder(true, px, z[0] - width / 2 + 0.02, z[7] + width / 2 - 0.02, 40, width, 0.63);
        for (const pz of z) {
            if (x.indexOf(px) % 2 === 0 || px === x[9]) {
                grid.bar([px, 40.6, pz], [px, 67, pz], 0.023);
            }
        }
    }
    for (const pz of z) {
        for (let i = 1; i < x.length; i++)
            grid.girder(false, pz, x[i - 1] + width / 2 - 0.035, x[i] - width / 2 + 0.035, 40, width, 0.63);
    }
    room.parts.push(grid.part);
}

export function domeHouse(room: Bowl, overhead: boolean) {
    infield(room);
    outfield(room);
    roof(room, overhead);
    if (overhead) motherGrid(room);
    room.parts.push({
        kind: 'box',
        name: 'B2 場地層',
        center: [0, -0.12, 85],
        size: [176, 0.24, 229],
        finish: 'concrete',
    });
}
