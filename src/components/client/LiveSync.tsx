'use client';

import { useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { stageSessionId } from '@/lib/stage-project';
import { broadcast, followStage } from '@/lib/live-control';
import { countViewers, endLive, getClientId, isLive, presenterStatus, subscribeLive, viewerHeartbeat, viewerLeave,
    type LiveState } from '@/lib/live-session';

// Shared viewer and legacy share links both mount one session per window.
export function LiveSync({ projectId }: { projectId: string }) {
    const role = useStore(s => s.liveRole);
    const edit = useStore(s => s.clientEditMode);
    const [room, setRoom] = useState<LiveState | null>(null);
    const [status, setStatus] = useState('');
    const [ending, setEnding] = useState(false);
    const [id] = useState(getClientId);
    const [now, setNow] = useState(Date.now);
    const following = useRef<ReturnType<typeof followStage> | null>(null);
    const confirmed = useRef(false);
    const live = isLive(room, now);
    const mine = room?.broadcasterId === id;
    const watching = role === 'following' || role === 'pausedFollow';

    useEffect(() => {
        const owner = stageSessionId();
        let off: (() => void) | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let disposed = false;
        const current = () => !disposed && owner === stageSessionId();
        const listen = () => {
            off = subscribeLive(projectId, next => {
                if (!current()) return;
                setRoom(next);
                setNow(Date.now());
                setStatus(s => s === '正在重新連線' ? '' : s);
            }, () => {
                if (!current()) return;
                if (useStore.getState().liveRole !== 'off') setStatus('正在重新連線');
                timer = setTimeout(listen, 15000);
            });
        };
        listen();
        return () => {
            disposed = true;
            off?.();
            clearTimeout(timer);
        };
    }, [projectId]);
    useEffect(() => {
        if (!room?.live) return;
        const timer = setInterval(() => setNow(Date.now()), 5000);
        return () => clearInterval(timer);
    }, [room?.live]);
    useEffect(() => {
        const st = useStore.getState();
        if (role === 'off' && live && mine && edit) {
            // After a reload, recover Drive, Cue and manual overrides first.
            // Publishing a just-mounted default playlist would reset everyone.
            st.setLiveRole('following');
            st.setClientEditMode(false);
        }
        if (watching && !live) st.setLiveRole('off');
        if (role !== 'broadcasting') {
            confirmed.current = false;
        } else {
            const phase = presenterStatus(confirmed.current, room, id, now);
            confirmed.current = phase === 'active';
            if (phase === 'ended') st.setLiveRole('off');
        }
    }, [role, live, mine, edit, room, watching, id, now]);
    useEffect(() => {
        if (!watching || mine) return;
        const beat = () => { void viewerHeartbeat(projectId, id).catch(() => {}); };
        beat();
        const timer = setInterval(beat, 30000);
        return () => {
            clearInterval(timer);
            void viewerLeave(projectId, id).catch(() => {});
        };
    }, [watching, projectId, id, mine]);
    useEffect(() => {
        if (role === 'broadcasting') return broadcast(projectId, id, setStatus);
        if (role !== 'following') return;
        const controller = followStage(projectId, setStatus,
            mine ? () => useStore.getState().setLiveRole('broadcasting') : undefined);
        following.current = controller;
        return () => { controller.dispose(); following.current = null; };
    }, [projectId, role, id, mine]);
    useEffect(() => {
        if (role === 'following' && live && room) following.current?.update(room);
    }, [room, role, live, projectId, mine]);

    const leave = () => {
        setStatus('');
        useStore.getState().setLiveRole('off');
    };
    const join = () => {
        setStatus('');
        useStore.getState().setLiveRole('following');
    };
    const finish = async () => {
        if (ending) return;
        setEnding(true);
        const owner = stageSessionId();
        try {
            await endLive(projectId, id);
            if (owner === stageSessionId()) leave();
        } catch {
            if (owner === stageSessionId()) setStatus('結束失敗，請重試');
        } finally { setEnding(false); }
    };

    if (role !== 'broadcasting' && (!live || (mine && role === 'off'))) return null;
    return (
        <div className="stage-live" data-ui-element data-live={role} role="group" aria-label="舞台直播">
            <i aria-hidden="true" />
            {role === 'broadcasting' || mine ? <>
                <span title="使用 Google Drive 播放清單同步影片。每台裝置自行載入影片。">
                    {role === 'broadcasting' ? '直播中 · ' + countViewers(room, now) + ' 人' : '接回主控中'}
                </span>
                {role === 'pausedFollow' && <button type="button" onClick={join}>重試</button>}
                <button type="button" disabled={ending} onClick={finish}>結束直播</button>
            </> : role === 'following' ? <>
                <span title="只同步舞台，鏡位和音量由你控制">跟隨中</span>
                <button type="button" onClick={leave}>離開</button>
            </> : role === 'pausedFollow' ? <>
                <span>已暫離</span>
                <button type="button" onClick={join}>恢復同步</button>
                <button type="button" onClick={leave}>離開</button>
            </> : (
                <button type="button" onClick={join} title="同步主控的 LED、Cue 和機關。視角和音量由你控制。">跟隨觀看</button>
            )}
            {role !== 'off' && (status || (live && !room?.videoId)) && (
                <small role="status">{status || '同步舞台，主控尚未選擇 Drive 影片'}</small>
            )}
        </div>
    );
}
