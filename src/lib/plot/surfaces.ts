import * as T from 'three';
import { getObjectDisplayName } from '../object-utils';
import { isSelfOrDescendant, nullLocalMatrix, type Vec3 } from '../rig-utils';
import { DECK, deckTop, isDeck, kitId } from '../stage-kit';
import { kitGeometry } from '../procedural/band';
import { concertPlan } from '../procedural/venues/layouts';
import type { Instance, StageObject, ModelBox } from '@/store/useStore';
import type { Layout, Space } from './space';

export type Surface = {
    key: string;
    name: string;
    obj?: StageObject;
    center: Vec3;
    width: number;
    depth: number;
    // A rigid frame at the walkable surface, never including nonuniform scale.
    frame: T.Matrix4;
    back: T.Matrix4;
    mesh?: boolean;
};
type Rect = [number, number, number, number, number]; // center xyz, width, depth
function venueRect(o: StageObject): Rect | undefined {
    const id = o.model_path.slice('__proc__:'.length);
    if (id === 'tmc') return [0, 1.25, -16.55, 35.4, 20.9];
    if (id === 'tour-club' || id === 'tour-hall') return [0, 1, -5, id === 'tour-club' ? 12.8 : 24, 10];
    const plan = concertPlan(id, o.venueLayout);
    if (plan && o.venueStage !== false) {
        const [w, d, h] = plan.stage;
        return [0, h, -d / 2, w, d];
    }
}
export type Bounds = Record<string, ModelBox & { local?: ModelBox }>;
export function surfaces(s: Layout & { objectBounds?: Bounds }, space: Space, exclude?: string) {
    const list: Surface[] = [];
    for (const o of s.stageObjects) {
        if (exclude && isSelfOrDescendant(s.stageObjects, exclude, o.id)) continue;
        const pose = space.world(o.id);
        if (!pose || !space.visible(o.id)) continue;
        const [sx, sy, sz] = pose.scale,
            name = getObjectDisplayName(o) || '舞台';
        let rect: Rect | undefined;
        if (isDeck(o)) rect = [0, deckTop(o, pose.scale), 0, Math.abs(sx), Math.abs(sz)];
        else if (o.model_path.startsWith('__proc__:')) {
            const slab = venueRect(o);
            if (slab)
                rect = [slab[0] * sx, slab[1] * sy, slab[2] * sz, slab[3] * Math.abs(sx), slab[4] * Math.abs(sz)];
        } else if (!o.model_path.startsWith('__') && ['stage', 'moving_prop', 'prop', 'venues'].includes(o.type)) {
            // Imported stages may have cutouts or several heights. Bounds are
            // only for framing. A drop requires an actual upward triangle.
            let bounds = s.objectBounds?.[o.id];
            if (bounds?.local) {
                const box = footprint(o, pose, s.objectBounds).translate(new T.Vector3(...pose.pos));
                bounds = { min: box.min.toArray(), max: box.max.toArray() };
            }
            const center: Vec3 = bounds
                ? [(bounds.min[0] + bounds.max[0]) / 2, bounds.max[1], (bounds.min[2] + bounds.max[2]) / 2]
                : pose.pos;
            const frame = new T.Matrix4().makeTranslation(...center);
            list.push({
                key: o.id,
                name,
                obj: o,
                mesh: true,
                center,
                frame,
                back: frame.clone().invert(),
                width: bounds ? bounds.max[0] - bounds.min[0] : 1,
                depth: bounds ? bounds.max[2] - bounds.min[2] : 1,
            });
        }
        if (!rect || Math.min(rect[3], rect[4]) < 0.01) continue;
        const frame = nullLocalMatrix(pose).multiply(new T.Matrix4().makeTranslation(rect[0], rect[1], rect[2]));
        if (frame.elements[5] < 0.96) continue;
        list.push({
            key: o.id,
            name,
            obj: o,
            center: new T.Vector3().setFromMatrixPosition(frame).toArray(),
            width: rect[3],
            depth: rect[4],
            frame,
            back: frame.clone().invert(),
        });
    }
    list.push({
        key: 'floor',
        name: '地面',
        center: [0, 0, 0],
        width: Infinity,
        depth: Infinity,
        frame: new T.Matrix4(),
        back: new T.Matrix4(),
    });
    return list;
}

