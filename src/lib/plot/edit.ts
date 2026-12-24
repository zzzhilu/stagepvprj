import type { Instance, StageCue, StageObject, StageLight } from '@/store/useStore';
import { isSelfOrDescendant, type Vec3 } from '../rig-utils';
import { rebaseLinks } from '../stage-links';
import { capturePose, followsCue, seedTrack } from '../stage-cue';
import { canPlace, numberedName, kitId, newKitObject, type KitId } from '../stage-kit';
import { getObjectDisplayName } from '../object-utils';
import { plotSpace, type Layout } from './space';
import { mayMount } from './surfaces';

type Scene = Layout & { cues: StageCue[]; stageLights: StageLight[]; liteModeKeepIds: string[] };
export type Tool = { action: 'add' | 'move' | 'copy'; object: StageObject; world: Instance };
export function libraryItem(key: KitId, size: Vec3, tracked: boolean): Tool {
    const object = newKitObject(key, '', [0, 0, 0], 0, tracked, size);
    return { action: 'add', object, world: object.instances[0] };
}

export function newId() {
    return (
        'obj_' +
        Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(16).padStart(8, '0')).join('')
    );
}

// Build the entire edit in memory. One pointer release causes one store write,
// including re-parenting, rebasing prior Cues and seeding an optional new track.
export function place(
    s: Scene,
    tool: Tool,
    target: Instance,
    supportId: string | undefined,
    attach: boolean,
    freshId?: string
) {
    if (![...target.pos, ...target.rot, ...target.scale].every(Number.isFinite)) return;
    const adding = tool.action !== 'move';
    const src = tool.action === 'add' ? tool.object : s.stageObjects.find((o) => o.id === tool.object.id);
    if (!src || !canPlace(src)) return;
    const id = adding ? (freshId ?? newId()) : src.id;
    if (adding && s.stageObjects.some((o) => o.id === id)) return;
    const support = supportId ? s.stageObjects.find((o) => o.id === supportId) : undefined;
    if (support && isSelfOrDescendant(s.stageObjects, id, support.id)) return;
    const keep = !adding && src.parentId && !src.deckMount;
    const mounted = !keep && attach && mayMount(support);
    const parentId = keep ? src.parentId! : mounted ? support!.id : null;
    let obj: StageObject = { ...src, id, parentId, deckMount: mounted };
    let objects = s.stageObjects,
        cues = s.cues;
    if (adding) {
        obj.name = numberedName(objects, getObjectDisplayName(src) || '物件');
        if (tool.action === 'copy') obj.rigMirror = false;
        if (kitId(obj.model_path)) obj.cueTransform = followsCue(tool.object);
        objects = [...objects, obj];
    } else if ((src.parentId ?? null) !== parentId || !!src.deckMount !== mounted) {
        const rebased = rebaseLinks(
            s,
            objects.map((o) => (o.id === id ? obj : o))
        );
        objects = rebased.stageObjects;
        cues = rebased.cues;
    }
    const local = plotSpace({ ...s, stageObjects: objects }).neutral(id, target);
    obj = { ...obj, instances: [local] };
    if (adding) cues = seedTrack(cues, obj);
    return {
        stageObjects: objects.map((o) => (o.id === id ? obj : o)),
        cues,
        liteModeKeepIds: adding ? [...s.liteModeKeepIds, id] : s.liteModeKeepIds,
        selectedObjectId: id,
        selectedLightId: null,
        selectedNullId: null,
    };
}

// Stage blocking should not overwrite lighting, rig values, LED positions or
// other unrelated tracks. CueManager remains the full-scene snapshot tool.
export function writeBlocking(objects: StageObject[], cue: StageCue) {
    const current = new Map(
        objects.filter((o) => canPlace(o) && followsCue(o)).map((o) => [o.id, capturePose(o)])
    );
    const transforms = (cue.transforms ?? []).map((t) => {
        const value = current.get(t.id);
        current.delete(t.id);
        return value ?? t;
    });
    return { ...cue, transforms: [...transforms, ...current.values()] };
}
