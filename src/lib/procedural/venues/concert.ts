import { lattice } from '../lattice';
import type { BoxPart, ProcVenueDef, Vec2, Vec3, VenueAssembly, VenueOptions } from '../types';
import { arenaHouse } from './arena-house';
import { Bowl, Panels, sides } from './bowl';
import { concertFloor } from './concert-floor';
import { domeHouse } from './dome-house';
import { ARENA, DOME, concertPlan, concertPlans, type ConcertPlan } from './layouts';

function box(name: string, center: Vec3, size: Vec3, finish: BoxPart['finish'], rotX = 0, rotY = 0): BoxPart {
    return {
        kind: 'box',
        name,
        center,
        size,
        finish,
        rotX,
        rotY,
        material: finish === 'deck' ? 'blackPlastic' : 'matteMetal',
    };
}

function showDeck(scene: VenueAssembly, plan: ConcertPlan) {
    const [w, d, h] = plan.stage;
    scene.parts.push(
        box('參考舞台', [0, h / 2, -d / 2], [w, h, d], 'deck'),
        box('台口包邊', [0, h - 0.11, 0.022], [w, 0.085, 0.044], 'panel'),
        box('台口黑裙', [0, (h - 0.22) / 2, 0.026], [w, h - 0.22, 0.04], 'drape'),
    );
    for (const side of sides) {
        for (let i = 0; i < 6; i++) {
            const height = ((i + 1) * h) / 7;
            scene.parts.push(
                box(
                    '上台階梯',
                    [side * (w / 2 + 1.76 - i * 0.32), height / 2, -d * 0.73],
                    [0.32, height, 1.62],
                    'carpet',
                ),
            );
        }
    }
}

function showRig(scene: VenueAssembly, plan: ConcertPlan, dome: boolean) {
    const center = plan.id === 'center';
    const [w, d] = plan.stage;
    const grid = lattice('巡演子架 · 配置示意');
    const h = dome ? 22 : 17.6;
    const x = w / 2 + 2.2,
        back = -d - (center ? 1.65 : 0),
        front = center ? 1.65 : -1.1;
    const width = 0.54;
    for (const z of [back, -d / 2, front]) {
        grid.girder(false, z, -x - width / 2, x + width / 2, h, width, 0.61);
        for (const q of [-x, -x / 2, 0, x / 2, x]) {
            const local = plan.front + z * (plan.reversed ? -1 : 1);
            const top = dome ? (Math.abs(local - 65.15) < 15.19 ? 40 : 62.5) : 26;
            grid.bar([q, h + 0.56, z], [q, top, z], 0.017);
        }
    }
    for (const side of sides) {
        grid.girder(true, side * x, back + width / 2, front - width / 2, h, width, 0.61);
        for (const z of [front, -d / 2, back]) {
            for (let i = 0; i < 5; i++) {
                const px = side * (1.6 + 2.38 * i);
                scene.parts.push(
                    box('燈具外殼', [px, h - 0.31, z], [0.46, 0.53, 0.5], 'shell'),
                    box('燈具鏡框', [px, h - 0.54, z + 0.13], [0.36, 0.19, 0.34], 'grille', -0.31),
                );
            }
        }
    }
    scene.parts.push(grid.part);
}

// All speaker arrays are touring examples. Share one grille/metal batch,
// including the curved lower cabinets and their suspension hardware.
function arrays(scene: VenueAssembly, plan: ConcertPlan, dome: boolean) {
    const [w, d] = plan.stage;
    const center = plan.id === 'center';
    const hanger = lattice('巡演 PA 吊索');
    for (const side of sides) {
        for (const direction of center ? sides : [1]) {
            const x = side * (w / 2 + 2.2);
            const z0 = center ? -d / 2 + direction * (d / 2 + 1.65) : -1.1;
            const rot = direction < 0 ? Math.PI : 0;
            let y = dome ? 16.35 : 13.84,
                z = 0;
            for (const s of sides) {
                hanger.bar([x + s * 0.22, dome ? 22 : 17.6, z0], [x + s * 0.65, y, z0], 0.028);
            }
            scene.parts.push(box('喇叭吊框', [x, y, z0], [1.66, 0.13, 0.77], 'truss'));
            const n = dome ? 18 : 14;
            for (let i = 0; i < n; i++) {
                const tilt = -0.08 + 1.16 * (i / (n - 1)) ** 2;
                const c = Math.cos(tilt),
                    s = Math.sin(tilt);
                const cy = y - 0.195 * c,
                    cz = z0 + direction * (z - 0.195 * s);
                scene.parts.push(
                    box('線陣列', [x, cy, cz], [1.54, 0.36, 0.51], 'shell', tilt, rot),
                    box(
                        '金屬網罩',
                        [x, cy - s * 0.27, cz + direction * c * 0.27],
                        [1.46, 0.317, 0.03],
                        'grille',
                        tilt,
                        rot,
                    ),
                );
                y -= 0.39 * c;
                z -= 0.39 * s;
            }
            for (let i = 0; i < 4; i++) {
                const px = side * (w / 2 - 1.3 - i * 1.14);
                const pz = direction > 0 ? 0.56 : -d - 0.56;
                scene.parts.push(
                    box('低音箱', [px, 0.39, pz], [1.12, 0.76, 0.88], 'shell'),
                    box('低音箱網罩', [px, 0.4, pz + direction * 0.46], [1.05, 0.68, 0.042], 'grille'),
                );
            }
        }
    }
    scene.parts.push(hanger.part);
}

