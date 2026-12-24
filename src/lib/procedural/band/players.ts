import { KitMesh, type V, coal, steel, rubber, maple, cherry, ivory, brass } from './mesh';
import { type KitId, withChair } from '../../stage-kit';
import { microphone } from './instruments';
import { chair, playOrchestra, type Joints } from './orchestra';

// All performers use the same achromatic palette. The silhouette, gesture
// and instrument carry the role, including in projects saved before this change.
const skin = 0xb6b6b6,
    coat = 0x969696,
    pants = 0x787878,
    shoes = 0x555555;

function limb(m: KitMesh, color: number, a: V, b: V, c: V, shoulder: number, joint: number, wrist: number) {
    const between = (from: V, to: V, t: number): V => [
        from[0] + (to[0] - from[0]) * t,
        from[1] + (to[1] - from[1]) * t,
        from[2] + (to[2] - from[2]) * t,
    ];
    const radius = shoulder / Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    m.sweep(color, [
        [between(a, b, -radius), 0],
        [between(a, b, -0.76 * radius), 0.68 * shoulder],
        [between(a, b, -0.38 * radius), 0.93 * shoulder],
        [a, shoulder],
        [between(a, b, 0.39), 0.93 * shoulder],
        [between(a, b, 0.82), 1.03 * joint],
        [b, joint],
        [between(b, c, 0.2), 1.02 * joint],
        [between(b, c, 0.54), 0.94 * joint],
        [between(b, c, 0.96), wrist],
        [c, wrist],
    ]);
}

function guitar(m: KitMesh, bass: boolean) {
    const length = bass ? 0.912 : 0.762;
    m.rod(shoes, [-0.292, 0.971, 0.197], [0.127, 1.411, 0.136], 0.022);
    m.rod(shoes, [0.127, 1.411, 0.136], [0.138, 1.439, -0.058], 0.023);
    m.at([-0.141, 0.986, 0.204], [0, 0, bass ? 0.395 : 0.349], () => {
        const color = bass ? 0x3eab99 : cherry;
        m.profile(
            color,
            [
                [-0.242, 0.054],
                [-0.193, 0.133],
                [-0.107, 0.171],
                [-0.017, 0.146],
                [0.071, 0.104],
                [0.195, 0.158],
                [0.259, 0.127],
                [0.155, 0.054],
                [0.139, 0.012],
                [0.131, -0.048],
                [0.217, -0.099],
                [0.163, -0.143],
                [0.051, -0.088],
                [-0.069, -0.163],
                [-0.181, -0.144],
                [-0.239, -0.066],
            ],
            0.061
        );
        m.box(maple, [(length + 0.082) / 2, 0, 0], [length - 0.082, 0.063, 0.047]);
        m.box(0x563a33, [(length + 0.082) / 2, 0, 0.025], [length - 0.082, 0.058, 0.008]);
        m.oval(bass ? coal : ivory, [0.009, -0.016, 0.032], [0.139, 0.094, 0.007]);
        m.box(steel, [-0.125, 0, 0.041], [0.028, 0.079, 0.019]);
        for (let k = 0; k < 2; k++) m.box(rubber, [0.013 + k * 0.082, 0, 0.041], [0.024, 0.083, 0.014]);
        for (let k = 0; k < 11; k++)
            m.box(steel, [0.155 + Math.pow(k / 11, 1.3) * (length - 0.155), 0, 0.031], [0.002, 0.056, 0.003]);
        for (const y of [-0.018, 0, 0.018])
            m.box(brass, [(length - 0.13) * 0.5, y, 0.052], [length + 0.13, 0.0014, 0.0014]);
        m.box(maple, [length + 0.058, 0, 0], [0.139, 0.071, 0.038], [0, 0, 0.125]);
        for (let i = 0; i < 4; i++) m.box(steel, [length + 0.012 + i * 0.031, 0.047, 0], [0.015, 0.025, 0.019]);
    });
}

