import type { Instance, StageCue, StageObject, StageLight, RigControl, VideoTimelineCue } from '@/store/useStore';
import { rigValue, type Vec3 } from './rig-utils';
import { followsCue } from './stage-cue';

type SceneState = {
    stageObjects: StageObject[];
    stageLights: StageLight[];
    rigs: RigControl[];
    rigValues: Record<string, number>;
};

function indexCue(cue: StageCue) {
    return {
        cue,
        objects: new Map(cue.transforms?.map(t => [t.id, t])),
        lights: new Map(cue.lightStates?.map(l => [l.id, l])),
    };
}

// Sort and index once per edit, never once per rendered frame. Skip missing
// references individually so one deleted Cue cannot disable the next one.
export function compileTimeline(markers: VideoTimelineCue[], cues: StageCue[]) {
    const byId = new Map(cues.map(cue => [cue.id, indexCue(cue)]));
    return markers.flatMap(marker => {
        const frame = byId.get(marker.cueId);
        return frame && Number.isFinite(marker.time) ? [{ marker, ...frame }] : [];
    }).sort((a,b) => a.marker.time - b.marker.time);
}

type Timeline = ReturnType<typeof compileTimeline>;
export function timelinePosition(program: Timeline, time: number) {
    if (!program.length || !Number.isFinite(time)) return null;
    let lo = 0, hi = program.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (program[mid].marker.time <= time) lo = mid + 1;
        else hi = mid;
    }
    const i = Math.max(0, lo - 1);
    const b = program[i], a = program[Math.max(0, i-1)];
    const duration = b.marker.duration ?? 0;
    const u = duration > 0 && Number.isFinite(duration) && a.cue !== b.cue
        ? Math.min(1, Math.max(0, (time - b.marker.time) / duration)) : 1;
    return { a, b, progress: u < 0.5 ? 2 * u * u : 1 - 2 * (1-u) ** 2 };
}

function vector(current: Vec3, a: Vec3, b: Vec3, t: number, angle = false): Vec3 {
    let out = current;
    for (let i=0;i<3;i++) {
        let d = b[i] - a[i];
        if (angle) {
            d %= 2 * Math.PI;
            if (d > Math.PI) d -= 2 * Math.PI;
            else if (d < -Math.PI) d += 2 * Math.PI;
        }
        const v = t === 1 ? b[i] : a[i] + t * d;
        if (!Number.isFinite(v) || Math.abs(current[i] - v) <= 1e-7) continue;
        if (out === current) out = [...current];
        out[i] = v;
    }
    return out;
}

const animated = new WeakSet<StageObject>();
export function animatedByTimeline(obj: StageObject) { return animated.has(obj); }

export function sampleTimeline(program: Timeline, state: SceneState, time: number) {
    const pos = timelinePosition(program, time);
    if (!pos) return null;
    const { a, b, progress: t } = pos;
    const patch: Partial<SceneState> = {};
    // Keep unchanged arrays by reference. In particular a cue that only moves
    // the rig must not re-render every model, trigger autosave or clone lights.
    state.stageObjects.forEach((obj, index) => {
        if (!followsCue(obj)) return;
        const end = b.objects.get(obj.id) ?? a.objects.get(obj.id);
        const start = a.objects.get(obj.id) ?? (t === 1 ? end : undefined);
        const live = obj.instances[0];
        if (!live || !start || !end) return;
        const p = vector(live.pos, start.pos, end.pos, t);
        const r = vector(live.rot, start.rot, end.rot, t, true);
        const s = vector(live.scale, start.scale, end.scale, t);
        if (p === live.pos && r === live.rot && s === live.scale) return;
        const first: Instance = { ...live, pos: p, rot: r, scale: s };
        patch.stageObjects ??= state.stageObjects.slice();
        patch.stageObjects[index] = { ...obj, instances: [first, ...obj.instances.slice(1)] };
        animated.add(patch.stageObjects[index]);
    });
    state.stageLights.forEach((light, index) => {
        const end = b.lights.get(light.id) ?? a.lights.get(light.id);
        const start = a.lights.get(light.id) ?? (t === 1 ? end : undefined);
        if (!start || !end) return;
        const p = start.position && end.position ? vector(light.position, start.position, end.position, t) : light.position;
        const r = start.rotation && end.rotation ? vector(light.rotation, start.rotation, end.rotation, t, true) : light.rotation;
        const n = (1 - t) * start.intensity + t * end.intensity;
        const intensity = Number.isFinite(n) ? n : light.intensity;
        const discrete = t === 1 ? end : start;
        const color = discrete.color ?? light.color, enabled = discrete.enabled ?? light.enabled;
        if (p === light.position && r === light.rotation && Math.abs(light.intensity-intensity) < 1e-7 &&
            color === light.color && enabled === light.enabled) return;
        patch.stageLights ??= state.stageLights.slice();
        patch.stageLights[index] = { ...light, position: p, rotation: r, intensity, color, enabled };
    });
    for (const rig of state.rigs) {
        const end = b.cue.rigValues?.[rig.id], start = a.cue.rigValues?.[rig.id];
        // A legacy marker has no rig track. It must not reset sliders added later.
        if (!Number.isFinite(end)) continue;
        const av = rigValue(rig, start), bv = rigValue(rig, end);
        const v = rigValue(rig, t === 1 ? bv : av + (bv - av) * t);
        const current = state.rigValues[rig.id] ?? rig.defaultValue;
        if (Number.isFinite(current) && Math.abs(current - v) < 1e-7) continue;
        patch.rigValues ??= { ...state.rigValues };
        patch.rigValues[rig.id] = v;
    }
    return patch.stageObjects || patch.stageLights || patch.rigValues ? patch : null;
}

// Empty arrays in an older content record must not mask an actual video track.
export function firstTimeline(...tracks: (VideoTimelineCue[] | undefined)[]) {
    return tracks.find(t => t && t.length > 0);
}