function standing(scene: VenueAssembly) {
    // The six fields on DD-VM-11 mark standing space, not fixed chairs.
    const outlines: Vec2[][] = [
        [
            [2.3, 6.15],
            [20.8, 6.15],
            [20.8, 43.65],
            [2.3, 43.65],
        ],
        [
            [25.5, 7.95],
            [29, 8.95],
            [47, 17.95],
            [47, 43.95],
            [25.5, 43.95],
        ],
        [
            [9.2, 48.45],
            [27.2, 48.45],
            [27.2, 76.45],
            [13.2, 96.45],
            [9.2, 96.45],
        ],
    ];
    for (const side of sides) {
        for (const outline of outlines) {
            const path: Vec2[] = outline.map(([x, z]) => [side * x, z]);
            scene.parts.push(
                {
                    kind: 'wall',
                    name: '站席區界',
                    path,
                    closed: true,
                    y: 0,
                    height: 0.88,
                    thickness: 0.08,
                    finish: 'shell',
                },
                {
                    kind: 'wall',
                    name: '站席圍欄扶手',
                    path,
                    closed: true,
                    y: 0.88,
                    height: 0.07,
                    thickness: 0.11,
                    finish: 'truss',
                },
            );
        }
    }
}

function arenaFloor(scene: VenueAssembly, center: boolean) {
    // No B1 retractable seats. Loose chairs are a separate, removable option.
    for (const s of sides) {
        for (const dir of center ? sides : [1]) {
            for (const start of center ? [4.4, 16.5] : [5, 17.2, 29.4, 41.6]) {
                for (let i = 0; i < 10; i++) {
                    const z = start + i * 0.92;
                    const blocks = z > 47 || (center && z > 20) ? [6.05] : [6.05, 15.1];
                    for (const x of blocks) {
                        scene.rows.push({
                            center: [s * x, 0, dir === 1 ? z : -16 - z],
                            yaw: dir === 1 ? 0 : Math.PI,
                            count: x > 10 ? 12 : 18,
                            pitch: 0.47,
                        });
                    }
                }
            }
        }
        if (center) {
            for (let i = 0; i < 6; i++) {
                scene.rows.push({
                    center: [s * (12.1 + 0.93 * i), 0, -8],
                    yaw: (s * Math.PI) / 2,
                    count: 30,
                    pitch: 0.47,
                });
            }
        }
    }
}

function rowBases(scene: VenueAssembly) {
    const bases = new Panels('座椅底架與接觸暗面', 'shell');
    for (const {
        center: [x, y, z],
        pitch,
        count,
        yaw,
    } of scene.rows) {
        const c = Math.cos(yaw),
            s = Math.sin(yaw);
        const half = (count * pitch - 0.055) / 2;
        const p = (u: number, v: number, h: number): Vec3 => [x + u * c + v * s, y + h, z - u * s + v * c];
        // One narrow rail and one contact plane per run, not per chair.
        // Break at aisles and keep the outer edges inside the row tread.
        bases.quad(p(-half, 0.085, 0.22), p(half, 0.085, 0.22), p(half, 0.085, 0.41), p(-half, 0.085, 0.41));
        bases.quad(p(-half, -0.2, 0.007), p(-half, 0.23, 0.007), p(half, 0.23, 0.007), p(half, -0.2, 0.007));
    }
    scene.parts.push(bases.part);
}

function assemble(id: string, options: VenueOptions): VenueAssembly {
    const plan = concertPlan(id, options.venueLayout)!;
    const dome = id === DOME;
    const room = new Bowl();
    const { venueOverhead = false, venuePA = false, venueStage = true, venueFloor = true } = options;
    if (dome) domeHouse(room, venueOverhead);
    else arenaHouse(room, venueOverhead);
    const scene = room.place(plan.front, plan.reversed ? -1 : 1);
    if (venueStage) showDeck(scene, plan);
    if (venueOverhead) showRig(scene, plan, dome);
    if (venuePA) arrays(scene, plan, dome);
    if (venueFloor) {
        if (!dome) arenaFloor(scene, plan.id === 'center');
        else if (plan.id === 'standing') standing(scene);
        else concertFloor(plan.id, plan.stage[1], scene.rows);
    }
    rowBases(scene);
    return scene;
}

function spec(id: string) {
    return { parts: [], layouts: concertPlans(id), assemble: (options: VenueOptions) => assemble(id, options) };
}

export const TAIPEI_DOME: ProcVenueDef = {
    id: DOME,
    name: '臺北大巨蛋',
    description: '內野遠端、近端、中央四面、外野劇場 · 可切換排椅與站席',
    reference: '依三視圖、座椅圖與演唱會配置圖建模。屋頂曲面、舞台與巡演設備為示意。',
    spec: spec(DOME),
};

export const TAIPEI_ARENA: ProcVenueDef = {
    id: ARENA,
    name: '臺北小巨蛋',
    description: '76 × 41.5 m · B1 伸縮椅收合 · 遠端、中央四面',
    reference: '小巨蛋場地公告版1（無使用 B1 伸縮座椅）。三樓、剖面、吊掛位置與排椅為示意。',
    spec: spec(ARENA),
};
