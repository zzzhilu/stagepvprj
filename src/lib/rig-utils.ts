import * as THREE from 'three';
import type { NullNode, RigControl, Instance, StageCue, StageObject } from '@/store/useStore';

/**
 * 機關滑桿步進(單一事實來源)。
 * 位移:0.05(如 0 → 0.05 → 0.10);旋轉:1 度。
 * 不依賴每個機關存的 step 欄位,避免舊機關殘留舊值 — 由型別即時決定。
 */
export function getRigStep(type: 'rotation' | 'translation' | 'visibility'): number {
    return type === 'translation' ? 0.05 : 1; // visibility/rotation: 1
}

/** Accept a complete signed decimal (including IME full-width input), never a numeric prefix. */
export function parseRigNumber(text: string) {
    const s = text.trim().normalize('NFKC').replace('−','-').replace(',', '.');
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return undefined;
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
}

export function rigSliderStep(rig: RigControl) {
    const step = getRigStep(rig.type);
    const ticks = Math.abs(rig.max - rig.min) / step;
    return ticks < 1 || Math.abs(Math.round(ticks) - ticks) > 1e-6 ? 'any' : step;
}

export const AXIS_INDEX: Record<'x' | 'y' | 'z', 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

export type Vec3 = [number, number, number];

export function addVec3(a: Vec3, b: Vec3): Vec3 {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/**
 * 組合 Null 的本地剛體變換矩陣(只有位移 + 旋轉,無 scale)
 */
export function nullLocalMatrix(node: Pick<NullNode, 'pos' | 'rot'>): THREE.Matrix4 {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(node.rot[0], node.rot[1], node.rot[2], 'XYZ'));
    m.compose(new THREE.Vector3(node.pos[0], node.pos[1], node.pos[2]), q, new THREE.Vector3(1, 1, 1));
    return m;
}

/**
 * 計算某個 Null 的世界(基底)變換矩陣,沿 parent 鏈累乘。
 * 找不到節點或偵測到循環時回傳單位矩陣。
 * 注意:此處只使用「基底」transform,不含機關偏移 —— 掛載/解除掛載
 * 的座標轉換一律以基底狀態為準。
 */
export function nullWorldMatrix(nullId: string | null | undefined, nulls: NullNode[]): THREE.Matrix4 {
    const result = new THREE.Matrix4();
    if (!nullId) return result;

    // 由節點往根收集 chain
    const chain: NullNode[] = [];
    const visited = new Set<string>();
    let currentId: string | null | undefined = nullId;
    while (currentId) {
        if (visited.has(currentId)) return result; // 循環防護
        visited.add(currentId);
        const node = nulls.find(n => n.id === currentId);
        if (!node) break;
        chain.push(node);
        currentId = node.parentId;
    }

    // 由根往下乘:world = M_root * ... * M_node
    for (let i = chain.length - 1; i >= 0; i--) {
        result.multiply(nullLocalMatrix(chain[i]));
    }
    return result;
}

/**
 * 換 parent 但保持世界位置不變(THREE.Object3D.attach 語意)。
 * fromWorld / toWorld 皆為剛體變換(R + T,無 scale),
 * 因此 child 的 scale(包含 [1,1,-1] Z 反轉)原封不動保留,
 * 不會落入 Matrix4.decompose 對負 scale 的重新表示問題。
 *
 *   delta = inverse(toWorld) × fromWorld
 *   newPos = R(delta) · pos + T(delta)
 *   newRot = quat(delta) ⊗ quat(rot)
 */
export function reparentTransform(
    pos: Vec3,
    rot: Vec3,
    fromWorld: THREE.Matrix4,
    toWorld: THREE.Matrix4
): { pos: Vec3; rot: Vec3 } {
    const delta = new THREE.Matrix4().copy(toWorld).invert().multiply(fromWorld);
    const dq = new THREE.Quaternion().setFromRotationMatrix(delta);
    const dt = new THREE.Vector3().setFromMatrixPosition(delta);

    const newPos = new THREE.Vector3(pos[0], pos[1], pos[2]).applyQuaternion(dq).add(dt);

    // A flat stage turn has one editable axis. Decomposing 120° of yaw as
    // (180°,60°,180°) makes the next +15° turn move the opposite way.
    if (Math.abs(dq.x) < 1e-10 && Math.abs(dq.z) < 1e-10 && rot[0] === 0 && rot[2] === 0) {
        const yaw = Math.atan2(delta.elements[8], delta.elements[10]);
        return { pos: [newPos.x, newPos.y, newPos.z], rot: [0, rot[1] + yaw, 0] };
    }

    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ'));
    const newQ = dq.clone().multiply(q);
    const newRot = new THREE.Euler().setFromQuaternion(newQ, 'XYZ');

    return {
        pos: [newPos.x, newPos.y, newPos.z],
        rot: [newRot.x, newRot.y, newRot.z],
    };
}

