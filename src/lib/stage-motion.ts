import * as T from 'three';
import type { Instance, NullNode, RigControl, StageObject } from '@/store/useStore';
import { controlsFor, createRigPose, readRigPose, reparentTransform, nullLocalMatrix, type Vec3 } from './rig-utils';
import { deckTop } from './stage-kit';

const identity: Instance = { pos: [0,0,0], rot: [0,0,0], scale: [1,1,1] };

export interface Placement {
    object: StageObject;
    // Legacy linked objects add the parent's local offsets, without its scale.
    parents: StageObject[];
    pivot: string | null;
    mirrored: boolean;
    // Inside a rigid mount the renderer uses local coordinates. Keep the
    // uncut path for bounds and links in the neutral pose.
    full?: Placement;
}
export interface Branch {
    children: NullNode[];
    regular: Placement[];
    mirrored: Placement[];
}

export function stageTree(objects: StageObject[], nulls: NullNode[], lite: boolean, keep: string[]) {
    const byId = new Map(objects.map(o => [o.id, o]));
    const pivots = new Map(nulls.map(n => [n.id, n]));
    const branches = new Map<string | null, Branch>();
    const included = new Set(keep);
    function branch(id: string | null) {
        let b = branches.get(id);
        if (!b) {
            b = { children: [], regular: [], mirrored: [] };
            branches.set(id, b);
        }
        return b;
    }
    branch(null);
    // Detach one edge of a malformed legacy cycle without mutating the project.
    const seen = new Set<string>();
    for (const n of nulls) {
        if (seen.has(n.id)) continue;
        const path = new Set<string>();
        let current: NullNode | undefined = n;
        while (current && !seen.has(current.id)) {
            seen.add(current.id);
            path.add(current.id);
            const parent: NullNode | undefined = current.parentId ? pivots.get(current.parentId) : undefined;
            branch(parent && !path.has(parent.id) ? parent.id : null).children.push(current);
            current = parent;
        }
    }
    for (const object of objects) {
        if (lite && object.type !== 'static_LED' && object.type !== 'moving_LED' && !included.has(object.id)) continue;
        const parents: StageObject[] = [];
        let top = object;
        while (top.parentId && !pivots.has(top.parentId)) {
            const parent = byId.get(top.parentId);
            if (!parent || parent === object || parents.includes(parent)) break;
            parents.push(parent);
            top = parent;
        }
        const pivot = top.parentId && pivots.has(top.parentId) ? top.parentId : null;
        const mirrored = !!pivot && !!top.rigMirror;
        const group = branch(pivot);
        (mirrored ? group.mirrored : group.regular).push({ object, parents, pivot, mirrored });
    }
    return branches;
}

const world = new T.Matrix4();
// Link types may be mixed in a single chain. A legacy link adds offsets, a
// deck mount rotates about the deck and ignores its non-uniform scale.
export function chainPose(item: Placement, source: Instance, poses?: Map<string, Instance>, inverse = false): Instance {
    if (!item.parents.length) return source;
    let pos: Vec3 = [...source.pos], rot: Vec3 = [...source.rot];
    const sign = inverse ? -1 : 1;
    for (let k = 0; k < item.parents.length; k++) {
        const n = inverse ? item.parents.length - 1 - k : k;
        const parent = item.parents[n];
        const p = poses?.get(parent.id) ?? parent.instances[0];
        if (!p) continue;
        if ((n === 0 ? item.object : item.parents[n-1]).deckMount) {
            const top = nullLocalMatrix(p).multiply(new T.Matrix4().makeTranslation(0, deckTop(parent,p.scale), 0));
            ({ pos, rot } = reparentTransform(pos, rot, inverse ? world : top, inverse ? top : world));
            continue;
        }
        for (let i=0;i<3;i++) {
            pos[i] += sign * p.pos[i];
            rot[i] += sign * p.rot[i];
        }
    }
    return { ...source, pos, rot };
}
export function instanceBase(item: Placement, index: number): Instance {
    return chainPose(item, item.object.instances[index] ?? identity);
}

// Group mounted objects under the actual moving deck. They inherit the live
// interpolated pose even between Cue keys. A hidden deck in lite mode still
// supplies a frame to any retained children, but its mesh is never rendered.
export function renderTree(objects: StageObject[], nulls: NullNode[], lite: boolean, keep: string[]) {
    const physical = objects.some(o => o.deckMount && o.parentId);
    const tree = stageTree(objects, nulls, lite && !physical, keep);
    const mounted = new Map<string, Placement[]>(), hidden = new Set<string>();
    const local = new Map<string, Placement>();
    if (physical) {
        const visible = new Set(keep);
        const needed = new Set<string>();
        function retain(p: Placement) {
            return !lite || visible.has(p.object.id) || p.object.type === 'moving_LED' || p.object.type === 'static_LED';
        }
        if (lite) for (const b of tree.values()) {
            for (const p of [...b.regular, ...b.mirrored]) if (retain(p)) {
                p.parents.forEach((parent,i) => {
                    if ((i ? p.parents[i-1] : p.object).deckMount) needed.add(parent.id);
                });
            }
        }
        function attach(p: Placement) {
            if (!retain(p)) {
                if (!needed.has(p.object.id)) return false;
                hidden.add(p.object.id);
            }
            const index = p.parents.findIndex((_,i) => (i ? p.parents[i-1] : p.object).deckMount);
            if (index === -1) return true;
            const id = p.parents[index].id;
            const child = { ...p, full: p, parents: p.parents.slice(0,index) };
            const group = mounted.get(id) ?? [];
            group.push(child);
            mounted.set(id, group);
            local.set(p.object.id, child);
            return false;
        }
        for (const b of tree.values()) {
            b.regular = b.regular.filter(attach);
            b.mirrored = b.mirrored.filter(attach);
        }
    }
    return { tree, mounted, hidden, local };
}

