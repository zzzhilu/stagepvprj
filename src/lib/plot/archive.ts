import type { Instance, StageCue, StageObject } from '@/store/useStore';
import { Matrix4 } from 'three';
import { followsCue, capturePose } from '../stage-cue';
import { DECK, kitId, MODELS, newKitObject, numberedName } from '../stage-kit';
import { plotSpace, type Layout } from './space';
import { newId } from './edit';
import { nullLocalMatrix, reparentTransform, type Vec3 } from '../rig-utils';
import { mainDeck, mayMount, surfaces, type Surface } from './surfaces';

type Scene = Layout & { cues: StageCue[] };
const format = 'StagePV.plot.1';
export const fileLimit = 2_000_000;
export type PlotArchive = { format: typeof format; stageObjects: StageObject[]; cues: StageCue[] };
const fail = () => {
    throw new Error('請選擇有效的 StagePV 擺位檔。');
};
const validId = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x);
const triple = (x: unknown): x is Vec3 =>
    Array.isArray(x) && x.length === 3 && x.every((v) => Number.isFinite(v) && Math.abs(v) <= 10000);

function pose(value: unknown): Instance {
    const p = value as Instance;
    if (
        !p ||
        !triple(p.pos) ||
        !triple(p.rot) ||
        !triple(p.scale) ||
        p.scale.some((n) => Math.abs(n) < 0.001 || Math.abs(n) > 200)
    )
        return fail();
    return { pos: p.pos, rot: p.rot, scale: p.scale };
}
function title(value: unknown, fallback: string) {
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : fallback;
}

// Only our built-in kit catalogue crosses this boundary. Never persist or
// accept external URLs, renderer properties, uploads, light or video data.
export function readArchive(input: string): PlotArchive {
    if (input.length > fileLimit || new TextEncoder().encode(input).length > fileLimit) return fail();
    const source = JSON.parse(input) as PlotArchive;
    if (
        !source ||
        source.format !== format ||
        !Array.isArray(source.stageObjects) ||
        !Array.isArray(source.cues) ||
        !source.stageObjects.length ||
        source.stageObjects.length > 500 ||
        source.cues.length > 300
    )
        return fail();
    const keys = new Set<string>();
    const stageObjects = source.stageObjects.map((o) => {
        const k = typeof o?.model_path === 'string' ? kitId(o.model_path) : undefined;
        if (!k || !validId(o.id) || keys.has(o.id) || !Array.isArray(o.instances) || o.instances.length !== 1)
            return fail();
        keys.add(o.id);
        const p = pose(o.instances[0]);
        const item = newKitObject(k, o.id, p.pos, 0, o.cueTransform === true);
        item.instances = [p];
        item.name = title(o.name, MODELS[k]);
        item.receiveLed = o.receiveLed !== false;
        if (o.ledResponse !== undefined) {
            if (!Number.isFinite(o.ledResponse) || o.ledResponse < 0 || o.ledResponse > 1) return fail();
            item.ledResponse = o.ledResponse;
        }
        if (o.parentId != null) {
            if (!validId(o.parentId)) return fail();
            item.parentId = o.parentId;
            item.deckMount = o.deckMount === true;
        }
        return item;
    });
    const byId = new Map(stageObjects.map((o) => [o.id, o]));
    for (const o of stageObjects) {
        if (!o.parentId) continue;
        let current: StageObject | undefined = o;
        for (let depth = 0; current.parentId; depth++) {
            if (depth >= 24) return fail();
            current = byId.get(current.parentId);
            if (!current) return fail();
        }
    }
    const ids = new Set<string>();
    const cues = source.cues.map((c, order) => {
        if (!validId(c?.id) || ids.has(c.id) || !Array.isArray(c.transforms) || c.transforms.length > keys.size)
            return fail();
        ids.add(c.id);
        const seen = new Set<string>();
        const transforms = c.transforms.map((t) => {
            if (!keys.has(t?.id) || seen.has(t.id)) return fail();
            seen.add(t.id);
            return { id: t.id, ...pose(t) };
        });
        return { id: c.id, name: title(c.name, 'Cue ' + (order + 1)), order, transforms };
    });
    return { format, stageObjects, cues };
}

export function exportArchive(s: Scene) {
    const kit = s.stageObjects.filter((o) => kitId(o.model_path) && o.instances.length === 1);
    if (!kit.length) throw new Error('請先從模型庫新增人物、器材或台板。');
    const ids = new Map(kit.map((o, i) => [o.id, 'kit-' + i]));
    // A mount inside the file stays editable. Attachments to a real stage,
    // Null or custom prop are baked to world metres in this portable copy.
    const internal = (o: StageObject) => o.parentId && ids.has(o.parentId);
    const world = plotSpace(s);
    const stageObjects = kit.map((o) => {
        const k = kitId(o.model_path)!;
        const inst = internal(o) ? o.instances[0] : world.world(o.id)!;
        const saved = newKitObject(k, ids.get(o.id)!, inst.pos, 0, followsCue(o));
        saved.name = o.name;
        saved.instances = [inst];
        saved.receiveLed = !!o.receiveLed;
        if (o.ledResponse !== undefined) saved.ledResponse = o.ledResponse;
        if (internal(o)) {
            saved.parentId = ids.get(o.parentId!);
            saved.deckMount = !!o.deckMount;
        }
        return saved;
    });
    const cues = s.cues.map((c, i) => {
        const poses = new Map(c.transforms?.map((t) => [t.id, t]));
        const scene = {
            ...s,
            rigValues: c.rigValues ?? s.rigValues,
            stageObjects: s.stageObjects.map((o) => {
                const t = poses.get(o.id);
                return t && followsCue(o) ? { ...o, instances: [pose(t), ...o.instances.slice(1)] } : o;
            }),
        };
        const space = plotSpace(scene);
        const transforms = kit.flatMap((o) => {
            const t = poses.get(o.id);
            if (!t && !followsCue(o)) return [];
            // Keep a muted key in local coordinates while its parent is also
            // included. For external mounts bake the original muted pose too.
            let p = internal(o) ? (t ?? o.instances[0]) : space.world(o.id)!;
            if (!internal(o) && !followsCue(o) && t) {
                p = plotSpace({
                    ...scene,
                    stageObjects: scene.stageObjects.map((obj) =>
                        obj.id === o.id ? { ...obj, instances: [pose(t)] } : obj
                    ),
                }).world(o.id)!;
            }
            return [{ id: ids.get(o.id)!, ...pose(p) }];
        });
        return { id: 'cue-' + i, order: i, name: c.name, transforms };
    });
    const text = JSON.stringify({ format, stageObjects, cues });
    readArchive(text);
    return text;
}