// Resolve the actual travel in one place. A legacy project may contain
// reversed limits. Read them safely without rewriting the stored definition.
export function rigValue(rig: RigControl, input: number | undefined): number {
    const n = Number.isFinite(input) ? input! : Number.isFinite(rig.defaultValue) ? rig.defaultValue : 0;
    if (rig.type === 'visibility') return n >= 0.5 ? 1 : 0;
    if (!Number.isFinite(rig.min) || !Number.isFinite(rig.max)) return 0;
    return Math.min(Math.max(n, Math.min(rig.min, rig.max)), Math.max(rig.min, rig.max));
}

export function validRigTarget(rig: Pick<RigControl, 'targetType' | 'targetId' | 'instanceIndex'>, nulls: NullNode[], objects: StageObject[]) {
    if (rig.targetType === 'null') return nulls.some(n => n.id === rig.targetId);
    const index = rig.instanceIndex ?? 0;
    return Number.isInteger(index) && index >= 0 && objects.some(o =>
        o.id === rig.targetId && index < Math.max(1, o.instances.length));
}

// Targets are immutable between definition edits. A slider move must not scan
// the entire rig list once per object or allocate a new transform per frame.
const byTarget = new WeakMap<RigControl[], Map<string, RigControl[]>>();
const empty: RigControl[] = [];
function targetKey(type: RigControl['targetType'], id: string, index = 0) {
    return type === 'null' ? 'n:' + id : 'o:' + index + ':' + id;
}
export function controlsFor(rigs: RigControl[], type: RigControl['targetType'], id: string, index = 0) {
    let map = byTarget.get(rigs);
    if (!map) {
        map = new Map();
        for (const r of rigs) {
            const key = targetKey(r.targetType, r.targetId, r.instanceIndex);
            const bucket = map.get(key);
            if (bucket) bucket.push(r);
            else map.set(key, [r]);
        }
        byTarget.set(rigs, map);
    }
    return map.get(targetKey(type, id, index)) ?? empty;
}

