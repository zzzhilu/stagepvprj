import type { Skin } from '../finishes';
import { lattice } from '../lattice';
import type { FacetsPart, ProcPart, SeatRow, Vec2, Vec3, VenueAssembly } from '../types';

export const rad = Math.PI / 180;
export const sides = [-1, 1] as const;

export function blend(a: Vec2, b: Vec2, t: number): Vec2 {
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

export function lift([x, z]: Vec2, height: number): Vec3 {
    return [x, height, z];
}

export class Panels {
    readonly part: FacetsPart;

    constructor(name: string, finish: Skin, guideLight = false) {
        this.part = {
            name,
            finish,
            kind: 'facets',
            vertices: [],
            indices: [],
            guideLight,
            material: guideLight || finish === 'truss' || finish === 'shell' ? 'matteMetal' : undefined,
        };
    }

    quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
        const { vertices, indices } = this.part;
        const i = vertices.length / 3;
        vertices.push(...a, ...b, ...c, ...d);
        indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }

    vertical(a: Vec2, b: Vec2, bottom: number, top: number) {
        this.quad(lift(a, bottom), lift(a, top), lift(b, top), lift(b, bottom));
    }

    // A two-sided diagonal or brace. A single face at catwalk distances.
    web(a: Vec3, b: Vec3, width: number) {
        const dx = b[0] - a[0],
            dz = b[2] - a[2];
        const horizontal = Math.hypot(dx, dz);
        const x = horizontal > 0.01 ? (dz * width) / horizontal : width;
        const z = horizontal > 0.01 ? (-dx * width) / horizontal : 0;
        this.quad(a, [a[0] + x, a[1], a[2] + z], [b[0] + x, b[1], b[2] + z], b);
    }
}

interface Section {
    /** First and last step edges, ordered along the seat row. */
    front: [Vec2, Vec2];
    rear: [Vec2, Vec2];
    y: number;
    rise: number;
    counts: number[];
    pitch: number;
    aisle?: number;
    ground?: boolean;
    portal?: boolean;
    rail?: boolean;
    split?: number;
}

export class Bowl {
    rows: SeatRow[] = [];
    parts: ProcPart[] = [];
    steps = new Panels('看台踏面', 'carpet');
    concrete = new Panels('看台樓板與牆身', 'concrete');
    panels = new Panels('環場飾板', 'panel');
    acoustic = new Panels('吸音頂棚', 'acoustic');
    shadow = new Panels('通道與包廂玻璃', 'shell');
    lamps = new Panels('低位引導燈', 'shell', true);
    webs = new Panels('屋架與護欄', 'truss');
    steel = lattice('環場欄杆與屋架');

