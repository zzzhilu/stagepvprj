import type { FeedbackNote } from './feedback';
import { driveStreamUrl } from './gdrive-direct';

// The same Drive file may have different local texture IDs in an older
// saved project and a freshly synchronized playlist.
export function feedbackFile(path: string | undefined, fileId?: string, base?: string) {
    if (!path) return null;
    const id = fileId || path.match(/\/stream\/([\w-]+)$/)?.[1];
    return id && driveStreamUrl(id, base) === path ? id : null;
}

export function stamp(ms: number) {
    const two = (x: number) => String(x).padStart(2, '0');
    const cs = Math.max(0, Math.round(ms / 10));
    const h = Math.floor(cs / 360000);
    return (h ? two(h) + ':' : '') + two(Math.floor(cs / 6000) % 60) + ':' +
        two(Math.floor(cs / 100) % 60) + '.' + two(cs % 100);
}

export type NoteGroup = { atMs: number; notes: FeedbackNote[] };
export function timelineGroups(roots: FeedbackNote[], maxMs: number, width: number): NoteGroup[] {
    if (!(maxMs > 0) || !Number.isFinite(maxMs) || width <= 0) return [];
    const sorted = roots.filter(n => !n.parentId && !n.removed && n.atMs !== null &&
        n.atMs >= 0 && n.atMs <= maxMs).sort((a, b) => a.atMs! - b.atMs!);
    const groups: NoteGroup[] = [];
    for (const note of sorted) {
        const last = groups[groups.length - 1];
        if (last && (note.atMs! - last.atMs) / maxMs * width < 26) {
            last.notes.push(note);
        } else groups.push({ atMs: note.atMs!, notes: [note] });
    }
    return groups;
}

export function threads(notes: FeedbackNote[], filter: 'all' | 'open' | 'done', newest: boolean) {
    const replies = new Map<string, FeedbackNote[]>();
    for (const note of notes) {
        if (!note.parentId) continue;
        if (!replies.has(note.parentId)) replies.set(note.parentId, []);
        replies.get(note.parentId)!.push(note);
    }
    const roots = notes.filter(n => !n.parentId && (filter === 'all' || n.resolved === (filter === 'done')));
    roots.sort((a,b) => newest ? b.createdAt - a.createdAt :
        (a.atMs ?? Infinity) - (b.atMs ?? Infinity) || a.createdAt - b.createdAt);
    return roots.map(row => ({ row, replies: (replies.get(row.id) ?? []).sort((a,b) => a.createdAt-b.createdAt) }));
}
