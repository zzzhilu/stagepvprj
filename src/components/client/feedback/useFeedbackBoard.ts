'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { adminAuthHeaders } from '@/lib/admin-client';
import { FEEDBACK_ACTOR_HEADER, type FeedbackBoard, type FeedbackCommand, type FeedbackResult } from '@/lib/feedback';

const GUEST_NAME = 'stagepv.feedback.name.v1';
export const nickname = {
    load() {
        try { return localStorage.getItem(GUEST_NAME) || ''; } catch { return ''; }
    },
    save(name: string) {
        try { localStorage.setItem(GUEST_NAME, name); } catch { /* Session only. */ }
    },
};

export function uniqueId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

const guests = new Map<string, string>();
function actor(projectId: string) {
    const key = 'stagepv.feedback.guest.' + projectId;
    let existing = guests.get(key);
    try { existing ||= localStorage.getItem(key) || undefined; } catch { /* Private window. */ }
    if (existing && /^[\w-]{32,128}$/.test(existing)) return existing;
    const id = uniqueId();
    guests.set(key, id);
    try { localStorage.setItem(key,id); } catch { /* Kept in memory. */ }
    return id;
}

type Update = Omit<FeedbackCommand,'projectId'|'driveFileId'>;
class RequestError extends Error {
    constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}
async function request(cmd: FeedbackCommand, signal: AbortSignal) {
    let auth: Record<string, string> = {};
    try { auth = adminAuthHeaders(); } catch { /* Guest without session storage. */ }
    const response = await fetch('/api/feedback', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json', [FEEDBACK_ACTOR_HEADER]: actor(cmd.projectId), ...auth },
        body: JSON.stringify(cmd),
    });
    const result = await response.json();
    if (!response.ok) throw new RequestError(result.error || '留言服務暫時無法使用', response.status, result.code);
    return result as FeedbackResult;
}

// One request when a movie loads for timeline markers. No polling in a closed
// board, a hidden tab or during capture. A read cannot replace a newer write.
export function useFeedbackBoard(projectId: string, driveFileId: string, open: boolean, recording: boolean,
    onDisabled: () => void) {
    const [board,setBoard] = useState<FeedbackBoard>();
    const [error,setError] = useState('');
    const [writeError,setWriteError] = useState('');
    const [saving,setSaving] = useState(false);
    const [loading,setLoading] = useState(false);
    const current = useRef<FeedbackBoard | undefined>(undefined);
    const pending = useRef<AbortController | null>(null);
    const writing = useRef(false);
    const loadedAt = useRef(0);
    const call = useCallback(async (data:Update, quiet=false) => {
        const read = data.action === 'read';
        if (writing.current || (read && pending.current && quiet)) return;
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const timeout = setTimeout(() => controller.abort(), 18000);
        if (!read) { writing.current = true; setSaving(true); }
        setLoading(read && !quiet);
        if (!quiet) { setError(''); setWriteError(''); }
        try {
            let result = await request({ ...data, projectId, driveFileId },controller.signal);
            if (result.unchanged && current.current?.canAuthor !== result.canAuthor) {
                result = await request({ action:'read',projectId,driveFileId },controller.signal);
            }
            if (pending.current !== controller) return;
            loadedAt.current = Date.now();
            if (!result.unchanged) {
                current.current = result;
                setBoard(result);
            }
            setError('');
            return true;
        } catch(e) {
            if (pending.current !== controller) return;
            if (e instanceof RequestError && e.code === 'FEEDBACK_DISABLED') {
                onDisabled();
                return;
            }
            const message = e instanceof RequestError ? e.message :
                read ? '無法更新留言，請確認網路後按重新整理。' : '尚未確認送出，內容已保留。請重新整理後再試。';
            if (read) setError(message);
            else setWriteError(message);
            if (e instanceof RequestError && [409,403].includes(e.status) && !read) {
                // Reconcile a concurrent edit without losing local input.
                try {
                    const fresh = await request({ projectId, driveFileId, action:'read' },controller.signal);
                    if (pending.current === controller && !fresh.unchanged) {
                        current.current = fresh; setBoard(fresh);
                    }
                } catch (next) {
                    if (next instanceof RequestError && next.code === 'FEEDBACK_DISABLED') onDisabled();
                }
            }
        } finally {
            clearTimeout(timeout);
            if (pending.current === controller) {
                pending.current = null;
                setLoading(false);
                if (!read) { writing.current = false; setSaving(false); }
            }
        }
    },[projectId,driveFileId,onDisabled]);

    const refresh = useCallback((quiet=false) => call({
        action:'read', ...(quiet && current.current ? {revision:current.current.revision} : {}),
    },quiet),[call]);

    useEffect(() => {
        if (!recording) void refresh();
        return () => {
            pending.current?.abort();
            pending.current = null;
            writing.current = false;
            setSaving(false);
        };
    },[refresh,recording]);
    useEffect(() => {
        if (!open || recording) return;
        const check = () => {
            if (document.visibilityState !== 'hidden' && navigator.onLine !== false && Date.now()-loadedAt.current>1200) {
                void refresh(true);
            }
        };
        check();
        const timer = window.setInterval(check, 15000);
        document.addEventListener('visibilitychange', check);
        window.addEventListener('online', check);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange',check);
            window.removeEventListener('online',check);
        };
    },[open,recording,refresh]);
    return { board, error:writeError || error, saving, loading, call, refresh, clearWriteError:() => setWriteError('') };
}
