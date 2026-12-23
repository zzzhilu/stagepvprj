import * as T from 'three';
import { venueChair, type BuiltSeats } from './build';
import type { Finish } from './finishes';

type Tile = { bounds: T.Box3; data: Float32Array; visible: boolean };

// One draw per bank. Group the immutable seat transforms into small cells,
// and only upload a new prefix when the set of visible cells actually changes.
// Complete bounds always stay on the mesh for picking and view framing.
export class SeatBank {
    readonly mesh: T.InstancedMesh;
    private close: T.BufferGeometry;
    private far: T.BufferGeometry;
    private tiles: Tile[] = [];
    private projection = new T.Matrix4();
    private previous = new T.Matrix4();
    private inverse = new T.Matrix4();
    private frustum = new T.Frustum();
    private eye = new T.Vector3();
    private tracking = false;

    constructor(bank: BuiltSeats, finish: Finish | undefined, material?: T.Material) {
        this.close = bank.geometry;
        this.far = venueChair(finish, true);
        const mesh = this.mesh = new T.InstancedMesh(this.close, material, bank.matrices.length);
        const groups = new Map<string, T.Matrix4[]>();
        for (const m of bank.matrices) {
            const e = m.elements;
            const key = [e[12], e[13], e[14]].map(v => Math.floor(v / 3.5)).join(',');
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

    update(camera: T.Camera, full = false) {
        const mesh = this.mesh;
        if (full && !this.tracking) return;
        if (!full) {
            camera.updateWorldMatrix(true, false);
            mesh.updateWorldMatrix(true, false);
            const mvp = this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
                .multiply(mesh.matrixWorld);
            if (this.tracking && mvp.equals(this.previous)) return;
            this.previous.copy(mvp);
            this.frustum.setFromProjectionMatrix(mvp, camera.coordinateSystem, camera.reversedDepth);
            this.eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(this.inverse.copy(mesh.matrixWorld).invert());
        }
        this.tracking = !full;
        const limit = mesh.geometry === this.close ? 16 : 13;
        let near = full, changed = false;
        for (const tile of this.tiles) {
            const visible = full || this.frustum.intersectsBox(tile.bounds);
            if (tile.visible !== visible) changed = true;
            tile.visible = visible;
            if (!near && visible && tile.bounds.distanceToPoint(this.eye) <= limit) near = true;
        }
        mesh.geometry = near ? this.close : this.far;
        if (!changed) return;
        let cursor = 0;
        const attr = mesh.instanceMatrix;
        for (const tile of this.tiles) {
            if (!tile.visible) continue;
            attr.array.set(tile.data, cursor);
            cursor += tile.data.length;
        }
        mesh.count = cursor / 16;
        mesh.visible = cursor > 0;
        if (cursor) {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, cursor);
            attr.needsUpdate = true;
        }
    }
}
