import * as T from 'three';
import { bowlChair, venueChair, type BuiltSeats } from './build';
import type { Finish } from './finishes';
import type { SeatRow } from './types';

export type SeatTile = { bounds: T.Box3; data: Float32Array; visible: boolean; detail?: boolean };

function rowTiles(rows: SeatRow[], tiles: SeatTile[], bounds: T.Box3) {
    // Reuse one matrix and one typed storage buffer across all rows. Break
    // runs into short chunks so the near-camera pass stays local to the eye.
    const matrix = new T.Matrix4();
    const data = new Float32Array(rows.reduce((n, r) => n + r.count, 0) * 16);
    let offset = 0;
    for (const {
        center: [x, y, z],
        yaw,
        pitch,
        count,
    } of rows) {
        const sin = Math.sin(yaw),
            cos = Math.cos(yaw);
        matrix.makeRotationY(yaw);
        const width = Math.min(1, pitch / 0.48);
        matrix.elements[0] *= width;
        matrix.elements[2] *= width;
        for (let i = 0; i < count; i += 12) {
            const start = offset,
                end = Math.min(i + 12, count);
            const box = new T.Box3();
            for (let j = i; j < end; j++) {
                const d = pitch * (j - (count - 1) / 2);
                const cx = x + d * cos,
                    cz = z - d * sin;
                matrix.setPosition(cx, y, cz).toArray(data, offset);
                offset += 16;
                // The bounding radius in plan is under 0.36 m for both LODs.
                box.min.x = Math.min(box.min.x, cx - 0.37);
                box.max.x = Math.max(box.max.x, cx + 0.37);
                box.min.z = Math.min(box.min.z, cz - 0.37);
                box.max.z = Math.max(box.max.z, cz + 0.37);
            }
            box.min.y = y;
            box.max.y = y + 0.97;
            bounds.union(box);
            tiles.push({ bounds: box, data: data.subarray(start, offset), visible: true });
        }
    }
    return data;
}

function upload(mesh: T.InstancedMesh, floats: number) {
    mesh.count = floats / 16;
    mesh.visible = floats > 0;
    if (!floats) return;
    const attr = mesh.instanceMatrix;
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, floats);
    attr.needsUpdate = true;
}

// One draw per bank, plus one bounded near pass for large bowls. Group the immutable seat transforms into small cells,
// and only upload a new prefix when the set of visible cells actually changes.
// Complete bounds always stay on the mesh for picking and view framing.
export class SeatBank {
    readonly mesh: T.InstancedMesh;
    readonly meshes: T.InstancedMesh[];
    private readonly detail?: T.InstancedMesh;
    private close: T.BufferGeometry;
    private far: T.BufferGeometry;
    private tiles: SeatTile[] = [];
    private projection = new T.Matrix4();
    private previous = new T.Matrix4();
    private inverse = new T.Matrix4();
    private frustum = new T.Frustum();
    private eye = new T.Vector3();
    private tracking = false;