    section({
        front,
        rear,
        y,
        rise,
        counts,
        pitch,
        ground,
        portal,
        rail = true,
        aisle = 1.15,
        split = 0,
    }: Section) {
        const steps = counts.length;
        const point = (side: number, row: number) => blend(front[side], rear[side], row / steps);
        const y0 = ground ? 0 : Math.max(0, y - 1.15);
        const last = y + rise * (steps - 1);
        const y1 = ground ? 0 : last - 1.25;
        const [a, b] = front,
            [d, c] = rear;
        // Only the exposed tread and riser for each step. A single sloping
        // soffit closes a suspended deck, independent of its number of rows.
        if (!ground) this.concrete.quad(lift(a, y0), lift(b, y0), lift(c, y1), lift(d, y1));
        this.concrete.vertical(d, c, y1, last);
        if (y > y0) this.concrete.vertical(a, b, y0, y);
        for (let i = 0; i < steps; i++) {
            const level = y + i * rise;
            const l = point(0, i),
                r = point(1, i);
            const nextL = point(0, i + 1),
                nextR = point(1, i + 1);
            this.steps.quad(lift(l, level), lift(nextL, level), lift(nextR, level), lift(r, level));
            if (i) this.concrete.vertical(l, r, level - rise, level);
            const lo = y0 + ((y1 - y0) * i) / steps,
                hi = y0 + ((y1 - y0) * (i + 1)) / steps;
            for (const [p, q] of [
                [l, nextL],
                [nextR, r],
            ]) {
                this.concrete.quad(
                    lift(p, p === l ? lo : hi),
                    lift(q, p === l ? hi : lo),
                    lift(q, level),
                    lift(p, level),
                );
            }
            const left = point(0, i + 0.5),
                right = point(1, i + 0.5);
            const width = Math.hypot(right[0] - left[0], right[1] - left[1]);
            const yaw = Math.atan2(left[1] - right[1], right[0] - left[0]);
            const n = counts[i];
            const gap = split && n > 3 ? split : 0;
            const spacing = Math.min(pitch, (width - aisle - gap) / Math.max(n, 1));
            if (n && spacing > 0) {
                const run = (num: number, offset: number) => {
                    const p = blend(left, right, 0.5 + offset / width);
                    this.rows.push({ center: lift(p, level), yaw, pitch: spacing, count: num });
                };
                if (gap) {
                    const half = Math.floor(n / 2);
                    run(half, -(gap + (n - half) * spacing) / 2);
                    run(n - half, (gap + half * spacing) / 2);
                } else run(n, 0);
            }
            if (i % 3 === 1 && width > 2.5) {
                this.lamps.vertical(
                    blend(l, r, 0.12 / width),
                    blend(l, r, 0.36 / width),
                    level - 0.088,
                    level - 0.03,
                );
            }
        }
        if (rail) {
            this.panels.vertical(a, b, y + 0.02, y + 0.38);
            this.steel.bar(lift(a, y + 0.84), lift(b, y + 0.84), 0.034);
            for (const t of [0.01, 0.33, 0.67, 0.99]) {
                const p = blend(a, b, t);
                this.steel.bar(lift(p, y + 0.3), lift(p, y + 0.84), 0.024);
            }
        }
        // A fascia and rear passage enclose the circulation space. The
        // doorway is slightly proud of the wall to avoid coplanar flicker.
        const length = Math.hypot(c[0] - d[0], c[1] - d[1]);
        const dx = (d[1] - c[1]) / length,
            dz = (c[0] - d[0]) / length;
        const behind = ([x, z]: Vec2, amount: number): Vec2 => [x + dx * amount, z + dz * amount];
        const left = behind(d, 0.44),
            right = behind(c, 0.44);
        this.steps.quad(lift(d, last), lift(left, last), lift(right, last), lift(c, last));
        this.acoustic.vertical(left, right, last - 0.04, last + 2.86);
        this.panels.vertical(left, right, last + 2.86, last + 3.02);
        if (portal) {
            // Recessed passage between banks, its lit lintel is a material
            // marker, never a per-door light or shadow pass.
            const half = Math.min(0.18, 1.4 / length);
            const u = behind(blend(d, c, 0.5 - half), 0.4),
                v = behind(blend(d, c, 0.5 + half), 0.4);
            this.shadow.vertical(u, v, last, last + 2.45);
            this.panels.vertical(u, v, last + 2.45, last + 2.6);
            this.lamps.vertical(
                behind(blend(u, v, 0.37), -0.02),
                behind(blend(u, v, 0.63), -0.02),
                last + 2.26,
                last + 2.36,
            );
            for (const p of [u, v]) this.steel.bar(lift(p, last), lift(p, last + 2.52), 0.05, 4);
        }
    }

    /** Keep the editor's downstage edge at z=0 for every configuration. */
    place(front: number, direction: 1 | -1): VenueAssembly {
        for (const part of [
            this.steps.part,
            this.concrete.part,
            this.panels.part,
            this.acoustic.part,
            this.shadow.part,
            this.lamps.part,
            this.webs.part,
            this.steel.part,
        ]) {
            if (part.indices.length) this.parts.push(part);
        }
        const place = (p: Vec3) => {
            p[0] *= direction;
            p[2] = (p[2] - front) * direction;
        };
        for (const part of this.parts) {
            if (part.kind === 'facets') {
                const v = part.vertices;
                for (let i = 0; i < v.length; i += 3) {
                    v[i] *= direction;
                    v[i + 2] = (v[i + 2] - front) * direction;
                }
            } else if (part.kind === 'box') {
                place(part.center);
                if (direction < 0) part.rotY = (part.rotY ?? 0) + Math.PI;
            }
        }
        for (const row of this.rows) {
            place(row.center);
            if (direction < 0) row.yaw += Math.PI;
        }
        return { parts: this.parts, rows: this.rows };
    }
}
