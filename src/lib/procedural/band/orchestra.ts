import { type KitMesh, type V, coal, rubber, slate, steel, brass, ivory, tripod } from './mesh';
import type { KitId } from '../../stage-kit';
import { playStrings } from './strings';

// All instrument and arm coordinates are relative to the player's hip.
export type Joints = [V, V, V, V]; // right elbow, right hand, left elbow, left hand
const brassLight = 0xf4ce86,
    brassShade = 0x945528,
    nickel = 0xdce0e2;

export function chair(m: KitMesh) {
    for (const s of [-1, 1]) {
        for (const d of [-1, 1]) {
            const base: V = [s * 0.228, 0.018, d * 0.217 - 0.018];
            m.rod(0x515151, base, [s * 0.182, 0.426, d * 0.154 - 0.018], 0.014);
            m.rod(rubber, [base[0], 0, base[2]], base, 0.018);
        }
        m.rod(0x4b4b4b, [s * 0.185, 0.411, -0.183], [s * 0.19, 0.816, -0.257], 0.014);
    }
    m.box(0x242424, [0, 0.423, -0.014], [0.443, 0.057, 0.41]);
    m.oval(0x303030, [0, 0.449, -0.014], [0.228, 0.024, 0.209]);
    m.box(0x2b2b2b, [0, 0.767, -0.237], [0.448, 0.178, 0.048], [-0.156, 0, 0]);
}

export function musicStand(m: KitMesh) {
    tripod(m, 0, 0, 0.886, 0.264);
    m.rod(rubber, [0, 0, 0], [0, 0.081, 0], 0.018);
    m.at([0, 0.88, 0], [0.41, 0, 0], () => {
        m.box(slate, [0, 0.054, 0], [0.51, 0.319, 0.016]);
        m.box(coal, [0, -0.106, -0.028], [0.514, 0.018, 0.061]);
        for (const s of [-1, 1]) {
            m.box(0xc7c7c7, [0.111 * s, 0.047, -0.014], [0.209, 0.28, 0.006]);
            for (let line = 0; line < 6; line++)
                m.box(0x898989, [0.111 * s, 0.148 - line * 0.038, -0.018], [0.169, 0.008, 0.001]);
        }
    });
}

function tube(m: KitMesh, color: number, points: V[], radius: number) {
    m.sweep(
        color,
        points.map((p) => [p, radius])
    );
}

// Flared metal with a rolled rim, a recessed interior and a dark bore.
function bell(m: KitMesh, start: V, rotation: V, length: number, r: number) {
    m.at(start, rotation, () => {
        m.rings(
            brass,
            [
                [0, 0, 0, r * 0.29, r * 0.29],
                [0, length * 0.52, 0, r * 0.4, r * 0.4],
                [0, length * 0.8, 0, r * 0.59, r * 0.59],
                [0, length * 0.937, 0, r * 0.81, r * 0.81],
                [0, length, 0, r, r],
                [0, length, 0, r * 0.946, r * 0.946],
            ],
            16
        );
        m.rings(
            brassLight,
            [
                [0, length - 0.006, 0, r * 0.98, r * 0.98],
                [0, length - 0.002, 0, r * 1.035, r * 1.035],
                [0, length + 0.002, 0, r, r],
                [0, length, 0, r * 0.938, r * 0.938],
            ],
            16
        );
        m.rings(
            brassShade,
            [
                [0, length, 0, r * 0.946, r * 0.946],
                [0, length * 0.871, 0, r * 0.648, r * 0.648],
                [0, length * 0.717, 0, r * 0.458, r * 0.458],
            ],
            16
        );
        m.rod(0x452510, [0, length * 0.69, 0], [0, length * 0.718, 0], r * 0.462, r * 0.462, 16);
    });
}

function sax(m: KitMesh): Joints {
    for (const s of [-1, 1])
        tube(
            m,
            0x5c5c5c,
            [
                [0.065 * s, 0.514, 0.025],
                [0.092 * s, 0.477, 0.099],
                [0.081 * s, 0.439, 0.132],
                [-0.052, 0.28, 0.244],
                [-0.07, 0.278, 0.282],
            ],
            0.008
        );
    m.rod(coal, [0, 0.625, 0.12], [0, 0.581, 0.215], 0.009, 0.014, 8);
    tube(
        m,
        brass,
        [
            [0, 0.581, 0.215],
            [0, 0.586, 0.274],
            [0, 0.568, 0.317],
            [-0.008, 0.535, 0.327],
            [-0.013, 0.49, 0.311],
        ],
        0.014
    );
    const top: V = [-0.013, 0.49, 0.311],
        bottom: V = [-0.159, -0.073, 0.233];
    m.rod(brass, top, bottom, 0.016, 0.036, 10);
    m.rod(brassLight, [-0.041, 0.47, 0.316], [-0.19, -0.034, 0.259], 0.004);
    m.rod(brassShade, [0.004, 0.436, 0.313], [-0.119, -0.046, 0.251], 0.004);
    for (let i = 0; i < 11; i++) {
        const u = 0.07 + i * 0.084;
        const p: V = [top[0] - u * 0.146, top[1] - u * 0.563, top[2] - u * 0.078 + 0.019 + u * 0.018];
        m.rod(brassLight, [p[0] - 0.027, p[1], p[2]], p, 0.004);
        m.rod(
            i % 3 === 0 ? ivory : brassLight,
            p,
            [p[0], p[1], p[2] + 0.009],
            0.009 + u * 0.008,
            0.011 + u * 0.009,
            8
        );
    }
    tube(
        m,
        brass,
        [
            bottom,
            [-0.165, -0.102, 0.232],
            [-0.176, -0.126, 0.238],
            [-0.19, -0.141, 0.252],
            [-0.206, -0.145, 0.273],
            [-0.223, -0.139, 0.299],
            [-0.233, -0.122, 0.322],
            [-0.238, -0.099, 0.339],
            [-0.238, -0.068, 0.346],
            [-0.238, -0.04, 0.349],
            [-0.238, 0.017, 0.356],
            [-0.24, 0.044, 0.364],
            [-0.242, 0.061, 0.376],
        ],
        0.036
    );
    m.rod(brass, [-0.143, 0.041, 0.25], [-0.238, 0.032, 0.36], 0.009);
    bell(m, [-0.239, 0.042, 0.364], [0.689, -0.17, 0.052], 0.19, 0.094);
    return [
        [-0.288, 0.181, 0.133],
        [-0.143, 0.105, 0.292],
        [0.228, 0.188, 0.162],
        [0.022, 0.35, 0.316],
    ];
}

