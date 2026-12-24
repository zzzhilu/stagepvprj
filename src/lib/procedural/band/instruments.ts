import { KitMesh, tripod, type V, brass, coal, grille, ivory, maple, rubber, slate, steel } from './mesh';

export function drums(m: KitMesh) {
    const lacquer = 0x2d7380;
    // Drums are along local +Y. Turn the kick to face the audience.
    function drum(x: number, y: number, z: number, r: number, h: number, kick = false) {
        m.at([x, y, z], [kick ? Math.PI / 2 : 0, 0, 0], () => {
            m.rod(lacquer, [0, -h / 2, 0], [0, h / 2, 0], r, r, 14);
            for (const sign of [-1, 1]) {
                const a = (sign * h) / 2;
                m.rod(steel, [0, a - 0.014, 0], [0, a + 0.014, 0], r + 0.008, r + 0.008, 14);
                m.rod(
                    kick ? coal : ivory,
                    [0, a + 0.015 * sign, 0],
                    [0, a + 0.018 * sign, 0],
                    r - 0.012,
                    r - 0.012,
                    14
                );
            }
            for (let i = 0; i < 6; i++) {
                const a = (i * Math.PI) / 3,
                    x = r * Math.cos(a),
                    z = r * Math.sin(a);
                m.rod(steel, [x, -h * 0.46, z], [x, h * 0.46, z], 0.007, 0.007, 4);
            }
            if (kick) {
                m.rod(rubber, [0.1, -0.1, h / 2 + 0.019], [0.1, -0.1, h / 2 + 0.022], 0.062, 0.062, 10);
                m.box(steel, [0, 0.15, h / 2 + 0.02], [0.12, 0.016, 0.004]);
            }
        });
    }
    drum(0, 0.298, 0.29, 0.29, 0.47, true);
    for (const sign of [-1, 1]) {
        m.rod(steel, [sign * 0.21, 0.28, 0.39], [sign * 0.34, 0.009, 0.5], 0.013);
        drum(sign * 0.17, 0.72, 0.18, sign > 0 ? 0.16 : 0.146, 0.218);
        m.rod(steel, [0, 0.56, 0.22], [sign * 0.17, 0.67, 0.18], 0.018);
    }
    tripod(m, 0.29, -0.175, 0.62, 0.19);
    drum(0.29, 0.615, -0.175, 0.177, 0.14);
    drum(-0.49, 0.469, -0.035, 0.207, 0.394);
    for (const x of [-0.66, -0.32]) m.rod(steel, [x, 0.01, 0.076], [x, 0.6, 0.076], 0.012);
    for (const [x, y, z, r] of [
        [-0.68, 1.195, 0.35, 0.283],
        [0.645, 1.275, 0.38, 0.245],
        [-0.72, 0.997, -0.21, 0.22],
        [0.6, 0.91, -0.238, 0.186],
    ]) {
        tripod(m, x, z, y + 0.048, 0.224);
        m.at([x, y, z], [0.055, 0, Math.sign(x) * 0.15], () => {
            m.rod(brass, [0, 0, 0], [0, 0.026, 0], r, r * 0.22, 16);
            m.rod(0xffcf86, [0, 0.026, 0], [0, 0.054, 0], r * 0.22, 0.014, 10);
            m.rod(coal, [0, 0.052, 0], [0, 0.082, 0], 0.014);
            if (y < 0.95) m.rod(brass, [0, -0.035, 0], [0, -0.015, 0], r, r * 0.4, 16);
        });
    }
    tripod(m, 0, -0.515, 0.51);
    m.rod(coal, [0, 0.49, -0.515], [0, 0.552, -0.515], 0.165, 0.165, 12);
}