export function archiveTarget(s: Scene, target: string) {
    const list = surfaces(s, plotSpace(s));
    const d = target === 'auto' ? mainDeck(list) : list.find((v) => v.key === target);
    return d && d.obj && !d.mesh ? d : undefined;
}

// An explicit opt-in for transferring a stage plot to an existing surface.
// Only a single stationary root deck can be substituted. Children keep metre
// spacing and facing, including all saved keys. Nested risers stay untouched.
export type PlotOffset = { x: number; z: number; degrees: number };
export function fitArchive(data: PlotArchive, target: Surface, offset: PlotOffset = { x: 0, z: 0, degrees: 0 }) {
    if (!target.obj || target.mesh || data.stageObjects.length < 2) return;
    const roots = data.stageObjects.filter((o) => !o.parentId);
    const root = roots[0];
    if (
        roots.length !== 1 ||
        root.model_path !== DECK ||
        followsCue(root) ||
        data.cues.some((c) => c.transforms.some((t) => t.id === root.id))
    )
        return;
    const first = data.stageObjects.filter((o) => o.parentId === root.id);
    if (!first.length || first.some((o) => !o.deckMount)) return;
    const ids = new Set(first.map((o) => o.id));
    const follow = mayMount(target.obj);
    const identity = new Matrix4();
    const angle = (offset.degrees * Math.PI) / 180;
    const placement = nullLocalMatrix({ pos: [offset.x, 0, offset.z], rot: [0, angle, 0] });
    if (!follow) placement.premultiply(target.frame);
    const project = (p: Instance) => ({ ...p, ...reparentTransform(p.pos, p.rot, placement, identity) });
    const stageObjects = data.stageObjects
        .filter((o) => o !== root)
        .map((o) =>
            ids.has(o.id) ? { ...o, parentId: null, deckMount: follow, instances: [project(o.instances[0])] } : o
        );
    const cues = data.cues.map((c) => ({
        ...c,
        transforms: c.transforms.map((t) => (ids.has(t.id) ? { id: t.id, ...project(t) } : t)),
    }));
    const [w, , d] = root.instances[0].scale;
    const span = (a: number, b: number) => Math.abs(a * Math.cos(angle)) + Math.abs(b * Math.sin(angle));
    return {
        archive: { ...data, stageObjects, cues },
        support: follow ? target.obj.id : undefined,
        smaller:
            span(w, d) + Math.abs(offset.x) * 2 > target.width + 0.001 ||
            span(d, w) + Math.abs(offset.z) * 2 > target.depth + 0.001,
    };
}

// Importing into an authenticated project always appends new items. Replace
// all IDs, including inter-object mounts and Cue references, in a single edit.
export function mergeArchive(
    s: Scene & { liteModeKeepIds: string[] },
    data: PlotArchive,
    replaceDemo = false,
    support?: string
) {
    const ids = new Map(data.stageObjects.map((o) => [o.id, newId()]));
    const stageObjects = replaceDemo ? [] : s.stageObjects.slice();
    const liteModeKeepIds = replaceDemo ? [] : s.liteModeKeepIds.slice();
    for (const o of data.stageObjects) {
        const id = ids.get(o.id)!;
        const parentId = o.parentId
            ? (ids.get(o.parentId) ?? null)
            : o.deckMount && !replaceDemo
              ? (support ?? null)
              : null;
        stageObjects.push({ ...o, id, parentId, name: numberedName(stageObjects, o.name!) });
        liteModeKeepIds.push(id);
    }
    const initial = stageObjects.slice(s.stageObjects.length).filter(followsCue).map(capturePose);
    const cues: StageCue[] = replaceDemo
        ? []
        : initial.length
          ? s.cues.map((c) => ({ ...c, transforms: [...(c.transforms ?? []), ...initial] }))
          : s.cues.slice();
    for (const cue of data.cues) {
        if (!replaceDemo && !cue.transforms.length) continue;
        let name = cue.name,
            i = 2;
        while (cues.some((c) => c.name === name)) name = cue.name + ' · ' + i++;
        cues.push({
            ...cue,
            id: newId(),
            name,
            order: cues.length,
            transforms: cue.transforms.map((t) => ({ ...t, id: ids.get(t.id)! })),
        });
    }
    return {
        stageObjects,
        cues,
        liteModeKeepIds,
        selectedObjectId: null,
        ...(replaceDemo ? { activeCueId: null } : {}),
    };
}