function trumpet(m: KitMesh): Joints {
    m.rod(steel, [0, 0.626, 0.127], [0, 0.626, 0.187], 0.016, 0.008);
    tube(
        m,
        brass,
        [
            [0, 0.626, 0.179],
            [0, 0.626, 0.487],
            [0, 0.607, 0.519],
            [0, 0.573, 0.532],
            [0, 0.543, 0.515],
            [0, 0.527, 0.484],
            [0, 0.527, 0.233],
            [0, 0.553, 0.211],
            [0, 0.587, 0.227],
            [-0.026, 0.587, 0.472],
        ],
        0.01
    );
    bell(m, [-0.026, 0.587, 0.45], [Math.PI / 2, 0, 0], 0.206, 0.068);
    for (let i = 0; i < 3; i++) {
        const z = 0.297 + i * 0.036;
        m.rod(brassLight, [0, 0.495, z], [0, 0.649, z], 0.015);
        m.rod(steel, [0, 0.647, z], [0, 0.67, z], 0.006);
        m.rod(ivory, [0, 0.67, z], [0, 0.676, z], 0.013);
    }
    return [
        [-0.288, 0.399, 0.239],
        [-0.036, 0.655, 0.347],
        [0.26, 0.31, 0.231],
        [0.032, 0.54, 0.33],
    ];
}

function flute(m: KitMesh): Joints {
    m.at([0, 0.621, 0.138], [0, 0.34, 0.117], () => {
        m.rod(steel, [0.065, 0, 0], [-0.602, 0, 0], 0.012, 0.012, 10);
        m.rod(nickel, [0.065, 0, 0], [0.077, 0, 0], 0.015);
        m.rod(nickel, [-0.167, 0.017, 0], [-0.592, 0.017, 0], 0.004);
        m.oval(nickel, [0, 0, -0.007], [0.025, 0.014, 0.011]);
        for (let i = 0; i < 13; i++) {
            const x = -0.172 - i * 0.033;
            m.rod(nickel, [x, 0, 0], [x, 0.011, 0.014], 0.006, 0.011);
        }
    });
    return [
        [-0.415, 0.363, 0.144],
        [-0.426, 0.575, 0.296],
        [0.072, 0.384, 0.26],
        [-0.172, 0.582, 0.203],
    ];
}

function clarinet(m: KitMesh): Joints {
    m.at([0, 0.625, 0.13], [Math.PI - 0.598, 0, 0], () => {
        m.rod(coal, [0, 0, 0], [0, 0.069, 0], 0.008, 0.015);
        m.rod(coal, [0, 0.069, 0], [0, 0.572, 0], 0.016, 0.022, 9);
        m.rod(steel, [-0.016, 0.132, 0], [-0.021, 0.564, 0], 0.003);
        for (let i = 0; i < 12; i++) {
            const h = 0.134 + i * 0.036;
            m.rod(nickel, [0, h, -0.015], [0, h, -0.025], 0.007, 0.011);
        }
        for (const h of [0.07, 0.124, 0.32, 0.557]) m.rod(steel, [0, h, 0], [0, h + 0.009, 0], 0.021, 0.021, 8);
        m.rod(coal, [0, 0.557, 0], [0, 0.622, 0], 0.022, 0.031);
        m.rod(coal, [0, 0.621, 0], [0, 0.662, 0], 0.03, 0.048, 10);
        m.rod(steel, [0, 0.662, 0], [0, 0.669, 0], 0.049, 0.049, 10);
        m.rod(rubber, [0, 0.668, 0], [0, 0.67, 0], 0.042, 0.042, 10);
    });
    return [
        [-0.232, 0.205, 0.167],
        [-0.028, 0.271, 0.369],
        [0.234, 0.239, 0.164],
        [0.031, 0.417, 0.272],
    ];
}

export function playOrchestra(m: KitMesh, role: KitId, hip: number): Joints | undefined {
    switch (role) {
        case 'violin':
        case 'viola':
        case 'cello':
        case 'doubleBass':
            return playStrings(m, role, hip);
        case 'sax':
            return sax(m);
        case 'trumpet':
            return trumpet(m);
        case 'flute':
            return flute(m);
        case 'clarinet':
            return clarinet(m);
        case 'conductor':
            m.rod(coal, [-0.342, 0.684, 0.329], [-0.296, 0.743, 0.389], 0.013, 0.008);
            m.rod(ivory, [-0.296, 0.743, 0.389], [-0.136, 0.978, 0.586], 0.006, 0.0025);
            return [
                [-0.407, 0.443, 0.185],
                [-0.32, 0.712, 0.355],
                [0.429, 0.373, 0.132],
                [0.569, 0.502, 0.398],
            ];
    }
}