function manual(m: KitMesh, x: number, y: number, z: number, width: number, count: number) {
    const pitch = width / count;
    m.box(ivory, [x, y, z], [width, 0.033, 0.143]);
    for (let k = 0; k < count - 1; k++) {
        const dx = x - width / 2 + (k + 1) * pitch;
        m.box(slate, [dx, y + 0.016, z - 0.045], [0.0018, 0.002, 0.054]);
        if (k % 7 !== 2 && k % 7 !== 6) m.box(rubber, [dx, y + 0.026, z + 0.026], [pitch * 0.57, 0.021, 0.087]);
    }
}
export function keys(m: KitMesh) {
    for (const s of [-1, 1]) {
        const x = s * 0.42;
        m.box(rubber, [x, 0.023, 0], [0.065, 0.046, 0.57]);
        m.rod(grille, [x, 0.04, -0.072], [-x, 0.895, -0.072], 0.028);
        m.rod(coal, [x, 0.04, 0.11], [-x, 0.912, 0.11], 0.022);
        m.rod(slate, [x, 0.86, 0.213], [x, 1.133, 0.224], 0.023);
        m.box(coal, [x, 1.114, 0.225], [0.055, 0.055, 0.278]);
    }
    for (const layer of [0, 1]) {
        m.at([0, 0.922 + layer * 0.236, layer * 0.247], [layer * -0.15, 0, 0], () => {
            m.box(layer ? slate : 0x963c39, [0, 0, 0], [1.34 - layer * 0.21, 0.097, 0.325]);
            manual(m, 0, 0.05, -0.08, 1.19 - layer * 0.21, layer ? 36 : 44);
            m.box(0x8dd2d9, [0.01, 0.052, 0.068], [0.094, 0.006, 0.043]);
            for (let k = 0; k < 8; k++) m.box(coal, [0.133 + k * 0.033, 0.059, 0.064], [0.015, 0.018, 0.025]);
            m.box(ivory, [0.36, 0.008, 0.163], [0.123, 0.019, 0.004]);
        });
    }
}
export function grand(m: KitMesh) {
    const rim = [
        [-0.775, -0.234],
        [0.775, -0.234],
        [0.775, 0.155],
        [0.69, 0.38],
        [0.48, 0.58],
        [0.32, 0.89],
        [0.265, 1.354],
        [0.162, 1.605],
        [-0.03, 1.747],
        [-0.31, 1.794],
        [-0.53, 1.758],
        [-0.719, 1.61],
        [-0.775, 1.33],
    ];
    for (const [x, z] of [
        [-0.658, -0.052],
        [0.658, -0.052],
        [-0.335, 1.465],
    ]) {
        m.rod(coal, [x, 0.065, z], [x, 0.681, z], 0.039, 0.083, 5);
        m.box(brass, [x, 0.06, z], [0.077, 0.062, 0.081]);
        m.rod(rubber, [x - 0.03, 0.031, z], [x + 0.03, 0.031, z], 0.031, 0.031, 8);
    }
    m.at([0, 0.773, 0], [Math.PI / 2, 0, 0], () => m.profile(coal, rim, 0.283));
    m.box(coal, [0, 0.684, -0.256], [1.55, 0.062, 0.273]);
    manual(m, 0, 0.727, -0.295, 1.306, 52);
    m.box(brass, [0, 0.783, -0.235], [0.152, 0.017, 0.009]);
    m.at([-0.77, 0.92, 0], [0, 0, 0.38], () =>
        m.at([0.77, 0, 0], [Math.PI / 2, 0, 0], () => m.profile(0x21232a, rim, 0.046))
    );
    m.rod(maple, [0.665, 0.902, 0.09], [0.53, 1.433, 0.105], 0.016);
    m.box(brass, [0.015, 0.921, 0.237], [1.17, 0.012, 0.396]);
    for (let i = 0; i < 12; i++)
        m.rod(maple, [0.6 - i * 0.095, 0.932, 0.055], [0.55 - i * 0.093, 0.932, 0.42], 0.005, 0.005, 4);
    m.box(0x373435, [0, 0.3, 0.047], [0.16, 0.55, 0.09]);
    for (const s of [-1, 0, 1]) m.box(brass, [s * 0.05, 0.061, -0.06], [0.026, 0.022, 0.17]);
    m.box(coal, [0, 0.451, -0.705], [0.635, 0.069, 0.329]);
    for (const s of [-1, 1])
        for (const z of [-0.84, -0.57]) m.box(slate, [s * 0.278, 0.213, z], [0.04, 0.426, 0.04]);
}

export function microphone(m: KitMesh, boom = false) {
    if (boom) {
        tripod(m, 0, 0, 1.31, 0.34);
        m.rod(rubber, [0, 0, 0.34], [0, 0.021, 0.34], 0.016);
        m.rod(coal, [0, 1.147, 0.338], [0, 1.54, -0.537], 0.013);
        m.rod(slate, [0, 1.147, 0.338], [0, 1.211, 0.194], 0.024);
    } else {
        m.rod(coal, [0, 0, 0], [0, 0.022, 0], 0.146, 0.146, 14);
        m.rod(steel, [0, 0.016, 0], [0, 1.55, 0], 0.013, 0.009);
        m.rod(coal, [0, 0.763, 0], [0, 0.825, 0], 0.018);
    }
    const p: V = [0, 1.542, boom ? -0.54 : 0];
    m.at(p, [0, 0, 0], () => {
        m.rod(coal, [0, -0.046, 0.128], [0, 0.028, -0.052], 0.015, 0.021);
        m.oval(steel, [0, 0.036, -0.075], [0.03, 0.03, 0.034]);
    });
}
