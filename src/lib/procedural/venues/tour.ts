import type { ProcPart, ProcVenueDef, Vec3, BoxPart } from '../types';
import { guideLights } from '../guide-lights';

// Concept venues only. All dimensions in metres; downstage edge at z=0.
function makeRoom(large: boolean): ProcVenueDef {
    const w = large ? 30 : 16,
        h = large ? 15 : 8;
    const rows = large ? 32 : 12,
        depth = Math.max(23, rows * 0.9 + 7);
    const parts: ProcPart[] = [];
    function box(name: string, center: Vec3, size: Vec3, options: Partial<BoxPart> = {}) {
        parts.push({ kind: 'box', name, center, size, ...options });
    }
    box('地板', [0, -0.1, depth / 2 - 6], [w, 0.2, depth + 12], { finish: 'concrete' });
    box('舞台', [0, 0.5, -5], [w * 0.8, 1, 10], { material: 'blackPlastic', finish: 'deck' });
    box('後幕', [0, h / 2, -11], [w, h, 0.15], { finish: 'drape' });
    box('後牆', [0, h / 2, depth], [w, h, 0.2]);
    for (const sign of [-1, 1]) {
        box('側牆', [(sign * w) / 2, h / 2, depth / 2 - 6], [0.2, h, depth + 12]);
        for (let z = -9; z < depth; z += 4)
            box('側柱', [sign * (w / 2 - 0.25), h / 2, z], [0.4, h, 0.55], {
                material: 'matteMetal',
                finish: 'panel',
            });
    }
    // Keep the editor's default eye (0,5,20) above the rows and inside the rear wall.
    // Continuous risers with access aisles between the three banks.
    const bank = (w - 5) / 3;
    for (const index of [-1, 0, 1]) {
        const x = index * (bank + 1.1);
        parts.push({
            kind: 'tiers',
            name: '觀眾席',
            path: [
                [x - bank / 2, 4],
                [x + bank / 2, 4],
            ],
            y: 0,
            rows,
            rowDepth: 0.9,
            riserHeight: large ? 0.17 : 0.16,
            baseY: 0,
            seats: { material: 'blackPlastic', pitch: 0.54 },
        });
    }
    const markers: Vec3[] = [];
    for (let i = 0; i < rows; i += large ? 4 : 3) {
        for (const side of [-1, 1])
            markers.push([side * (bank / 2 - 0.17), (i + 0.5) * (large ? 0.17 : 0.16), 3.99 + i * 0.9]);
    }
    parts.push(guideLights(markers));
    // The steel runs through the hanger lines, leaving the plan view open from above.
    const span = w * 0.9;
    const metal = { material: 'matteMetal', finish: 'truss' } as const;
    const steel = { material: 'matteMetal', finish: 'shell' } as const;
    for (let z = -8; z < depth; z += 7) {
        box('屋頂鋼樑', [0, h + 0.12, z], [w, 0.32, 0.12], steel);
        box('樑下翼板', [0, h - 0.05, z], [w, 0.025, 0.24], metal);
    }
    for (let i = -2; i <= 2; i++)
        box('屋頂縱樑', [i * span * 0.23, h + 0.33, (depth - 11) / 2], [0.12, 0.11, depth + 11], steel);
    for (const z of [-8, -1]) {
        const y = h - 1.1;
        for (const side of [-1, 1]) {
            for (const top of [-1, 1])
                box('桁架主弦', [0, y + top * 0.22, z + side * 0.22], [span, 0.065, 0.065], metal);
            const n = Math.ceil(span / 0.65),
                dx = span / n;
            for (let i = 0; i < n; i++)
                box(
                    '桁架斜撐',
                    [(i + 0.5) * dx - span / 2, y, z + side * 0.22],
                    [Math.hypot(dx, 0.44), 0.038, 0.038],
                    { ...metal, rotZ: (i % 2 ? 1 : -1) * Math.atan2(0.44, dx) },
                );
        }
        for (let i = -2; i <= 2; i++) {
            box('吊點', [i * span * 0.23, h - 0.14, z], [0.24, 0.17, 0.19], steel);
            box('吊索', [i * span * 0.23, y + 0.56, z], [0.025, 0.72, 0.025], metal);
            box('橫撐', [i * span * 0.23, y + 0.22, z], [0.06, 0.06, 0.5], metal);
        }
    }
    for (const sign of [-1, 1]) {
        const x = sign * w * 0.355;
        box('音響吊架', [x, h - 1.45, -1], [1.12, 0.14, 0.83], { material: 'matteMetal', finish: 'truss' });
        let y = h - 1.55,
            z = -1;
        const count = large ? 12 : 7;
        for (let i = 0; i < count; i++) {
            const a = 0.55 * (i / (count - 1)) ** 2;
            y -= 0.375 * Math.cos(a);
            z -= 0.375 * Math.sin(a);
            box('線陣列音箱', [x, y, z], [1.04, 0.34, 0.68], {
                rotX: a,
                material: 'blackPlastic',
                finish: 'shell',
            });
            box('音箱網罩', [x, y - 0.35 * Math.sin(a), z + 0.35 * Math.cos(a)], [0.96, 0.265, 0.025], {
                rotX: a,
                material: 'matteMetal',
                finish: 'grille',
            });
        }
        box('低音音箱', [x, 0.44, 0.6], [1.6, 0.88, 1], { material: 'blackPlastic', finish: 'grille' });
    }
    return {
        id: large ? 'tour-hall' : 'tour-club',
        name: large ? '巡演大型廳' : '小型展演廳',
        description: `舞台寬 ${w * 0.8} m · ${rows} 排座椅 · 雙桁架與線陣列音響`,
        reference: '概念配置，非實際場館量測或吊掛施工圖。',
        spec: { parts },
    };
}
export const CLUB = makeRoom(false);
export const HALL = makeRoom(true);
