import * as T from 'three';
import type { Instance, NullNode, RigControl, StageObject } from '@/store/useStore';
import {
    controlsFor,
    createRigPose,
    nullLocalMatrix,
    readRigPose,
    reparentTransform,
    type Vec3,
} from '../rig-utils';
import { stageTree, chainPose, type Placement } from '../stage-motion';

export type Layout = {
    stageObjects: StageObject[];
    nulls: NullNode[];
    rigs: RigControl[];
    rigValues: Record<string, number>;
};
const identity = new T.Matrix4();

function plus(base: Instance, offset: Instance | undefined, sign: number) {
    if (!offset) return base;
    const pos: Vec3 = [...base.pos],
        rot: Vec3 = [...base.rot];
    for (let i = 0; i < 3; i++) {
        pos[i] += sign * offset.pos[i];
        rot[i] += sign * offset.rot[i];
    }
    return { ...base, pos, rot };
}

// Inverse of the renderer's chain. Neutral transforms stay in the project.
// User-facing coordinates are live world metres, even on a moving mirrored lift.
export function plotSpace(s: Layout) {
    const items = new Map<string, Placement>();
    const live = new Map<string, Instance>();
    const offsets = new Map<string, Instance>();
    const invisible = new Set<string>();
    const pivots = new Map<string, T.Matrix4>();
    for (const b of stageTree(s.stageObjects, s.nulls, false, []).values()) {
        for (const item of [...b.regular, ...b.mirrored]) {
            const o = item.object,
                base = o.instances[0];
            if (!base) continue;
            items.set(o.id, item);
            const controls = controlsFor(s.rigs, 'object', o.id);
            if (controls.length) {
                const pose = readRigPose(controls, s.rigValues, createRigPose());
                if (!pose.visible) invisible.add(o.id);
                offsets.set(o.id, { pos: pose.pos, rot: pose.rot, scale: base.scale });
            }
            live.set(o.id, plus(base, offsets.get(o.id), 1));
        }
    }
    const nodes = new Map(s.nulls.map((n) => [n.id, n]));
    function frame(p: Placement) {
        if (!p.pivot) return identity;
        const id = (p.mirrored ? '-' : '+') + p.pivot;
        const known = pivots.get(id);
        if (known) return known;
        const matrix = new T.Matrix4(),
            seen = new Set<string>();
        let node = nodes.get(p.pivot);
        while (node && !seen.has(node.id)) {
            const delta = readRigPose(controlsFor(s.rigs, 'null', node.id), s.rigValues, createRigPose());
            if (!delta.visible) invisible.add(node.id);
            if (node.id === p.pivot && p.mirrored) {
                for (let i = 0; i < 3; i++) {
                    delta.pos[i] *= -1;
                    delta.rot[i] *= -1;
                }
            }
            matrix.premultiply(nullLocalMatrix(node).multiply(nullLocalMatrix(delta)));
            seen.add(node.id);
            node = node.parentId ? nodes.get(node.parentId) : undefined;
        }
        pivots.set(id, matrix);
        return matrix;
    }
    function world(id: string): Instance | undefined {
        const item = items.get(id);
        if (!item) return;
        const pose = chainPose(item, live.get(id)!, live);
        return item.pivot ? { ...pose, ...reparentTransform(pose.pos, pose.rot, frame(item), identity) } : pose;
    }
    function neutral(id: string, pose: Instance): Instance {
        const item = items.get(id);
        if (!item) return pose;
        const base = item.pivot
            ? { ...pose, ...reparentTransform(pose.pos, pose.rot, identity, frame(item)) }
            : pose;
        return plus(chainPose(item, base, live, true), offsets.get(id), -1);
    }
    function visible(id: string) {
        const p = items.get(id);
        if (!p || invisible.has(id) || p.parents.some((o) => invisible.has(o.id))) return false;
        frame(p);
        let n = p.pivot ? nodes.get(p.pivot) : undefined;
        const seen = new Set<string>();
        while (n && !seen.has(n.id)) {
            if (invisible.has(n.id)) return false;
            seen.add(n.id);
            n = n.parentId ? nodes.get(n.parentId) : undefined;
        }
        return true;
    }
    return { world, neutral, visible };
}
export type Space = ReturnType<typeof plotSpace>;
