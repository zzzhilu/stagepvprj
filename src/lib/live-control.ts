import {
    applyTimelineFrame, cancelRigAnimation, isRigAnimating, isSamplingTimeline, useStore,
} from '@/store/useStore';
import { getTimelineVideo } from '@/components/canvas/VideoManager';
import { livePosition, watchReadyVideo } from './stage-video';
import { hasMediaTimeline, playGDriveVideo } from './client-playback';
import { stageSessionId } from './stage-project';
import { singleLedLayout } from './led-auto';
import { syncGDriveFolder } from './gdrive-sync';
import { rigValue } from './rig-utils';
import { LostLive, publishState, type LiveFrame, type LiveState } from './live-session';

type State = ReturnType<typeof useStore.getState>;

function videoFor(id: string | null) {
    const state = useStore.getState();
    if (!id || state.activeContentId !== id) return null;
    const texture = state.contentTextures.find(t => t.id === id);
    return texture ? getTimelineVideo(id, texture.file_path) : null;
}

// Explicit whitelist. Neither an uploaded file, URL, camera, device volume,
// editor state nor credentials may enter a live document.
export function stageFrame(state: State, video: HTMLVideoElement | null): LiveFrame {
    const media = state.gdriveVideos.find(v => v.id === state.activeContentId && v.driveFileId && v.filename);
    // On a timecoded clip the last selected Cue may be stale after a seek.
    // Send an ID only for an explicit paused recall. Keep the wire format
    // unchanged: each viewer already owns the objects, lights and poses.
    const timed = media && hasMediaTimeline(state.contentTextures.find(t => t.id === media.id), state);
    const cue = timed && (state.videoPlaying || state.pausedCueId !== state.activeCueId)
        ? null : state.activeCueId;
    return {
        videoId: media?.id ?? null,
        driveFileId: media?.driveFileId ?? null,
        cueId: cue ?? null,
        layoutId: (state.clientLayoutOverride === undefined ? state.activeLedLayoutId : state.clientLayoutOverride) ?? null,
        playing: !!(media && video && state.videoPlaying && !video.paused && !video.ended && video.readyState >= 2),
        offset: media && video && Number.isFinite(video.currentTime) ? video.currentTime : 0,
        rigValues: Object.fromEntries(state.rigs.map(r => [r.id, rigValue(r, state.rigValues[r.id])])),
    };
}

export function currentFrame() {
    const s = useStore.getState();
    return stageFrame(s, videoFor(s.activeContentId));
}

// At most one write in flight. The transaction reads the latest values when
// it commits, so slow connections coalesce slider changes, never queue frames.
export function broadcast(project: string, id: string, report: (issue: string) => void) {
    const session = stageSessionId();
    let disposed = false, writing = false, pending = false, last = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const active = () => !disposed && session === stageSessionId() && useStore.getState().liveRole === 'broadcasting';
    function schedule() {
        if (!active()) return;
        pending = true;
        if (timer || writing) return;
        timer = setTimeout(send, Math.max(0, 220 - (performance.now() - last)));
    }
    async function send() {
        timer = undefined;
        if (!active()) return;
        writing = true;
        pending = false;
        last = performance.now();
        try {
            await publishState(project, id, () => {
                if (!active()) throw new LostLive();
                return currentFrame();
            });
            if (active()) report('');
        } catch (error) {
            if (active()) {
                if (error instanceof LostLive) useStore.getState().setLiveRole('off');
                else {
                    report('連線中斷，正在重試');
                    timer = setTimeout(send, 3500);
                }
            }
        } finally {
            writing = false;
            if (pending) schedule();
        }
    }
    const stop = useStore.subscribe((s, old) => {
        if (isSamplingTimeline()) return;
        if (s.activeContentId !== old.activeContentId || s.activeCueId !== old.activeCueId || s.pausedCueId !== old.pausedCueId ||
            s.videoPlaying !== old.videoPlaying || s.clientLayoutOverride !== old.clientLayoutOverride ||
            s.activeLedLayoutId !== old.activeLedLayoutId || s.gdriveVideos !== old.gdriveVideos ||
            (s.rigValues !== old.rigValues && !isRigAnimating())) schedule();
    });
    const unwatch = watchReadyVideo(() => videoFor(useStore.getState().activeContentId), video => {
        const events = ['seeked', 'playing', 'waiting', 'pause', 'ended'];
        events.forEach(k => video.addEventListener(k, schedule));
        schedule();
        return () => events.forEach(k => video.removeEventListener(k, schedule));
    });
    const beat = setInterval(schedule, 20000);
    window.addEventListener('online', schedule);
    schedule();
    return () => {
        disposed = true;
        stop(); unwatch();
        window.removeEventListener('online', schedule);
        clearTimeout(timer);
        clearInterval(beat);
    };
}

