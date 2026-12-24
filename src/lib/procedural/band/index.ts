import * as T from 'three';
import type { KitId } from '../../stage-kit';
import { KitMesh, coal, grille, rubber, slate, steel, brass, ivory } from './mesh';
import { grand, keys, drums, microphone } from './instruments';
import { player } from './players';
import { chair, musicStand } from './orchestra';

function cabinet(m: KitMesh, bass: boolean) {
    const w = bass ? 0.688 : 0.78,
        h = bass ? 0.91 : 0.748,
        d = bass ? 0.47 : 0.377;
    m.box(coal, [0, h / 2, 0], [w, h, d]);
    m.box(bass ? steel : brass, [0, h / 2, d / 2], [w - 0.06, h - 0.06, 0.015]);
    m.box(grille, [0, h / 2, d / 2 + 0.01], [w - 0.073, h - 0.073, 0.016]);
    for (const x of [-1, 1])
        for (const y of [-1, 1]) {
            const a = w * 0.207 * x,
                b = h * (0.5 + y * 0.211);
            m.rod(slate, [a, b, d / 2 + 0.019], [a, b, d / 2 + 0.022], 0.133, 0.133, 12);
            m.rod(coal, [a, b, d / 2 + 0.023], [a, b, d / 2 + 0.026], 0.054, 0.054, 10);
        }
    m.box(ivory, [0, h - 0.09, d / 2 + 0.023], [0.133, 0.021, 0.014]);
    m.box(rubber, [0, h + 0.099, 0], [w - 0.054, 0.194, d - 0.07]);
    m.box(bass ? slate : 0x9e8459, [0, h + 0.066, (d - 0.064) / 2], [w - 0.114, 0.057, 0.01]);
    for (let i = 0; i < 8; i++) {
        const a = (i - 3.5) * 0.054;
        m.rod(rubber, [a, h + 0.064, d / 2 - 0.03], [a, h + 0.064, d / 2 - 0.01], 0.013);
    }
    for (const s of [-1, 1]) {
        m.box(slate, [(s * w) / 2, 0.42, 0], [0.016, 0.18, 0.159]);
        m.box(rubber, [s * (w / 2 + 0.01), 0.42, 0], [0.016, 0.15, 0.12]);
    }
}
function deck(m: KitMesh) {
    m.box(0x343943, [0, 0.956, 0], [1, 0.088, 1]);
    m.box(0x626974, [0, 0.878, 0], [0.995, 0.07, 0.996]);
    m.box(0x16181e, [0, 0.424, 0], [0.974, 0.848, 0.955]);
    for (const s of [-1, 1]) {
        for (let i = 0; i < 10; i++) m.box(0x21232b, [(i - 4.5) * 0.094, 0.422, s * 0.478], [0.029, 0.82, 0.008]);
        for (const side of [-1, 1]) {
            m.box(steel, [s * 0.46, 0.88, 0.493 * side], [0.044, 0.052, 0.014]);
            m.box(slate, [s * 0.461, 0.42, side * 0.461], [0.021, 0.84, 0.037]);
        }
    }
}
export function buildKit(id: KitId) {
    const m = new KitMesh();
    switch (id) {
        case 'chair':
            chair(m);
            break;
        case 'musicStand':
            musicStand(m);
            break;
        case 'amp':
        case 'bassAmp':
            cabinet(m, id === 'bassAmp');
            break;
        case 'rack':
            m.box(coal, [0, 0.461, 0], [0.57, 0.922, 0.55]);
            for (const i of [-1, 1])
                for (const j of [-1, 1]) m.box(steel, [0.281 * i, 0.46, 0.268 * j], [0.019, 0.92, 0.022]);
            for (let i = 0; i < 8; i++) {
                m.box(grille, [0, 0.085 + i * 0.106, 0.276], [0.49, 0.085, 0.016]);
                m.box(0x87d8c7, [-0.145, 0.085 + i * 0.106, 0.29], [0.117, 0.027, 0.012]);
                for (let k = 0; k < 5; k++)
                    m.box(rubber, [0.023 + k * 0.042, 0.085 + i * 0.106, 0.29], [0.021, 0.021, 0.012]);
            }
            break;
        case 'wedge':
            // Speaker faces upstage, toward the player.
            m.at([0, 0, 0], [0, Math.PI / 2, 0], () =>
                m.profile(
                    coal,
                    [
                        [-0.202, 0],
                        [0.243, 0],
                        [0.223, 0.072],
                        [-0.09, 0.331],
                        [-0.225, 0.247],
                    ],
                    0.585
                )
            );
            m.box(grille, [0, 0.207, -0.074], [0.527, 0.024, 0.37], [-0.69, 0, 0]);
            m.box(steel, [0, 0.113, 0.227], [0.09, 0.014, 0.008]);
            break;
        case 'mic':
        case 'boom':
            microphone(m, id === 'boom');
            break;
        case 'deck':
            deck(m);
            break;
        case 'kit':
        case 'drummer':
            drums(m);
            if (id === 'drummer') player(m, id);
            break;
        case 'grand':
        case 'piano':
            grand(m);
            if (id === 'piano') player(m, id);
            break;
        case 'keyboard':
        case 'keys':
            keys(m);
            if (id === 'keys') player(m, id);
            break;
        default:
            player(m, id);
    }
    return m.seal();
}

// One immutable copy of each preset per tab. Release GPU buffers with the
// last visible copy. Thumbnails use the same small, bounded CPU catalogue.
const cache = new Map<KitId, T.BufferGeometry>();
const users = new WeakMap<T.BufferGeometry, number>();
export function kitGeometry(id: KitId) {
    if (!cache.has(id)) cache.set(id, buildKit(id));
    return cache.get(id)!;
}
export function retainGeometry(g: T.BufferGeometry) {
    users.set(g, (users.get(g) ?? 0) + 1);
    return () => {
        const count = (users.get(g) ?? 1) - 1;
        users.set(g, count);
        if (!count) g.dispose();
    };
}
