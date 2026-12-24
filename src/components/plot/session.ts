import { create } from 'zustand';
import { useStore, cancelRigAnimation, type Instance, type StageObject } from '@/store/useStore';
import { canPlace, kitId, partner, type KitId } from '@/lib/stage-kit';
import { getObjectDisplayName } from '@/lib/object-utils';
import { plotSpace } from '@/lib/plot/space';
import { libraryItem, place, writeBlocking, type Tool } from '@/lib/plot/edit';
import { followsCue } from '@/lib/stage-cue';
import { rigValue, type Vec3 } from '@/lib/rig-utils';
import type { Landing } from '@/lib/plot/surfaces';

type Stage = ReturnType<typeof useStore.getState>;
type History = Pick<
    Stage,
    | 'stageObjects'
    | 'stageLights'
    | 'cues'
    | 'rigs'
    | 'rigValues'
    | 'ledLayouts'
    | 'activeCueId'
    | 'liteModeKeepIds'
    | 'selectedObjectId'
>;
type HistoryItem = { before: History; after: History };
export type PlotCamera = 'angle' | 'top' | 'front' | 'focus';

type Plot = {
    active: boolean;
    previous?: Pick<Stage, 'liteMode' | 'gizmoEnabled'>;
    camera: PlotCamera;
    frame: number;
    panel: 'library' | 'edit' | 'cue';
    tab: number;
    tool?: Tool;
    grid: number;
    surface: string;
    repeat: boolean;
    mount: boolean;
    track: boolean;
    size: Vec3;
    assist: boolean;
    lines: boolean;
    names?: boolean;
    cutaway: boolean;
    undo: HistoryItem[];
    redo: HistoryItem[];
    message: string;
    collapsed: boolean;
};
function initial(): Plot {
    return {
        active: false,
        camera: 'angle',
        frame: 0,
        panel: 'library',
        tab: 0,
        grid: 0.1,
        surface: 'auto',
        repeat: false,
        mount: true,
        track: false,
        size: [2, 0.3, 1],
        assist: true,
        lines: true,
        cutaway: true,
        undo: [],
        redo: [],
        message: '',
        collapsed: false,
        tool: undefined,
    };
}
// This state belongs to a single editing session, never to the shared project.
export const usePlot = create<Plot>(initial);
export const setPlot = usePlot.setState;
export const stage = useStore.getState;
export function openPlot(selected?: string) {
    if (stage().mode !== 'admin' || usePlot.getState().active) return;
    const s = stage();
    const editing = s.stageObjects.some((o) => o.id === selected && canPlace(o));
    cancelRigAnimation();
    useStore.setState({
        liteMode: false,
        gizmoEnabled: false,
        measureMode: false,
        paperFigureMode: false,
        drawingMode: false,
        walkMode: false,
        videoPlaying: false,
        hoveredObjectName: null,
        selectedLightId: null,
        selectedNullId: null,
        selectedObjectId: editing ? selected : null,
    });
    setPlot(
        {
            ...initial(),
            previous: { liteMode: s.liteMode, gizmoEnabled: s.gizmoEnabled },
            active: true,
            panel: editing ? 'edit' : 'library',
            camera: editing ? 'focus' : 'angle',
        },
        true
    );
}
export function closePlot() {
    const p = usePlot.getState();
    if (!p.active) return;
    if (p.previous && stage().mode === 'admin') useStore.setState(p.previous);
    setPlot(initial(), true);
}
function history(s: Stage): History {
    const {
        stageObjects,
        stageLights,
        cues,
        rigs,
        rigValues,
        ledLayouts,
        activeCueId,
        liteModeKeepIds,
        selectedObjectId,
    } = s;
    return {
        stageObjects,
        stageLights,
        cues,
        rigs,
        rigValues,
        ledLayouts,
        activeCueId,
        liteModeKeepIds,
        selectedObjectId,
    };
}
export function edit(fn: (s: Stage) => void, message = '', targets?: Record<string, number>) {
    if (!usePlot.getState().active || stage().mode !== 'admin') return;
    const before = history(stage());
    fn(stage());
    const after = history(stage());
    // History is synchronous. A Cue's rig animation finishes 800 ms later.
    if (targets) {
        const end = { ...after.rigValues };
        let moved = false;
        for (const r of after.rigs) {
            if (!Number.isFinite(targets[r.id])) continue;
            end[r.id] = rigValue(r, targets[r.id]);
            if (end[r.id] !== rigValue(r, after.rigValues[r.id])) moved = true;
        }
        if (moved) after.rigValues = end;
    }
    if ((Object.keys(before) as (keyof History)[]).every((key) => before[key] === after[key])) return;
    setPlot((p) => ({ undo: [...p.undo.slice(-39), { before, after }], redo: [], message }));
}
export function undo(forward = false) {
    const p = usePlot.getState();
    const changes = forward ? p.redo : p.undo;
    const item = changes.at(-1);
    if (!item || !p.active || stage().mode !== 'admin') return;
    cancelRigAnimation();
    useStore.setState(forward ? item.after : item.before);
    setPlot({
        undo: forward ? [...p.undo, item] : p.undo.slice(0, -1),
        redo: forward ? p.redo.slice(0, -1) : [...p.redo, item],
        surface: 'auto',
        tool: undefined,
        message: forward ? '已重做' : '已復原',
    });
}
export function beginItem(id: KitId) {
    const p = usePlot.getState();
    stage().setSelectedObject(null);
    setPlot({ tool: libraryItem(id, p.size, p.track), message: '', panel: 'library' });
}
export function select(id: string | null) {
    stage().setSelectedObject(id);
    setPlot({ tool: undefined, panel: id ? 'edit' : 'library', message: '', collapsed: false });
}
export function toolFor(o: StageObject, copy = false): Tool | undefined {
    const world = plotSpace(stage()).world(o.id);
    if (world && canPlace(o)) return { object: o, action: copy ? 'copy' : 'move', world };
}
export function beginMove(o: StageObject, copy = false) {
    const tool = toolFor(o, copy);
    setPlot({
        tool,
        message: '',
        surface: usePlot.getState().surface === o.id ? 'auto' : usePlot.getState().surface,
    });
}
export function drop(tool: Tool, hit: Landing, boxMinY: number) {
    const p = usePlot.getState();
    const pos: Vec3 = [...hit.point];
    pos[1] -= boxMinY;
    const result = place(stage(), tool, { ...tool.world, pos }, hit.surface.obj?.id, p.mount);
    if (!result) {
        setPlot({ message: '無法放到這個台面，請換一個位置' });
        return;
    }
    const added = result.stageObjects.find((o) => o.id === result.selectedObjectId)!;
    const msg = hit.overhang
        ? '尺寸大於台面，請確認邊界'
        : added.deckMount
          ? '已跟隨 ' + hit.surface.name
          : '已放在 ' + hit.surface.name;
    finishDrop(tool, result, msg);
}