export function localDrive(s: State, frame: LiveFrame) {
    if (!frame.videoId) return;
    const items = s.gdriveVideos;
    return items.find(v => v.id === frame.videoId && v.driveFileId && v.filename &&
        (!frame.driveFileId || v.driveFileId === frame.driveFileId)) ??
        items.find(v => frame.driveFileId && v.driveFileId === frame.driveFileId && v.filename);
}

function applyRigs(frame: LiveState, initial: boolean) {
    if (!frame.rigValues) return;
    const s = useStore.getState();
    const next = { ...s.rigValues };
    let changed = false;
    for (const r of s.rigs) {
        const v = frame.rigValues[r.id];
        if (!Number.isFinite(v)) continue;
        const actual = rigValue(r, v);
        if (Math.abs(actual - rigValue(r, s.rigValues[r.id])) < 0.00001) continue;
        next[r.id] = actual;
        changed = true;
    }
    if (!changed) {
        if (initial) cancelRigAnimation();
        return;
    }
    if (!initial && !frame.playing) s.animateRigValues(next, 130);
    else {
        cancelRigAnimation();
        applyTimelineFrame({ rigValues: next });
    }
}

// The player runs locally. Refresh a missing Drive listing only in the
// project's own linked folder. A remote URL is never passed to a loader.
export function followStage(project: string, report: (text: string) => void, restored?: () => void) {
    const session = stageSessionId();
    let disposed = false, generation = 0, lastKey: string | undefined;
    let frame: LiveState | null = null, applied: LiveState | null = null;
    let releaseVideo: (() => void) | undefined, request: AbortController | undefined;
    let localId: string | null = null;
    let loading = false;
    let notified = false;
    let restoring: ReturnType<typeof setTimeout> | undefined;
    let slow: ReturnType<typeof setTimeout> | undefined;
    const current = () => !disposed && session === stageSessionId() && useStore.getState().liveRole === 'following';
    function readyToPresent() {
        if (!restored || notified || !frame || loading || !current()) return;
        clearTimeout(restoring);
        const ticket = generation;
        restoring = setTimeout(() => {
            if (ticket !== generation || !current() || notified || !frame) return;
            const s = useStore.getState();
            const texture = s.contentTextures.find(t => t.id === localId);
            if (texture?.type === 'video' || texture?.type === 'r2_video') {
                const v = videoFor(localId);
                if (!v || v.readyState < 2 || v.seeking || (frame.playing && v.paused)) {
                    readyToPresent();
                    return;
                }
            }
            notified = true;
            restored();
        }, 250);
    }
    function align(force = false) {
        if (!current() || !frame || loading || !localId) return;
        const video = videoFor(localId);
        if (video?.error) {
            report('這台裝置無法播放 Drive 影片，請檢查網路與權限後重試');
            useStore.getState().setLiveRole('pausedFollow');
            return;
        }
        if (!video || video.readyState < 1 || (!force && video.seeking)) return;
        const s = useStore.getState();
        const desired = livePosition(frame.offset, frame.playing, frame.startedAt?.toMillis?.() ?? null, video.duration);
        if (!frame.playing && !video.paused) video.pause();
        if (Math.abs(video.currentTime - desired) > (frame.playing ? (force ? .18 : .55) : .035)) {
            video.currentTime = desired;
            s.setVideoCurrentTime(desired);
        }
        if (s.videoPlaying !== frame.playing) s.setVideoPlaying(frame.playing);
    }
    function apply() {
        if (!frame || loading || !current()) return;
        const s = useStore.getState();
        const initial = !applied;
        const hold = !!frame.rigValues && !frame.playing;
        const media = s.contentTextures.find(t => t.id === localId);
        const timed = hasMediaTimeline(media);
        const pausedCueId = timed && hold && frame.cueId && s.cues.some(c => c.id === frame?.cueId)
            ? frame.cueId : null;
        const cueChanged = initial || frame.cueId !== applied?.cueId;
        if (frame.cueId && cueChanged && (!timed || !frame.playing)) s.applyCue(frame.cueId);
        const latest = useStore.getState();
        if (latest.liveRigHold !== hold || latest.pausedCueId !== pausedCueId) {
            useStore.setState({ liveRigHold: hold, pausedCueId });
        }
        if ((initial || applied?.layoutId !== frame.layoutId) && frame.layoutId !== undefined &&
            (frame.layoutId === null || s.ledLayouts.some(l => l.id === frame?.layoutId) ||
             (s.autoMatchLedLayout && singleLedLayout(frame.layoutId,s.stageObjects)))) {
            s.setClientLayoutOverride(frame.layoutId,'live');
        }
        const seek = initial || applied?.playing !== frame.playing || applied?.offset !== frame.offset ||
            applied?.startedAt?.toMillis?.() !== frame.startedAt?.toMillis?.();
        if (seek) align(true);
        // Apply timecoded motion locally. Static overrides, non-keyframed
        // sliders and the exact paused state still travel from the operator.
        if (initial || cueChanged || seek || JSON.stringify(applied?.rigValues) !== JSON.stringify(frame.rigValues)) {
            applyRigs(frame, initial || cueChanged || (hold && seek));
        }
        applied = frame;
    }
    async function load(target: LiveState, ticket: number) {
        const valid = () => current() && generation === ticket;
        let media = localDrive(useStore.getState(), target);
        if (target.videoId && !media) {
            const folder = useStore.getState().gdriveFolders[project];
            if (folder) {
                request = new AbortController();
                await syncGDriveFolder(project, folder, { signal: request.signal });
                if (!valid()) return;
                media = localDrive(useStore.getState(), target);
            }
            if (!media) throw new Error('missing');
        }
        if (media) {
            const state = useStore.getState();
            if (state.activeContentId !== media.id || !state.contentTextures.some(t => t.id === media!.id)) {
                if (!await playGDriveVideo(media, { autoPlay: false, current: valid })) {
                    if (valid()) throw new Error('superseded');
                    return;
                }
            }
            if (!valid()) return;
            localId = media.id;
            // Resume is an explicit retry. A failed <video> keeps its error
            // even when the same playlist entry is reselected by React.
            const existing = videoFor(localId);
            if (existing?.error) existing.load();
        }
        loading = false;
        if (!valid()) return;
        report('');
        apply();
        const texture = useStore.getState().contentTextures.find(t => t.id === localId);
        if (localId && (texture?.type === 'video' || texture?.type === 'r2_video')) {
            slow = setTimeout(() => {
                if (valid() && (videoFor(localId)?.readyState ?? 0) < 2) {
                    report('等待這台裝置載入 Drive 影片');
                }
            }, 6000);
            if (frame?.playing && !useStore.getState().videoPlaying) useStore.getState().setVideoPlaying(true);
            releaseVideo = watchReadyVideo(() => videoFor(localId), video => {
                if (!valid()) return;
                clearTimeout(slow);
                report('');
                const ready = () => align(true);
                ready();
                readyToPresent();
                video.addEventListener('playing', ready);
                return () => video.removeEventListener('playing', ready);
            });
        } else readyToPresent();
    }
    // Heartbeats and playlist refreshes must not restart an in-flight seek.
    const drift = setInterval(() => align(), 2200);
    const visible = () => { if (!document.hidden) align(true); };
    document.addEventListener('visibilitychange', visible);
    return {
        update(next: LiveState) {
            if (!current()) return;
            frame = next;
            const key = JSON.stringify([next.broadcasterId, next.videoId, next.driveFileId]);
            if (key === lastKey) { apply(); return; }
            lastKey = key;
            const ticket = ++generation;
            clearTimeout(slow);
            clearTimeout(restoring);
            request?.abort();
            releaseVideo?.();
            localId = null;
            applied = null;
            loading = true;
            void load(next, ticket).catch(() => {
                if (current() && ticket === generation) {
                    report('找不到主控影片，請更新雲端清單');
                    useStore.getState().setLiveRole('pausedFollow');
                }
            });
        },
        dispose() {
            disposed = true;
            releaseVideo?.();
            request?.abort();
            clearInterval(drift);
            clearTimeout(slow);
            clearTimeout(restoring);
            document.removeEventListener('visibilitychange', visible);
        },
    };
}
