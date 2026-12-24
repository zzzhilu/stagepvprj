import type { Instance, ObjectTransform, StageCue, StageObject } from '@/store/useStore';

// The placement cursor commits immediately. Only Cue recalls glide between
// authored positions. Keep this hint out of the project and undo payload.
const recalled = new WeakSet<Instance>();
export function recalledPose(pose: Instance) {
    recalled.add(pose);
    return pose;
}
export function isRecalledPose(pose: Instance) {
    return recalled.has(pose);
}

// Undefined is intentional. Projects authored before placement tools always
// stored the first instance of every object and must still play that way.
export function followsCue(o: StageObject) {
    return o.cueTransform !== false;
}
export function capturePose(o: StageObject): ObjectTransform {
    const pose = o.instances[0];
    return { id: o.id, pos: pose?.pos ?? [0, 0, 0], rot: pose?.rot ?? [0, 0, 0], scale: pose?.scale ?? [1, 1, 1] };
}

// Disabling a track mutes old positions without destroying the choreography.
// New Cues omit that object altogether. Updating a Cue preserves its muted keys.
export function capturePoses(objects: StageObject[], previous?: StageCue) {
    const saved = previous && new Map(previous.transforms?.map((t) => [t.id, t]));
    const transforms: ObjectTransform[] = [];
    for (const o of objects) {
        const pose = followsCue(o) ? capturePose(o) : saved?.get(o.id);
        if (pose) transforms.push(pose);
    }
    return transforms;
}

// Give each existing Cue a starting point when opting in. This makes jumping
// backward deterministic even if the artist was added late in rehearsals.
export function seedTrack(cues: StageCue[], object: StageObject) {
    if (!cues.length || !followsCue(object)) return cues;
    const initial = capturePose(object);
    let changed = false;
    const copy = cues.map((c) => {
        if (c.transforms?.some((t) => t.id === object.id)) return c;
        changed = true;
        return { ...c, transforms: [...(c.transforms ?? []), initial] };
    });
    return changed ? copy : cues;
}