// Characters share the same skeleton dimensions. The key poses are made for
// the actual instrument contact points, including seat, pedal and key height.
export function player(m: KitMesh, role: KitId) {
    const drum = role === 'drummer' || role === 'drumsOnly';
    const piano = role === 'piano' || role === 'pianist';
    const keys = role === 'keys' || role === 'keyboardist';
    const dancing = role === 'dancer' || role === 'turn';
    const sitting = drum || piano || withChair.has(role);
    const hip = drum ? 0.618 : sitting ? 0.552 : 0.93;
    const bowed = role === 'violin' || role === 'viola';
    const cello = role === 'cello';
    if (withChair.has(role)) chair(m);
    const z = drum ? -0.515 : piano ? -0.705 : keys ? -0.483 : 0;
    const lean = drum ? 0.096 : piano || keys ? 0.073 : 0;
    const cx = role === 'turn' ? 0.111 : role === 'dancer' ? -0.077 : 0;
    m.at([0, hip, z], [0, 0, 0], () => {
        m.oval(pants, [0, 0, 0], [0.18, 0.119, 0.123]);
        for (const s of [-1, 1]) {
            const footX =
                s *
                (drum ? 0.238 : piano ? 0.12 : role === 'singer' ? 0.209 : dancing ? 0.402 : cello ? 0.25 : 0.179);
            const footZ = sitting
                ? 0.312
                : role === 'dancer'
                  ? s * 0.179
                  : role === 'turn'
                    ? -s * 0.18
                    : s * 0.063;
            const knee: V = [
                s * (drum ? 0.223 : dancing ? 0.274 : cello ? 0.26 : 0.135),
                sitting ? 0.496 - hip : -0.445,
                sitting ? 0.373 : footZ * 0.65 + 0.06,
            ];
            const ankle: V = [footX, 0.078 - hip, footZ];
            limb(m, pants, [s * 0.095, 0, 0], knee, ankle, 0.088, 0.067, 0.044);
            m.at([footX, -hip, footZ], [0, 0.17 * s, 0], () => {
                m.oval(shoes, [0, 0.062, 0.039], [0.061, 0.05, 0.132], [0.095, 0, 0]);
                m.oval(shoes, [0, 0.022, 0.043], [0.063, 0.022, 0.136], undefined, 8);
                m.oval(shoes, [0, 0.071, 0], [0.055, 0.058, 0.071], undefined, 6);
            });
        }
        m.rings(
            coat,
            [
                [0, -0.025, 0, 0.17, 0.126],
                [0, 0.025, 0, 0.186, 0.138],
                [cx * 0.29, 0.165, lean * 0.29, 0.154, 0.12],
                [cx * 0.78, 0.341, lean * 0.78, 0.193, 0.137],
                [cx, 0.438, lean, 0.219, 0.116],
                [cx, 0.477, lean, 0.2, 0.104],
                [cx, 0.515, lean, 0.083, 0.078],
                [cx, 0.52, lean, 0.043, 0.059],
            ],
            12
        );
        m.rod(skin, [cx, 0.457, lean], [cx, 0.583, lean + 0.021], 0.061, 0.056);
        m.oval(coat, [cx, 0.503, lean], [0.101, 0.027, 0.081]);
        // A gently tapered, uninterrupted surface. No face, hair, hats or jewellery.
        m.at(
            [cx + (bowed ? 0.025 : 0), bowed ? 0.655 : 0.673, lean + (bowed ? 0.056 : 0.025)],
            [
                bowed ? 0.225 : drum || piano || keys || cello ? 0.19 : 0.033,
                bowed ? 0.45 : role === 'guitar' ? 0.258 : 0,
                bowed ? -0.18 : 0,
            ],
            () => {
                m.rings(
                    skin,
                    [
                        [0, -0.121, 0.044, 0, 0],
                        [0, -0.115, 0.038, 0.037, 0.037],
                        [0, -0.087, 0.019, 0.067, 0.073],
                        [0, -0.035, 0.005, 0.087, 0.099],
                        [0, 0.029, 0, 0.093, 0.108],
                        [0, 0.081, -0.003, 0.084, 0.094],
                        [0, 0.115, -0.005, 0.062, 0.07],
                        [0, 0.133, -0.007, 0.035, 0.04],
                        [0, 0.14, -0.007, 0, 0],
                    ],
                    14
                );
            }
        );
        let arms: Joints = playOrchestra(m, role, hip) ?? [
            [-0.244, 0.16, 0.02],
            [-0.249, -0.119, 0.105],
            [0.244, 0.16, 0.02],
            [0.249, -0.119, 0.105],
        ];
        if (drum)
            arms = [
                [-0.298, 0.23, 0.169],
                [-0.257, 0.32, 0.417],
                [0.307, 0.228, 0.121],
                [0.196, 0.29, 0.405],
            ];
        else if (piano || keys) {
            const h = piano ? 0.227 : 0.095;
            arms = [
                [-0.251, h, 0.137],
                [-0.185, h, 0.375],
                [0.233, h, 0.137],
                [0.164, h, 0.375],
            ];
        } else if (role === 'bass' || role === 'guitar')
            arms = [
                [-0.316, 0.205, 0.146],
                [-0.153, 0.08, 0.278],
                [0.386, 0.178, 0.086],
                [0.367, role === 'bass' ? 0.276 : 0.236, 0.244],
            ];
        else if (role === 'singer')
            arms = [
                [-0.227, 0.308, 0.208],
                [-0.065, 0.576, 0.244],
                [0.362, 0.257, 0.118],
                [0.549, 0.225, 0.252],
            ];
        else if (role === 'backing')
            arms = [
                [-0.186, 0.26, 0.164],
                [0, 0.382, 0.235],
                [0.247, 0.176, 0.057],
                [0.12, 0.047, 0.22],
            ];
        else if (role === 'dancer')
            arms = [
                [-0.515, 0.561, 0.012],
                [-0.759, 0.721, -0.043],
                [0.33, 0.368, 0.057],
                [0.577, 0.258, 0.118],
            ];
        else if (role === 'turn')
            arms = [
                [-0.292, 0.238, 0.14],
                [-0.035, 0.225, 0.255],
                [0.495, 0.667, 0.017],
                [0.529, 0.958, 0.025],
            ];
        for (const [i, side] of ([-1, 1] as const).entries()) {
            const a: V = [cx + side * 0.182, 0.435, lean],
                b = arms[i * 2],
                c = arms[i * 2 + 1];
            limb(m, coat, a, b, c, 0.072, 0.05, 0.032);
            m.oval(skin, c, [0.04, 0.049, 0.046]);
            if (drum)
                m.rod(
                    maple,
                    [c[0], c[1] + 0.014, c[2] - 0.063],
                    [side * 0.185, side > 0 ? 0.062 : 0.19, 0.613],
                    0.008
                );
        }
        if (role === 'singer') {
            m.rod(coal, [-0.095, 0.537, 0.29], [0, 0.628, 0.194], 0.021, 0.025);
            m.oval(steel, [0, 0.642, 0.171], [0.031, 0.033, 0.03]);
        }
    });
    if (role === 'backing') m.at([0, 0, 0.241], [0, 0, 0], () => microphone(m));
    if (role === 'guitar' || role === 'bass') guitar(m, role === 'bass');
}
