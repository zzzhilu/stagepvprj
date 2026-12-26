import { db } from './firebase';
import {
    doc, updateDoc, onSnapshot, runTransaction, serverTimestamp, deleteField, type Timestamp,
} from 'firebase/firestore';

export interface LiveFrame {
    cueId: string | null;
    videoId: string | null;
    driveFileId?: string | null;
    layoutId?: string | null;
    rigValues?: Record<string, number>;
    playing: boolean;
    offset: number;
}

export interface LiveState extends LiveFrame {
    live: boolean;
    broadcasterId: string;
    startedAt: Timestamp | null;
    updatedAt?: Timestamp;
    lease?: number;
    viewers?: Record<string, Timestamp>;
}

const sessionRef = (projectId: string) => doc(db, 'live_sessions', projectId);
export const LEASE_MS = 90_000;

export function isLive(s: LiveState | null, now = Date.now()): s is LiveState {
    if (!s?.live || !s.broadcasterId) return false;
    const last = s.updatedAt?.toMillis?.();
    // Recognize old senders without giving abandoned rooms an unlimited life.
    return last == null || now - last < (s.lease === 1 ? LEASE_MS : 6 * 3600_000);
}

// startLive can commit before the listener sees the new room. The last
// snapshot may still be the end of a previous show by this same tab.
// Until confirmation, publishState's transaction checks ownership.
export function presenterStatus(confirmed: boolean, room: LiveState | null, id: string, now: number) {
    if (room?.broadcasterId === id && isLive(room, now)) return 'active';
    return confirmed ? 'ended' : 'pending';
}

// Duplicated tabs can inherit a copy of sessionStorage. Only a true reload
// can reuse a presenter ID. This ID distinguishes windows, not authentication.
let instance: string | undefined;
export function getClientId(): string {
    if (instance) return instance;
    const key = 'stagepv_live_client_id';
    if (typeof window === 'undefined') return 'ssr';
    const fresh = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    try {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        const previous = nav?.type === 'reload' && sessionStorage.getItem(key);
        instance = previous && /^[\w-]{8,64}$/.test(previous) ? previous : fresh();
        sessionStorage.setItem(key, instance);
    } catch {
        instance ??= fresh();
    }
    return instance;
}

export class BusyLive extends Error {}
export class LostLive extends Error {}

// Atomic ownership also covers late stop/seek writes from an old tab. Send
// complete small snapshots so a new movie cannot inherit a previous offset.
export async function startLive(projectId: string, id: string, read: () => LiveFrame) {
    const ref = sessionRef(projectId);
    await runTransaction(db, async tx => {
        const existing = (await tx.get(ref)).data() as LiveState | undefined;
        if (existing && isLive(existing) && existing.broadcasterId !== id) throw new BusyLive();
        tx.set(ref, {
            ...read(), live: true, broadcasterId: id, lease: 1,
            startedAt: serverTimestamp(), updatedAt: serverTimestamp(), viewers: {},
        });
    });
}

export async function publishState(projectId: string, id: string, read: () => LiveFrame) {
    const ref = sessionRef(projectId);
    await runTransaction(db, async tx => {
        const existing = (await tx.get(ref)).data();
        if (!existing?.live || existing.broadcasterId !== id) throw new LostLive();
        tx.update(ref, { ...read(), startedAt: serverTimestamp(), updatedAt: serverTimestamp(), lease: 1 });
    });
}

export async function endLive(projectId: string, id: string) {
    const ref = sessionRef(projectId);
    await runTransaction(db, async tx => {
        const current = (await tx.get(ref)).data();
        if (current?.live && current.broadcasterId === id) {
            tx.update(ref, { live: false, playing: false, viewers: {}, updatedAt: serverTimestamp() });
        }
    });
}

export function subscribeLive(projectId: string, cb: (s: LiveState | null) => void, failed: () => void) {
    return onSnapshot(sessionRef(projectId), snap => {
        cb(snap.exists() ? snap.data({ serverTimestamps: 'estimate' }) as LiveState : null);
    }, failed);
}

export async function viewerHeartbeat(projectId: string, id: string) {
    await updateDoc(sessionRef(projectId), { [`viewers.${id}`]: serverTimestamp() });
}

export async function viewerLeave(projectId: string, id: string) {
    await updateDoc(sessionRef(projectId), { [`viewers.${id}`]: deleteField() });
}

export function countViewers(s: LiveState | null, now = Date.now()) {
    return Object.values(s?.viewers ?? {}).filter(t => now - (t?.toMillis?.() ?? 0) < 60_000).length;
}
