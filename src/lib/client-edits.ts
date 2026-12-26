import type { CameraView, StageCue } from '@/store/useStore';

export type ClientLists = { cues: StageCue[]; views: CameraView[] };
export class EditConflict extends Error {}

// Firestore may return map keys in a different order. Cue and camera records
// are JSON values. Compare records without relying on insertion order.
function same(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x,i) => same(x,b[i]));
    if (Array.isArray(b)) return false;
    const left = Object.entries(a).filter(([,v]) => v !== undefined);
    return left.length === Object.values(b).filter(v => v !== undefined).length &&
        left.every(([k,v]) => Object.hasOwn(b,k) && same(v,(b as Record<string, unknown>)[k]));
}

// The shared page can append or edit rows, but does not own the whole list.
// Preserve independent saves and never resurrect an item deleted in the editor.
function merge<T extends { id: string; order: number }>(base: T[], local: T[], remote: T[]) {
    if (base === local || same(base,local)) return;
    const original = new Map(base.map(x => [x.id,x]));
    const indexes = new Map(remote.map((x,i) => [x.id,i]));
    if (original.size !== base.length || indexes.size !== remote.length ||
        new Set(local.map(x => x.id)).size !== local.length) throw new EditConflict();
    const result = [...remote];
    let changed = false;
    for (const row of local) {
        const old = original.get(row.id);
        if (same(old, row)) continue;
        const i = indexes.get(row.id);
        if (i === undefined) {
            if (old) throw new EditConflict();
            const order = result.reduce((n, x) => Math.max(n, Number.isFinite(x.order) ? x.order + 1 : 0), row.order);
            result.push({ ...row, order });
        } else {
            if (same(remote[i], row)) continue;
            if (!old || !same(remote[i], old)) throw new EditConflict();
            result[i] = row;
        }
        changed = true;
    }
    return changed ? result : undefined;
}

export function clientPatch(base: ClientLists, local: ClientLists, remote: Partial<ClientLists>) {
    const cues = merge(base.cues, local.cues, remote.cues ?? []);
    const views = merge(base.views, local.views, remote.views ?? []);
    return { ...(cues && { cues }), ...(views && { views }) };
}

export function clientResult(local: ClientLists, remote: Partial<ClientLists>) {
    // Keep unchanged references: switching the views array restarts the camera move.
    const cues = remote.cues ?? [];
    const views = remote.views ?? [];
    return { cues: same(local.cues, cues) ? local.cues : cues, views: same(local.views, views) ? local.views : views };
}
