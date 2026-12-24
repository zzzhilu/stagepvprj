import { Bowl, blend, lift, rad, sides } from './bowl';
import type { Vec2, Vec3 } from '../types';

type Pair = [Vec2, Vec2];
interface Bank {
    front: Pair;
    rear: Pair;
    depth: number;
    skip?: number;
}

// Right half traced from the centimetre dimensions on the 2F plan. The
// long axis is now Z, with the yellow end facing the blue end. Front and
// back polylines are independent. The four entrances cut into the corners.
const lip: Vec2[] = [
    [0, 38.86],
    [8.95, 38.86],
    [13.12, 37.5],
    [16.66, 34.93],
    [19.83, 30.75],
    [21.27, 26.31],
    [21.27, 19.9],
    [21.27, 7.94],
    [21.27, -4.14],
    [21.27, -16.1],
    [21.27, -22.37],
    [19.77, -26.98],
    [19.89, -33.41],
    [15.1, -36.9],
    [9.62, -38.72],
    [0, -38.72],
];
const rim: Vec2[] = [
    [0, 51.37],
    [10.84, 51.37],
    [19.09, 48.69],
    [26.12, 43.59],
    [31.22, 36.57],
    [33.9, 28.31],
    [33.9, 19.37],
    [33.9, 8.57],
    [33.9, -4.63],
    [33.9, -15.43],
    [33.9, -24.37],
    [31.22, -32.62],
    [26.12, -39.64],
    [19.09, -44.74],
    [10.84, -47.43],
    [0, -47.43],
];

function pair(path: Vec2[], i: number, sign: number): Pair {
    const a = path[i],
        b = path[i + 1];
    return sign > 0
        ? [a, b]
        : [
              [-b[0], b[1]],
              [-a[0], a[1]],
          ];
}

function distribute(room: Bowl, banks: Bank[], total: number, base: number, rise: number, upper = false) {
    // The plan identifies row edges, not individual chair centres. Allocate
    // the published floor totals by usable length with largest remainders.
    const aisle = upper ? 1.25 : 0.91;
    const lengths: number[] = [];
    for (const { front, rear, depth } of banks) {
        for (let i = 0; i < depth; i++) {
            const a = blend(front[0], rear[0], (i + 0.5) / depth);
            const b = blend(front[1], rear[1], (i + 0.5) / depth);
            lengths.push(Math.hypot(a[0] - b[0], a[1] - b[1]) - aisle);
        }
    }
    const perMetre = total / lengths.reduce((a, b) => a + b, 0);
    const counts = lengths.map((length) => Math.floor(length * perMetre));
    const left = total - counts.reduce((a, b) => a + b, 0);
    const rank = lengths
        .map((length, i) => ({ i, rest: length * perMetre - counts[i] }))
        .sort((a, b) => b.rest - a.rest);
    for (let i = 0; i < left; i++) counts[rank[i].i]++;
    let start = 0;
    for (const { front, rear, depth, skip = 0 } of banks) {
        room.section({
            front,
            rear,
            counts: counts.slice(start, start + depth),
            y: base + rise * skip,
            rise,
            pitch: 0.515,
            aisle,
            ground: !upper,
            portal: true,
        });
        start += depth;
    }
}

function stands(room: Bowl) {
    const lower: Bank[] = [],
        upper: Bank[] = [];
    for (const side of sides) {
        for (let i = 0; i < rim.length - 1; i++) {
            const rear = pair(rim, i, side),
                front = pair(lip, i, side);
            const depth = i >= 12 ? 10 : 15;
            const skip = i === 3 ? 5 : i === 11 ? 6 : 0;
            if (skip) {
                for (const k of [0, 1]) front[k] = blend(front[k], rear[k], skip / depth);
                room.shadow.vertical(...front, 0, 3.65 + skip * 0.345);
                room.panels.vertical(...front, 3.18, 3.51);
                const [a, b] = front;
                room.lamps.vertical(blend(a, b, 0.4), blend(a, b, 0.6), 3.53, 3.65);
            }
            lower.push({ front, rear, depth: depth - skip, skip: i >= 12 ? 5 : skip });
            const back = rear.map((p) => [p[0] * 1.067, p[1] * 1.057] as Vec2) as Pair;
            room.concrete.vertical(...back, 0, 9.55);
            room.shadow.vertical(...back, 9.55, 12.25);
            room.panels.vertical(...back, 12.25, 12.72);
            for (let j = 0; j < 4; j++) {
                const post = blend(...back, j / 4);
                room.steel.bar(lift(post, 9.5), lift(post, 12.35), 0.07, 4);
            }
        }
        // Only the yellow end rises to a third public tier (3A–3J).
        // Heights and upper fan are an approximation, not in the 2F DWG.
        function fan(i: number, r: number): Vec2 {
            const a = i * 18 * rad;
            return [Math.sin(a) * r, 17.5 + Math.cos(a) * r];
        }
        for (let i = 0; i < 5; i++) {
            const cut = (r: number): Pair => {
                const a = fan(i, r),
                    b = fan(i + 1, r);
                return side > 0
                    ? [a, b]
                    : [
                          [-b[0], b[1]],
                          [-a[0], a[1]],
                      ];
            };
            upper.push({ front: cut(33.25), rear: cut(48.55), depth: 18 });
        }
    }
    distribute(room, lower, 6137, 3.3, 0.345);
    distribute(room, upper, 3854, 11.05, 0.58, true);
}