    constructor(
        bank: BuiltSeats,
        finish: Finish | undefined,
        material?: T.Material,
        bindPicking?: (mesh: T.InstancedMesh, tiles: SeatTile[], detail: boolean) => void,
    ) {
        this.close = bank.geometry;
        this.far = bank.rows ? bowlChair(finish, true) : venueChair(finish, true);
        if (bank.rows) {
            const bounds = new T.Box3();
            const data = rowTiles(bank.rows, this.tiles, bounds);
            this.mesh = new T.InstancedMesh(this.close, material, data.length / 16);
            this.mesh.instanceMatrix.array.set(data);
            // Reserve a small independent LOD for nearby rows only. An
            // overflow remains visible in the distant batch.
            this.detail = new T.InstancedMesh(this.close, material, Math.min(3072, data.length / 16));
            this.detail.visible = false;
            this.detail.count = 0;
            this.meshes = [this.mesh, this.detail];
            // The NodeMaterial backend propagates versioned instance
            // changes on default-usage buffers. Forcing DynamicDrawUsage
            // here can leave stale transforms after a camera jump.
            for (const mesh of this.meshes) {
                bindPicking?.(mesh, this.tiles, mesh === this.detail);
                mesh.boundingBox = bounds;
                mesh.boundingSphere = bounds.getBoundingSphere(new T.Sphere());
            }
            return;
        }
        const mesh = (this.mesh = new T.InstancedMesh(this.close, material, bank.matrices.length));
        this.meshes = [mesh];
        const groups = new Map<string, T.Matrix4[]>();
        for (const m of bank.matrices) {
            const e = m.elements;
            const key = [e[12], e[13], e[14]].map((v) => Math.floor(v / 3.5)).join(',');
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key)!.push(m);
        }
        if (!this.close.boundingBox) this.close.computeBoundingBox();
        if (!this.far.boundingBox) this.far.computeBoundingBox();
        const chair = this.close.boundingBox!.clone().union(this.far.boundingBox!);
        const seat = new T.Box3();
        const overall = new T.Box3();
        let offset = 0;
        for (const group of groups.values()) {
            const bounds = new T.Box3();
            const data = new Float32Array(16 * group.length);
            group.forEach((m, i) => {
                bounds.union(seat.copy(chair).applyMatrix4(m));
                m.toArray(data, i * 16);
            });
            // Include both chair LODs and tolerate float32 rounding at frustum edges.
            bounds.expandByScalar(0.01);
            this.tiles.push({ bounds, data, visible: true });
            overall.union(bounds);
            mesh.instanceMatrix.array.set(data, offset);
            offset += data.length;
        }
        mesh.boundingBox = overall;
        mesh.boundingSphere = overall.getBoundingSphere(new T.Sphere());
    }

    /** Returns true only when the renderer needs to pick up new instance data. */
    update(camera: T.Camera, full = false): boolean {
        const mesh = this.mesh;
        if (full && !this.tracking) return false;
        if (!full) {
            camera.updateWorldMatrix(true, false);
            mesh.updateWorldMatrix(true, false);
            const mvp = this.projection
                .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
                .multiply(mesh.matrixWorld);
            if (this.tracking && mvp.equals(this.previous)) return false;
            this.previous.copy(mvp);
            this.frustum.setFromProjectionMatrix(mvp, camera.coordinateSystem, camera.reversedDepth);
            this.eye
                .setFromMatrixPosition(camera.matrixWorld)
                .applyMatrix4(this.inverse.copy(mesh.matrixWorld).invert());
        }
        this.tracking = !full;
        const detail = this.detail;
        if (detail) {
            mesh.geometry = full ? this.close : this.far;
            let changed = false,
                reserve = detail.instanceMatrix.count;
            for (const tile of this.tiles) {
                const visible = full || this.frustum.intersectsBox(tile.bounds);
                const close =
                    !full &&
                    visible &&
                    reserve >= tile.data.length / 16 &&
                    tile.bounds.distanceToPoint(this.eye) < (tile.detail ? 13 : 10);
                if (close) reserve -= tile.data.length / 16;
                if (tile.visible !== visible || tile.detail !== close) changed = true;
                tile.visible = visible;
                tile.detail = close;
            }
            if (!changed) return false;
            let far = 0,
                near = 0;
            for (const tile of this.tiles) {
                if (!tile.visible) continue;
                if (tile.detail) {
                    detail.instanceMatrix.array.set(tile.data, near);
                    near += tile.data.length;
                } else {
                    mesh.instanceMatrix.array.set(tile.data, far);
                    far += tile.data.length;
                }
            }
            upload(mesh, far);
            upload(detail, near);
            return far + near > 0;
        }
        const limit = mesh.geometry === this.close ? 16 : 13;
        let near = full,
            changed = false;
        for (const tile of this.tiles) {
            const visible = full || this.frustum.intersectsBox(tile.bounds);
            if (tile.visible !== visible) changed = true;
            tile.visible = visible;
            if (!near && visible && tile.bounds.distanceToPoint(this.eye) <= limit) near = true;
        }
        mesh.geometry = near ? this.close : this.far;
        if (!changed) return false;
        let cursor = 0;
        const attr = mesh.instanceMatrix;
        for (const tile of this.tiles) {
            if (!tile.visible) continue;
            attr.array.set(tile.data, cursor);
            cursor += tile.data.length;
        }
        upload(mesh, cursor);
        return cursor > 0;
    }

    dispose() {
        for (const mesh of this.meshes) mesh.dispose();
    }
}
