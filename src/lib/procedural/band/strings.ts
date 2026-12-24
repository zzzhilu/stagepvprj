import { Euler, Vector3 } from 'three';
import { type KitMesh, type V, coal, rubber, maple, steel, ivory } from './mesh';
import type { Joints } from './orchestra';

type StringRole = 'violin' | 'viola' | 'cello' | 'doubleBass';
const walnut = 0x713929,
    ebony = 0x26201f;
const rib = [
    [0, 0],
    [0.14, 0.012],
    [0.23, 0.058],
    [0.284, 0.128],
    [0.299, 0.206],
    [0.278, 0.291],
    [0.229, 0.357],
    [0.23, 0.384],
    [0.179, 0.403],
    [0.154, 0.464],
    [0.16, 0.549],
    [0.205, 0.59],
    [0.202, 0.622],
    [0.246, 0.709],
    [0.249, 0.803],
    [0.21, 0.905],
    [0.143, 0.97],
    [0, 1],
];
// Tail at local y=0, neck toward +Y, soundboard facing +Z. The outline
// and fittings scale together, while bows, endpins and hands stay life size.
function body(m: KitMesh, role: StringRole, length: number, depth: number) {
    const small = role === 'violin' || role === 'viola';
    const colors = { violin: 0xb66834, viola: 0x974d2d, cello: 0x9f502b, doubleBass: 0x834529 };
    const side = rib.map(([x, y]) => [length * x, length * y]);
    const outline = side.concat(
        side
            .slice(1, -1)
            .reverse()
            .map(([x, y]) => [-x, y])
    );
    const face = depth * 0.5,
        bridge = face + length * 0.074;
    m.profile(walnut, outline, depth);
    // A shallow arch catches the work light and LED spill when viewed head on.
    m.rings(
        colors[role],
        rib.map(([x, y]) => [0, y * length, face, x * length, length * 0.027 * (1 - Math.pow(2 * y - 1, 4))]),
        12
    );
    m.box(maple, [0, 1.224 * length, face], [0.07 * length, 0.54 * length, 0.064 * length]);
    m.rod(
        ebony,
        [0, 0.58 * length, face + 0.034 * length],
        [0, 1.47 * length, face + 0.034 * length],
        0.055 * length,
        0.031 * length,
        8
    );
    m.rod(
        walnut,
        [0, 1.46 * length, face],
        [0, 1.59 * length, face - 0.027 * length],
        0.039 * length,
        0.034 * length
    );
    m.oval(
        colors[role],
        [0, 1.603 * length, face - 0.032 * length],
        [0.038 * length, 0.044 * length, 0.047 * length]
    );
    for (let i = 0; i < 4; i++) {
        const y = (1.475 + 0.03 * i) * length;
        m.rod(
            ebony,
            [0, y, face - 0.01 * length],
            [(i % 2 ? -1 : 1) * 0.084 * length, y, face - 0.01 * length],
            length * 0.008,
            length * 0.016
        );
    }
    m.rod(
        ebony,
        [0, 0.012 * length, face],
        [0, 0.31 * length, face + length * 0.042],
        length * 0.026,
        length * 0.054
    );
    m.box(maple, [0, length * 0.441, face + length * 0.038], [length * 0.148, length * 0.018, length * 0.076]);
    for (let i = -1.5; i <= 1.5; i++) {
        const mid: V = [length * 0.029 * i, length * 0.441, bridge];
        m.rod(steel, [mid[0], 0.28 * length, face + 0.054 * length], mid, 0.00095, 0.00095, 4);
        m.rod(steel, mid, [0.014 * length * i, 1.483 * length, face + length * 0.067], 0.00095, 0.00095, 4);
    }
    for (const s of [-1, 1]) {
        const z = face + 0.022 * length;
        m.rod(
            ebony,
            [s * 0.137 * length, 0.313 * length, z],
            [s * 0.102 * length, 0.537 * length, z],
            length * 0.01,
            length * 0.006
        );
        m.rod(
            ebony,
            [s * 0.137 * length, 0.313 * length, z],
            [s * 0.17 * length, 0.336 * length, z],
            length * 0.011,
            length * 0.009
        );
    }
    if (small) m.oval(rubber, [0.054, 0.041, face + 0.013], [0.046, 0.039, 0.012], [0, 0, -0.34]);
    return bridge;
}

function bow(m: KitMesh, x: number, y: number, z: number) {
    const end = x + (x > 0 ? -0.696 : 0.66);
    m.rod(ivory, [x, y, z], [end, y, z], 0.0031, 0.0025, 5);
    m.rod(walnut, [x, y, z + 0.022], [end, y, z + 0.014], 0.006, 0.0038);
    m.box(coal, [x, y, z + 0.009], [0.051, 0.015, 0.025]);
    m.box(maple, [end, y, z + 0.006], [0.011, 0.01, 0.017]);
}

export function playStrings(m: KitMesh, role: StringRole, hip: number): Joints {
    const bass = role === 'doubleBass',
        cello = role === 'cello',
        viola = role === 'viola';
    const length = bass ? 1.09 : cello ? 0.755 : viola ? 0.407 : 0.356;
    const origin: V = bass ? [0.39, 0.14 - hip, 0.39] : cello ? [0, 0.21 - hip, 0.49] : [0.02, 0.5, 0.116];
    const rotation: V = bass
        ? [-0.195, -0.43, 0.091]
        : cello
          ? [-0.26, -0.077, -0.133]
          : [-1.19, -0.22, viola ? -2.08 : -2.16];
    const euler = new Euler(...rotation);
    const point = (x: number, y: number, z: number): V =>
        new Vector3(x, y, z)
            .applyEuler(euler)
            .add(new Vector3(...origin))
            .toArray();
    const depth = bass ? 0.202 : cello ? 0.126 : 0.045;
    if (bass || cello) {
        const pin: V = [bass ? 0.402 : -0.025, 0.012 - hip, bass ? 0.419 : 0.546];
        m.rod(steel, pin, origin, 0.007, 0.012);
        m.oval(rubber, pin, [0.02, 0.012, 0.02]);
    }
    const grip = bass ? -0.034 : cello ? -0.308 : viola ? 0.22 : 0.274;
    const bowAt = length * (bass ? 0.745 : cello ? 0.547 : 0.579);
    let bridge = 0;
    m.at(origin, rotation, () => {
        bridge = body(m, role, length, depth);
        if (!bass) bow(m, grip, bowAt, bridge + 0.004);
    });
    const left = point(0.019, length * (cello ? 1.185 : bass ? 1.34 : 1.216), depth * 0.5);
    const right = point(grip, bowAt, bridge + 0.016);
    if (bass) return [[-0.08, 0.199, 0.347], right, [0.406, 0.402, 0.137], left];
    if (cello) return [[-0.293, 0.228, 0.271], right, [0.318, 0.252, 0.151], left];
    return [[-0.2, 0.322, 0.296], right, [0.374, 0.262, 0.157], left];
}