export function createRigPose() {
    return { pos: [0, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, visible: true };
}
export function readRigPose(controls: RigControl[], values: Record<string, number>, out: ReturnType<typeof createRigPose>) {
    out.pos.fill(0);
    out.rot.fill(0);
    out.visible = true;
    for (const r of controls) {
        const v = rigValue(r, values[r.id]);
        const axis = AXIS_INDEX[r.axis];
        if (r.type === 'visibility') out.visible = out.visible && v === 1;
        else if (axis !== undefined && r.type === 'translation') out.pos[axis] += v;
        else if (axis !== undefined && r.type === 'rotation') out.rot[axis] += THREE.MathUtils.degToRad(v);
    }
    return out;
}

export function rigDelta(rigs: RigControl[], values: Record<string, number>, type: RigControl['targetType'], id: string, index = 0) {
    const { pos, rot } = readRigPose(controlsFor(rigs, type, id, index), values, createRigPose());
    return { pos, rot };
}

export function rigVisibility(rigs: RigControl[], values: Record<string, number>, type: RigControl['targetType'], id: string, index = 0): boolean | null {
    let visible: boolean | null = null;
    for (const r of controlsFor(rigs, type, id, index)) {
        if (r.type !== 'visibility') continue;
        if (!rigValue(r, values[r.id])) return false;
        visible = true;
    }
    return visible;
}

export function withoutRigValues(ids: Set<string>, current: Record<string, number>, cues: StageCue[]) {
    if (!ids.size) return { rigValues: current, cues };
    function omit(values: Record<string, number>) {
        const next = { ...values };
        for (const id of ids) delete next[id];
        return next;
    }
    return {
        rigValues: omit(current),
        cues: cues.map(c => c.rigValues && Object.keys(c.rigValues).some(id => ids.has(id))
            ? { ...c, rigValues: omit(c.rigValues) } : c),
    };
}

/**
 * 判斷 candidateId 是否為 ancestorId 的後代(或自身)。
 * RigEditor 的 parent 下拉用來排除選項,防止循環。
 */
export function isSelfOrDescendant(nulls: readonly { id: string; parentId?: string | null }[], ancestorId: string, candidateId: string): boolean {
    if (ancestorId === candidateId) return true;
    const visited = new Set<string>();
    let currentId: string | null = candidateId;
    while (currentId) {
        if (visited.has(currentId)) return true;
        visited.add(currentId);
        const node = nulls.find(n => n.id === currentId);
        if (!node?.parentId) return false;
        if (node.parentId === ancestorId) return true;
        currentId = node.parentId;
    }
    return false;
}

/**
 * 取得物件第一個 instance 的世界(基底)位置,
 * 供「以物件位置為軸心」便利功能使用。
 */
export function objectWorldPosition(
    obj: { parentId?: string | null; instances: Instance[] },
    nulls: NullNode[]
): Vec3 {
    const inst = obj.instances[0];
    if (!inst) return [0, 0, 0];
    const parentWorld = nullWorldMatrix(obj.parentId ?? null, nulls);
    const p = new THREE.Vector3(inst.pos[0], inst.pos[1], inst.pos[2]).applyMatrix4(parentWorld);
    return [p.x, p.y, p.z];
}

/**
 * 把世界座標位置轉換為某 Null parent 空間下的本地位置。
 */
export function worldPosToLocal(worldPos: Vec3, parentId: string | null, nulls: NullNode[]): Vec3 {
    const inv = nullWorldMatrix(parentId, nulls).invert();
    const p = new THREE.Vector3(worldPos[0], worldPos[1], worldPos[2]).applyMatrix4(inv);
    return [p.x, p.y, p.z];
}

// 包圍盒特徵點:27 個(8 角 + 12 邊中點 + 6 面中心 + 1 中心)。
// t 值 0=min,0.5=中,1=max。
export type BoundsFeatureId = string; // 形如 "0,0,0"(min角) / "0.5,1,0.5"(頂面中心)
export interface BoundsFeature {
    id: BoundsFeatureId;
    label: string;
    t: [number, number, number]; // 各軸 0 / 0.5 / 1
}

export const BOUNDS_FEATURES: BoundsFeature[] = (() => {
    const vals = [0, 0.5, 1];
    const axisLabel = (v: number, lo: string, mid: string, hi: string) => v === 0 ? lo : v === 1 ? hi : mid;
    const out: BoundsFeature[] = [];
    for (const ty of vals) for (const tz of vals) for (const tx of vals) {
        const t: [number, number, number] = [tx, ty, tz];
        const nMid = t.filter(v => v === 0.5).length;
        let label: string;
        if (nMid === 3) label = '中心';
        else {
            // 高度(Y)為主描述
            const yL = axisLabel(ty, '底', '中', '頂');
            const xL = axisLabel(tx, '左', '', '右');
            const zL = axisLabel(tz, '前', '', '後');
            const parts = [yL, xL, zL].filter(Boolean);
            label = parts.join('') + (nMid === 2 ? '面中心' : nMid === 1 ? '邊中' : '角');
        }
        out.push({ id: `${tx},${ty},${tz}`, label, t });
    }
    return out;
})();

/**
 * 從世界空間包圍盒 + 特徵點 t 值,算出該特徵點的世界座標。
 */
export function boundsFeatureWorldPos(
    bounds: { min: [number, number, number]; max: [number, number, number] },
    t: [number, number, number]
): Vec3 {
    return [
        bounds.min[0] + (bounds.max[0] - bounds.min[0]) * t[0],
        bounds.min[1] + (bounds.max[1] - bounds.min[1]) * t[1],
        bounds.min[2] + (bounds.max[2] - bounds.min[2]) * t[2],
    ];
}