// Apply rig offsets exactly once. Only the base pose is eased between manual
// Cue changes. The timeline and the rig sliders already supply interpolated data.
export class ModelMotion {
    private readonly offset = createRigPose();
    private readonly basePosition = new T.Vector3();
    private readonly baseOrientation = new T.Quaternion();
    private readonly goal = new T.Vector3();
    private readonly goalOrientation = new T.Quaternion();
    private readonly rotation = new T.Euler();
    private previous?: Instance;
    private previousValues?: Record<string, number>;
    private previousControls?: RigControl[][];
    private inMotion = false;
    private init = false;

    update(group: T.Group, base: Instance, sets: RigControl[][], values: Record<string, number>, dt: number, snap = false) {
        if (!this.inMotion && this.previous === base && this.previousControls === sets &&
            (this.previousValues === values || !sets.length)) return false;
        if (this.previous !== base) {
            this.goal.fromArray(base.pos);
            this.goalOrientation.setFromEuler(this.rotation.set(...base.rot));
            group.scale.fromArray(base.scale);
        }
        this.previous = base;
        this.previousValues = values;
        this.previousControls = sets;
        if (!this.init || snap) {
            this.basePosition.copy(this.goal);
            this.baseOrientation.copy(this.goalOrientation);
            this.init = true;
        } else {
            const speed = 5 / T.MathUtils.clamp(this.basePosition.distanceTo(this.goal) * 0.1, 0.5, 1.5);
            // With a demand-driven canvas the first delta includes all the
            // time spent asleep *before* the Cue was tapped. Start at one
            // small frame and keep the subsequent easing frame-rate independent.
            const elapsed = T.MathUtils.clamp(dt, 0, this.inMotion ? .2 : 1 / 60);
            const amount = -Math.expm1(-elapsed * speed);
            this.basePosition.lerp(this.goal, amount);
            this.baseOrientation.slerp(this.goalOrientation, amount);
        }
        this.inMotion = this.basePosition.distanceToSquared(this.goal) > 1e-8 ||
            1 - Math.abs(this.baseOrientation.dot(this.goalOrientation)) > 1e-10;
        if (!this.inMotion) {
            this.basePosition.copy(this.goal);
            this.baseOrientation.copy(this.goalOrientation);
            this.rotation.set(...base.rot);
        } else this.rotation.setFromQuaternion(this.baseOrientation);
        group.position.copy(this.basePosition);
        group.visible = true;
        for (const controls of sets) {
            const {pos, rot, visible} = readRigPose(controls, values, this.offset);
            group.visible &&= visible;
            group.position.x += pos[0]; group.position.y += pos[1]; group.position.z += pos[2];
            this.rotation.x += rot[0]; this.rotation.y += rot[1]; this.rotation.z += rot[2];
        }
        group.rotation.copy(this.rotation);
        return this.inMotion;
    }
}

export function rigSets(rigs: RigControl[], item: Placement, index: number) {
    return [controlsFor(rigs, 'object', item.object.id, index),
        ...item.parents.map(o => controlsFor(rigs, 'object', o.id))].filter(set => set.length);
}

// A gizmo edits just one base channel. Never bake a live offset, a legacy
// parent or an interpolated component back into the project's neutral pose.
export function gizmoBase(instance: Instance, base: Instance, sets: RigControl[][], values: Record<string, number>,
    group: T.Group, mode: 'translate' | 'rotate' | 'scale'): Instance {
    if (mode === 'scale') return { ...instance, scale: group.scale.toArray() as Vec3 };
    const channel = mode === 'translate' ? 'pos' : 'rot';
    const live = mode === 'translate' ? group.position : group.rotation;
    const result: Vec3 = [live.x,live.y,live.z];
    const offset = createRigPose();
    for (const controls of sets) {
        const diff = readRigPose(controls, values, offset)[channel];
        for (let i=0;i<3;i++) result[i] -= diff[i];
    }
    for (let i=0;i<3;i++) result[i] -= base[channel][i] - instance[channel][i];
    return { ...instance, [channel]: result };
}
