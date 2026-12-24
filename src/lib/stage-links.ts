import { Vector3, type Group, type Object3D } from 'three';
import type { Instance, NullNode, StageCue, StageLight, StageObject } from '@/store/useStore';
import { nullWorldMatrix, reparentTransform, type Vec3 } from './rig-utils';
import { stageTree, type Placement } from './stage-motion';

type Scene = { stageObjects: StageObject[]; nulls: NullNode[]; cues: StageCue[]; stageLights: StageLight[] };
const zero: Instance = { pos: [0,0,0], rot: [0,0,0], scale: [1,1,1] };

function placements(objects: StageObject[], nulls: NullNode[]) {
    const byId = new Map<string, Placement>();
    for (const branch of stageTree(objects, nulls, false, []).values()) {
        for (const p of [...branch.regular, ...branch.mirrored]) byId.set(p.object.id, p);
    }
    return byId;
}

// A legacy object link adds Euler/position offsets. A Null is a rigid frame.
// Do the two operations in the same order as the renderer, including in Cues.
function offset(base: Instance, parents: StageObject[], poses: Map<string, Instance>, sign: number) {
    if (!parents.length) return base;
    const pos: Vec3 = [...base.pos], rot: Vec3 = [...base.rot];
    for (const p of parents) {
        const parent = poses.get(p.id) ?? p.instances[0];
        if (!parent) continue;
        for (let i=0; i<3; i++) {
            pos[i] += sign * parent.pos[i];
            rot[i] += sign * parent.rot[i];
        }
    }
    return { ...base, pos, rot };
}

function worldOrigin(item: Placement, nulls: NullNode[], poses: Map<string, Instance>) {
    const base = poses.get(item.object.id) ?? item.object.instances[0] ?? zero;
    return new Vector3(...offset(base, item.parents, poses, 1).pos).applyMatrix4(nullWorldMatrix(item.pivot, nulls));
}

export function lightPosition(position: Vec3, origin: Vector3, sign: number): Vec3 {
    return [position[0] + sign * origin.x, position[1] + sign * origin.y, position[2] + sign * origin.z];
}

export function followLight(group: Group, light: StageLight, parent: Group | undefined, origin: Vector3) {
    origin.set(0,0,0);
    group.visible = true;
    if (parent) {
        parent.getWorldPosition(origin);
        for (let p: Object3D | null = parent; p; p = p.parent) {
            if (!p.visible) { group.visible = false; break; }
        }
    }
    group.position.fromArray(light.position).add(origin);
}

export function rebaseLightLink(scene: Scene, id: string, patch: Partial<StageLight>) {
    const light = scene.stageLights.find(l => l.id === id);
    if (!light) return scene;
    const byId = placements(scene.stageObjects, scene.nulls);
    const from = light.parentId ? byId.get(light.parentId) : null;
    const to = patch.parentId ? byId.get(patch.parentId) : null;
    if (patch.parentId && !to) return scene;
    function delta(poses: Map<string, Instance>) {
        const old = from ? worldOrigin(from, scene.nulls, poses) : new Vector3();
        return to ? old.sub(worldOrigin(to, scene.nulls, poses)) : old;
    }
    const position = patch.position ?? lightPosition(light.position, delta(new Map()), 1);
    return {
        stageLights: scene.stageLights.map(l => l === light ? { ...l, ...patch, position, id } : l),
        cues: scene.cues.map(cue => {
            if (!cue.lightStates?.some(l => l.id === id)) return cue;
            const d = delta(new Map(cue.transforms?.map(t => [t.id,t])));
            return { ...cue, lightStates: cue.lightStates.map(l => l.id === id
                ? { ...l, position: lightPosition(l.position, d, 1) } : l) };
        }),
    };
}

// Only runs when a link is edited, never on the animation path. Rebase a whole
// linked subtree in parent-first order. Keep scale (especially Z flips) intact.
export function rebaseLinks(scene: Scene, objects: StageObject[], nulls = scene.nulls, removedId?: string) {
    const before = placements(scene.stageObjects, scene.nulls);
    const after = placements(objects, nulls);
    const changed = new Set(objects.filter(o => before.get(o.id)?.object.parentId !== o.parentId).map(o => o.id));
    const moves = [...after.values()].filter(p => changed.has(p.object.id) || p.parents.some(o => changed.has(o.id)))
        .sort((a,b) => a.parents.length - b.parents.length)
        .map(to => {
            const from = before.get(to.object.id)!;
            const a = nullWorldMatrix(from.pivot, scene.nulls), b = nullWorldMatrix(to.pivot, nulls);
            return { id: to.object.id, from, to, a, b, rotate: !a.equals(b) };
        });
    const removed = removedId ? before.get(removedId) : undefined;
    const linkedLights = new Set(removed ? scene.stageLights.filter(l => l.parentId === removedId).map(l => l.id) : []);
    const first = new Map<string, Instance>();
    const all = new Map<string, Instance[]>();
    function convert(move: typeof moves[number], base: Instance, old: Map<string, Instance>, next: Map<string, Instance>) {
        let pose = offset(base, move.from.parents, old, 1);
        if (move.rotate) pose = { ...pose, ...reparentTransform(pose.pos, pose.rot, move.a, move.b) };
        return offset(pose, move.to.parents, next, -1);
    }
    const empty = new Map<string, Instance>();
    for (const move of moves) {
        const saved = move.from.object.instances;
        const values = (saved.length ? saved : [zero]).map(inst => convert(move, inst, empty, first));
        all.set(move.id, values);
        first.set(move.id, values[0]);
    }
    const stageObjects = objects.map(o => all.has(o.id) ? { ...o, instances: all.get(o.id)! } : o);
    const origin = removed && linkedLights.size ? worldOrigin(removed, scene.nulls, empty) : null;
    const stageLights = origin ? scene.stageLights.map(light => {
        if (!linkedLights.has(light.id)) return light;
        const copy = { ...light, position: lightPosition(light.position, origin, 1) };
        delete copy.parentId;
        return copy;
    }) : scene.stageLights;
    const cues = scene.cues.map(cue => {
        const saved = cue.transforms ?? [];
        const old = new Map<string, Instance>(saved.map(t => [t.id, t]));
        const next = new Map(old);
        const updates = new Map<string, Instance>();
        for (const move of moves) {
            const original = old.get(move.id);
            const source = original ?? move.from.object.instances[0] ?? zero;
            const pose = convert(move, source, old, next);
            next.set(move.id, pose);
            // Older snapshots may predate a child. Only add a key when an
            // animated parent would otherwise change this child's saved pose.
            const current = first.get(move.id)!;
            if (original || pose.pos.some((v,i) => v !== current.pos[i]) || pose.rot.some((v,i) => v !== current.rot[i])) {
                updates.set(move.id, pose);
            }
        }
        const savedOrigin = removed && origin ? worldOrigin(removed, scene.nulls, old) : null;
        if (!updates.size && !(removedId && old.has(removedId)) && !savedOrigin) return cue;
        const transforms = saved.filter(t => t.id !== removedId).map(t => ({ ...t, ...updates.get(t.id) }));
        for (const [id, pose] of updates) if (!old.has(id)) transforms.push({ ...pose, id });
        const result = { ...cue, transforms };
        if (savedOrigin && cue.lightStates) result.lightStates = cue.lightStates.map(l => linkedLights.has(l.id)
            ? { ...l, position: lightPosition(l.position, savedOrigin, 1) } : l);
        return result;
    });
    return { stageObjects, stageLights, cues };
}
