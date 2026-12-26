'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { adminAuthHeaders } from '@/lib/admin-client';
import type { FeedbackSettings } from '@/lib/feedback';

const unavailable = '暫時無法讀取留言設定，請稍後重試。';
const flag = 'stagepv.feedback.settings';
export function useProjectFeedback(projectId: string, active = true) {
    const [settings, setSettings] = useState<FeedbackSettings>();
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const pending = useRef<AbortController | null>(null);
    const run = useCallback(async (change?: {enabled:boolean; revision:number}) => {
        if (pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        setBusy(true);
        setError('');
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            let auth = {};
            try { auth = adminAuthHeaders(); } catch { /* No session storage. */ }
            const res = await fetch('/api/feedback/settings', {
                method:'POST', credentials:'same-origin', cache:'no-store', signal:controller.signal,
                headers:{ 'Content-Type':'application/json', ...auth },
                body:JSON.stringify({ projectId, action:change ? 'toggle' : 'read', ...change }),
            });
            const result = await res.json();
            if (pending.current !== controller) return;
            if (!res.ok || typeof result.enabled !== 'boolean' || typeof result.canAuthor !== 'boolean' ||
                !Number.isSafeInteger(result.revision)) {
                setError(result.error || unavailable);
                if (res.status === 409 || res.status === 403) setSettings(undefined);
                return;
            }
            setSettings(result);
            if (change) {
                try {
                    const channel = new BroadcastChannel(flag);
                    channel.postMessage(projectId);
                    channel.close();
                } catch { /* Other tabs will recheck on visibility change. */ }
            }
        } catch {
            if (pending.current === controller) setError(unavailable);
        } finally {
            clearTimeout(timer);
            if (pending.current === controller) { pending.current = null; setBusy(false); }
        }
    },[projectId]);
    useEffect(() => {
        if (!active) return;
        void run();
        let channel: BroadcastChannel | undefined;
        try {
            channel = new BroadcastChannel(flag);
            channel.onmessage = event => { if (event.data === projectId) void run(); };
        } catch { /* Optional enhancement. */ }
        const recheck = () => { if (!document.hidden) void run(); };
        document.addEventListener('visibilitychange', recheck);
        window.addEventListener('online', recheck);
        return () => {
            channel?.close();
            document.removeEventListener('visibilitychange', recheck);
            window.removeEventListener('online', recheck);
            pending.current?.abort();
            pending.current = null;
        };
    },[active,projectId,run]);
    const hide = useCallback(() => {
        setSettings(undefined);
        void run();
    },[run]);
    function toggle() {
        if (!settings?.canAuthor || busy) return;
        const message = settings.enabled ?
            '關閉這個專案的影片留言？觀眾將無法查看或新增留言。原有留言與畫記會保留。' :
            '開放這個專案的所有 Google Drive 影片留言？持有分享連結的觀眾可以免登入查看及留下暱稱、文字和畫記。';
        if (window.confirm(message)) void run({ enabled:!settings.enabled, revision:settings.revision });
    }
    return { settings, busy, error, toggle, hide, refresh:() => void run() };
}