export function mainDeck(list: Surface[]) {
    return (
        list
            .filter((d) => d.obj && (!d.mesh || d.obj.type === 'stage'))
            .sort((a, b) => b.width * b.depth - a.width * a.depth)[0] ?? list[list.length - 1]
    );
}
export function snap(v: number, grid: number) {
    return grid > 0 ? Number((Math.round(v / grid) * grid).toFixed(5)) : v;
}
type Footprint = T.Box3 & { onSurface?: (back: T.Matrix4) => T.Box3 };
export function footprint(o: StageObject, pose: Instance, bounds?: Bounds): Footprint {
    const key = kitId(o.model_path);
    const b = bounds?.[o.id];
    if (key || o.model_path === '__box__' || b?.local) {
        const box = key
            ? kitGeometry(key).boundingBox!
            : b?.local
              ? new T.Box3(new T.Vector3(...b.local.min), new T.Vector3(...b.local.max))
              : new T.Box3(new T.Vector3(-0.5, -0.5, -0.5), new T.Vector3(0.5, 0.5, 0.5));
        const transform = nullLocalMatrix({ pos: [0, 0, 0], rot: pose.rot }).scale(new T.Vector3(...pose.scale));
        const world: Footprint = box.clone().applyMatrix4(transform);
        // Compose into the deck's coordinate system before taking extents.
        // Rotating a world AABB back would count the empty corners twice.
        world.onSurface = (back) =>
            box.clone().applyMatrix4(back.clone().setPosition(0, 0, 0).multiply(transform));
        return world;
    }
    if (!b) return new T.Box3(new T.Vector3(-0.17, 0, -0.17), new T.Vector3(0.17, 0.6, 0.17));
    const base = o.instances[0].pos;
    return new T.Box3(new T.Vector3(...b.min), new T.Vector3(...b.max)).translate(new T.Vector3(...base).negate());
}

export type Landing = { surface: Surface; point: Vec3; overhang: boolean; distance: number };
type TestMesh = (s: Surface, ray: T.Ray) => T.Vector3 | undefined;

// For a specific target keep the pointer inside it. A ray that misses a
// chosen platform must never silently drop the artist onto the floor.
export function landing(
    ray: T.Ray,
    list: Surface[],
    target: string,
    step: number,
    worldBox: Footprint,
    testMesh?: TestMesh
) {
    let best: Landing | undefined;
    let nearest = Infinity;
    for (const surface of list) {
        if (target !== 'auto' && surface.key !== target) continue;
        if (surface.mesh && target === 'auto' && surface.obj?.type !== 'stage') continue;
        const { frame, back, width, depth } = surface;
        const local = ray.clone().applyMatrix4(back);
        if (local.direction.y >= -1e-5) continue;
        let t = -local.origin.y / local.direction.y;
        let point: T.Vector3;
        let overhang = false;
        if (surface.mesh) {
            const hit = testMesh?.(surface, ray);
            if (!hit) continue;
            t = hit.distanceTo(ray.origin);
            if (t >= nearest) continue;
            point = hit;
            if (step) {
                // Re-check the snapped XZ. If it falls through a cutout or
                // down a step, keep the original hit rather than floating.
                const vertical = new T.Ray(
                    new T.Vector3(snap(hit.x, step), hit.y + 0.08, snap(hit.z, step)),
                    new T.Vector3(0, -1, 0)
                );
                const second = testMesh?.(surface, vertical);
                if (second && Math.abs(second.y - hit.y) < 0.075) point = second;
            }
        } else {
            if (t < 0 || t > nearest || t > 1000) continue;
            const v = local.at(t, new T.Vector3());
            if (Math.abs(v.x) > width / 2 + 1e-6 || Math.abs(v.z) > depth / 2 + 1e-6) continue;
            const b =
                worldBox.onSurface?.(back) ?? worldBox.clone().applyMatrix4(back.clone().setPosition(0, 0, 0));
            function axis(value: number, w: number, min: number, max: number) {
                const lo = -w / 2 - min,
                    hi = w / 2 - max;
                if (lo > hi + 0.001) {
                    overhang = true;
                    return T.MathUtils.clamp(snap(value, step), -w / 2, w / 2);
                }
                return T.MathUtils.clamp(snap(value, step), lo, hi);
            }
            v.x = axis(v.x, width, b.min.x, b.max.x);
            v.z = axis(v.z, depth, b.min.z, b.max.z);
            v.y = 0;
            point = v.applyMatrix4(frame);
        }
        if (t < nearest && t >= 0 && t < 1000) {
            nearest = t;
            best = { surface, point: point.toArray(), distance: t, overhang };
        }
    }
    return best;
}
export function mayMount(o?: StageObject) {
    return (
        !!o &&
        o.instances.length === 1 &&
        (o.model_path === DECK || o.model_path === '__box__' || o.type === 'stage' || o.type === 'moving_prop')
    );
}
