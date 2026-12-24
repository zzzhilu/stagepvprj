import * as T from 'three';
import type { Vec3 } from '../../rig-utils';

export type V = Vec3;
export const coal = 0x17191e,
    rubber = 0x0b0c0f,
    slate = 0x303642,
    grille = 0x40444b,
    steel = 0xb2b9bb,
    brass = 0xd8aa5c,
    ivory = 0xedece4,
    maple = 0xc69265,
    cherry = 0xaf4732;
const primitives = new Map<string, T.BufferGeometry>();
function primitive(key: string, factory: () => T.BufferGeometry) {
    const shape = primitives.get(key) ?? factory();
    primitives.set(key, shape);
    return shape;
}
const axis = new T.Vector3(0, 1, 0);

// Bake a whole performer/instrument into one indexed mesh. No scene nodes for
// individual cymbals, keys, latches or fingers. Colours are linear, RGB8.
export class KitMesh {
    private positions: number[] = [];
    private colors: number[] = [];
    private normals: number[] = [];
    private uv: number[] = [];
    private indices: number[] = [];
    private frame = new T.Matrix4();
    private v = new T.Vector3();
    private tint = new T.Color();

    at(p: V, r: V, build: () => void) {
        const parent = this.frame;
        this.frame = parent
            .clone()
            .multiply(new T.Matrix4().makeRotationFromEuler(new T.Euler(...r)).setPosition(...p));
        build();
        this.frame = parent;
    }
    private stamp(shape: T.BufferGeometry, color: number, center: V, scale: V, q = new T.Quaternion()) {
        const m = new T.Matrix4()
            .compose(this.v.fromArray(center), q, new T.Vector3(...scale))
            .premultiply(this.frame);
        const nm = new T.Matrix3().getNormalMatrix(m);
        const { position, normal, uv } = shape.attributes;
        const v = this.v,
            start = this.positions.length / 3;
        const { r, g, b } = this.tint.setHex(color);
        for (let k = 0; k < position.count; k++) {
            v.fromBufferAttribute(position, k).applyMatrix4(m);
            this.positions.push(v.x, v.y, v.z);
            v.fromBufferAttribute(normal, k).applyNormalMatrix(nm);
            this.normals.push(v.x, v.y, v.z);
            this.uv.push(uv.getX(k), uv.getY(k));
            this.colors.push(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255));
        }
        const a = shape.index;
        for (let k = 0, n = a?.count ?? position.count; k < n; k++) this.indices.push(start + (a ? a.getX(k) : k));
    }
    box(color: number, center: V, size: V, rotation?: V) {
        this.stamp(
            primitive('cube', () => new T.BoxGeometry()),
            color,
            center,
            size,
            rotation ? new T.Quaternion().setFromEuler(new T.Euler(...rotation)) : undefined
        );
    }
    oval(color: number, center: V, radii: V, rot?: V, n = 8) {
        this.stamp(
            primitive('sphere' + n, () => new T.SphereGeometry(1, n, n === 6 ? 4 : 6)),
            color,
            center,
            radii,
            rot ? new T.Quaternion().setFromEuler(new T.Euler(...rot)) : undefined
        );
    }
    rod(color: number, a: V, b: V, radius: number, endRadius = radius, sides = 6) {
        const delta = new T.Vector3(...b).sub(new T.Vector3(...a));
        const len = delta.length();
        if (len < 1e-6) return;
        const p: V = [a[0] + delta.x / 2, a[1] + delta.y / 2, a[2] + delta.z / 2];
        const q = new T.Quaternion().setFromUnitVectors(axis, delta.normalize());
        const ratio = Math.round((100 * endRadius) / radius) / 100;
        this.stamp(
            primitive('tube' + sides + '/' + ratio, () => new T.CylinderGeometry(ratio, 1, 1, sides)),
            color,
            p,
            [radius, len, radius],
            q
        );
    }
    rings(color: number, rows: [number, number, number, number, number][], n = 10) {
        // Cross-sections given as x, y, z, half-width, half-depth.
        const points: number[] = [];
        for (const [x, y, z, w, d] of rows)
            for (let j = 0; j < n; j++) {
                const a = (j * 2 * Math.PI) / n;
                points.push(x + Math.sin(a) * w, y, z + Math.cos(a) * d);
            }
        this.surface(color, points, n);
    }
    // Carry the ring frame around a bend. Sharing the joint vertices avoids
    // visible cylinder caps at elbows, knees and the turns of brass tubing.
    sweep(color: number, sections: [V, number][], n = 8) {
        const points: number[] = [];
        const path = sections.map(([p]) => new T.Vector3(...p));
        const previous = new T.Vector3(0, 1, 0),
            tangent = new T.Vector3();
        const u = new T.Vector3(1, 0, 0),
            v = new T.Vector3(),
            turn = new T.Quaternion();
        for (const [i, center] of path.entries()) {
            const radius = sections[i][1];
            tangent.subVectors(path[i + 1] ?? center, path[i - 1] ?? center).normalize();
            u.applyQuaternion(turn.setFromUnitVectors(previous, tangent));
            v.crossVectors(u, tangent);
            previous.copy(tangent);
            for (let j = 0; j < n; j++) {
                const a = (j * 2 * Math.PI) / n,
                    x = radius * Math.sin(a),
                    z = radius * Math.cos(a);
                points.push(
                    center.x + x * u.x + z * v.x,
                    center.y + x * u.y + z * v.y,
                    center.z + x * u.z + z * v.z
                );
            }
        }
        this.surface(color, points, n);
    }
    private surface(color: number, points: number[], n: number) {
        const uv: number[] = [],
            ix: number[] = [];
        const count = points.length / (3 * n);
        for (let i = 0; i < count; i++)
            for (let j = 0; j < n; j++) {
                uv.push(j / n, i / count);
                if (!i) continue;
                const s = (i - 1) * n + j,
                    t = (i - 1) * n + ((j + 1) % n);
                ix.push(s, t, s + n, t, t + n, s + n);
            }
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
        g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
        g.setIndex(ix);
        g.computeVertexNormals();
        this.stamp(g, color, [0, 0, 0], [1, 1, 1]);
        g.dispose();
    }
    // A profile in the XY plane with thickness along Z.
    profile(color: number, polygon: number[][], depth: number) {
        const path = new T.Shape(polygon.map(([x, y]) => new T.Vector2(x, y)));
        const mesh = new T.ExtrudeGeometry(path, { depth, bevelEnabled: false, steps: 1 });
        this.stamp(mesh, color, [0, 0, -depth / 2], [1, 1, 1]);
        mesh.dispose();
    }
    seal() {
        const mesh = new T.BufferGeometry();
        mesh.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
        mesh.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3));
        mesh.setAttribute('color', new T.Uint8BufferAttribute(this.colors, 3, true));
        mesh.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
        mesh.setIndex(this.indices);
        mesh.computeBoundingBox();
        mesh.computeBoundingSphere();
        return mesh;
    }
}

export function tripod(m: KitMesh, x: number, z: number, height: number, spread = 0.27) {
    m.rod(steel, [x, 0.06, z], [x, height, z], 0.016, 0.009);
    m.rod(coal, [x, height * 0.55, z], [x, height * 0.55 + 0.046, z], 0.022);
    for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        m.rod(slate, [x, 0.16, z], [x + spread * Math.sin(a), 0.012, z + spread * Math.cos(a)], 0.012);
    }
}