function arenaRoof(room: Bowl, overhead: boolean) {
    // Loft a higher crown over the north bowl. The walkways follow the
    // upper contour rather than crossing the stage opening.
    const slices = 40,
        spans = 7;
    function point(i: number, t: number, h = 0): Vec3 {
        const a = (i * 2 * Math.PI) / slices;
        const shape = (u: number) => Math.sign(u) * Math.abs(u) ** 0.76;
        const z = 7 + 62 * t * shape(Math.cos(a));
        const x = (47 + 4 * (z / 65)) * t * shape(Math.sin(a));
        return [x, 31.6 + 3.75 * (z / 65) - 8.6 * t * t + h, z];
    }
    for (let i = 0; i < slices; i++) {
        const a = point(i, 1),
            b = point(i + 1, 1);
        room.acoustic.quad(a, b, [b[0], 0, b[2]], [a[0], 0, a[2]]);
        for (let j = 0; j < spans; j++) {
            const t = 0.02 + (0.98 * j) / spans,
                u = 0.02 + (0.98 * (j + 1)) / spans;
            room.acoustic.quad(point(i, t), point(i + 1, t), point(i + 1, u), point(i, u));
            if (!overhead) continue;
            if (i % 2 === 0) {
                room.steel.bar(point(i, t, -0.13), point(i, u, -0.13), 0.093, 4);
                room.steel.bar(point(i, t, -1.4), point(i, u, -1.4), 0.076, 4);
                room.webs.web(point(i, t, -1.4), point(i, u, -0.11), 0.12);
                room.webs.web(point(i, u, -1.4), point(i, u, -0.11), 0.11);
            }
            if (j % 2) room.steel.bar(point(i, u, -1.4), point(i + 1, u, -1.4), 0.067, 4);
        }
        if (overhead) {
            const q = (j: number, r: number, y: number) => {
                const [x, , z] = point(j, r);
                return [x, y + z * 0.052, z] as Vec3;
            };
            room.shadow.quad(q(i, 0.69, 22), q(i + 1, 0.69, 22), q(i + 1, 0.72, 22), q(i, 0.72, 22));
            for (const r of [0.69, 0.72]) {
                for (const y of [22, 22.95]) room.steel.bar(q(i, r, y), q(i + 1, r, y), 0.042, 4);
                room.steel.bar(q(i, r, 22), point(i, r, -0.18), 0.025);
            }
        }
    }
    room.parts.push({
        kind: 'box',
        name: '頂棚蓋板',
        center: [0, 32.1, 7],
        size: [2.15, 0.42, 2.65],
        finish: 'acoustic',
    });
    if (overhead) {
        // 36 × 18 m battens. The park height is the venue's upper limit.
        // Spacing and suspension points are illustrative.
        for (let i = 0; i < 36; i++) {
            const z = -31.5 + 1.8 * i;
            room.steel.bar([-9, 21, z], [9, 21, z], 0.059, 5);
            for (const x of [-8, 0, 8]) room.steel.bar([x, 21, z], [x, 30.5 + 0.045 * z, z], 0.014);
        }
    }
}

export function arenaHouse(room: Bowl, overhead: boolean) {
    stands(room);
    arenaRoof(room, overhead);
    room.parts.push({
        kind: 'box',
        name: 'B1 地坪 · 未展開伸縮座椅',
        center: [0, -0.12, 7],
        size: [104, 0.24, 125],
        finish: 'concrete',
    });
    // A flush apron makes the retracted 76 × 41.5 m footprint legible.
    for (const s of sides) {
        room.parts.push({
            kind: 'box',
            name: 'B1 場邊',
            center: [s * 20.75, 0.004, 0],
            size: [0.06, 0.008, 52],
            finish: 'panel',
        });
        room.parts.push({
            kind: 'box',
            name: 'B1 端線',
            center: [0, 0.004, s * 38],
            size: [17, 0.008, 0.06],
            finish: 'panel',
        });
    }
}