function finishDrop(tool: Tool, result: NonNullable<ReturnType<typeof place>>, msg: string) {
    const p = usePlot.getState();
    edit(() => useStore.setState(result), msg);
    const more = p.repeat && tool.action === 'add';
    setPlot({ tool: more ? tool : undefined, panel: more ? 'library' : 'edit', collapsed: false });
}
// Seated players and their instruments are authored about a shared datum.
// Share the platform (if requested), but keep both Cue tracks independent.
export function alignPair(tool: Tool, otherId: string) {
    const s = stage();
    const other = s.stageObjects.find((o) => o.id === otherId);
    const k = kitId(tool.object.model_path);
    if (!other || !k || !partner[k] || partner[k] !== kitId(other.model_path)) return;
    const space = plotSpace(s);
    const target = space.world(otherId);
    if (!target || !space.visible(otherId)) {
        setPlot({ message: '請先顯示要對齊的物件。' });
        return;
    }
    const support = other.deckMount ? (other.parentId ?? undefined) : undefined;
    const result = place(s, tool, target, support, usePlot.getState().mount);
    if (result) finishDrop(tool, result, '已對齊 ' + getObjectDisplayName(other));
}
export function adjust(o: StageObject, update: (pose: Instance) => Instance) {
    const space = plotSpace(stage());
    const current = space.world(o.id);
    if (!current) return;
    const next = update(current);
    if (![...next.pos, ...next.scale, ...next.rot].every(Number.isFinite)) return;
    const neutral = space.neutral(o.id, next);
    edit((s) => s.updateObjectInstances(o.id, [neutral]));
}
export function turn(angle: number) {
    const tool = usePlot.getState().tool;
    function rotate(p: Instance) {
        const rot: Vec3 = [...p.rot];
        rot[1] += (angle * Math.PI) / 180;
        return { ...p, rot };
    }
    if (tool) setPlot({ tool: { ...tool, world: rotate(tool.world) } });
    else {
        const obj = stage().stageObjects.find((o) => o.id === stage().selectedObjectId);
        if (obj) adjust(obj, rotate);
    }
}
export function storeBlocking(id: string) {
    const s = stage();
    const count = s.stageObjects.filter((o) => canPlace(o) && followsCue(o)).length;
    if (!count) return;
    edit(
        () => s.setCues(s.cues.map((c) => (c.id === id ? writeBlocking(s.stageObjects, c) : c))),
        '已更新 ' + count + ' 個物件的站位'
    );
}
export function recall(id: string) {
    setPlot({ tool: undefined, surface: 'auto', message: '' });
    edit((s) => s.applyCue(id), '', stage().cues.find((c) => c.id === id)?.rigValues);
}
