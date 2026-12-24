import * as T from 'three';
import type { SeatTile } from './seat-bank';

// Test an infinite picking ray or a short walking segment in the coordinates
// of the room. Keep the triangle tests in Three for exact distances and UVs.
class LocalRay {
    private ray = new T.Ray();
    private matrix = new T.Matrix4();
    private segment = new T.Box3();
    private end = new T.Vector3();
    private short = false;

    set(mesh: T.Mesh, caster: T.Raycaster) {
        this.matrix.copy(mesh.matrixWorld).invert();
        this.ray.copy(caster.ray).applyMatrix4(this.matrix);
        this.short = Number.isFinite(caster.far);
        if (this.short) {
            caster.ray.at(caster.far, this.end).applyMatrix4(this.matrix);
            this.segment.makeEmpty().expandByPoint(this.ray.origin).expandByPoint(this.end);
        }
    }

    hits(box: T.Box3) {
        return (!this.short || this.segment.intersectsBox(box)) && this.ray.intersectsBox(box);
    }
}

// The editor, measuring tool and walk controller cast rays through the
// venue. Skip whole row tiles before doing precise triangle tests. Keep
// the same compacted instance IDs as Three would expose on each mesh.
export function bindRowPicking(mesh: T.InstancedMesh, tiles: SeatTile[], detail: boolean) {
    const proxy = new T.Mesh(mesh.geometry, mesh.material);
    const local = new LocalRay();
    const matrix = new T.Matrix4();
    mesh.raycast = (caster, hits) => {
        if (!mesh.count) return;
        local.set(mesh, caster);
        proxy.geometry = mesh.geometry;
        proxy.material = mesh.material;
        let first = 0;
        for (const tile of tiles) {
            if (!tile.visible || !!tile.detail !== detail) continue;
            const limit = first + tile.data.length / 16;
            if (local.hits(tile.bounds)) {
                for (let id = first; id < limit; id++) {
                    mesh.getMatrixAt(id, matrix);
                    proxy.matrixWorld.multiplyMatrices(mesh.matrixWorld, matrix);
                    const before = hits.length;
                    proxy.raycast(caster, hits);
                    for (let i = before; i < hits.length; i++) {
                        hits[i].instanceId = id;
                        hits[i].object = mesh;
                    }
                }
            }
            first = limit;
        }
    };
}

// The static bowl is merged in section order. Cache contiguous triangle
// ranges on first use. A CPU-only geometry view shares the buffers, so a
// raycast never changes the actual render range or adds any draw calls.
const chunks = new WeakMap<T.BufferGeometry, ReturnType<typeof partition>>();

function partition(source: T.BufferGeometry, material: T.Mesh['material']) {
    const index = source.index!;
    const geometry = new T.BufferGeometry();
    geometry.setIndex(index);
    geometry.attributes = source.attributes;
    geometry.boundingBox = source.boundingBox;
    geometry.boundingSphere = source.boundingSphere;
    const proxy = new T.Mesh(geometry, material);
    const ranges = [];
    const point = new T.Vector3();
    const stride = 3 * 64;
    for (let start = 0; start < index.count; start += stride) {
        const end = Math.min(start + stride, index.count);
        const box = new T.Box3();
        for (let i = start; i < end; i++) {
            box.expandByPoint(point.fromBufferAttribute(source.attributes.position, index.getX(i)));
        }
        ranges.push({ start, count: end - start, box: box.expandByScalar(0.0001) });
    }
    return { proxy, ranges, local: new LocalRay() };
}

export function pickBowl(this: T.Mesh, caster: T.Raycaster, hits: T.Intersection[]) {
    const g = this.geometry;
    if (
        !g.index ||
        g.index.count < 3000 ||
        g.drawRange.start !== 0 ||
        g.drawRange.count !== Infinity ||
        Array.isArray(this.material)
    ) {
        return T.Mesh.prototype.raycast.call(this, caster, hits);
    }
    let cache = chunks.get(g);
    if (!cache) {
        cache = partition(g, this.material);
        chunks.set(g, cache);
    }
    const { proxy, ranges, local } = cache;
    local.set(this, caster);
    proxy.matrixWorld.copy(this.matrixWorld);
    proxy.material = this.material;
    const before = hits.length;
    for (const range of ranges) {
        if (!local.hits(range.box)) continue;
        proxy.geometry.setDrawRange(range.start, range.count);
        proxy.raycast(caster, hits);
    }
    for (let i = before; i < hits.length; i++) hits[i].object = this;
}
