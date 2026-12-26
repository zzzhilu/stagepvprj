'use client';

import { useCallback, useEffect, useRef } from 'react';
import { getTimelineVideo } from '@/components/canvas/VideoManager';
import { useStore, cancelRigAnimation, applyTimelineFrame } from '@/store/useStore';
import { stageSessionId } from '@/lib/stage-project';
import { restorePausedFrame } from '@/lib/stage-video';
import { isAppleWebKit } from '@/lib/device';
import { captureWebKitMirror, firstMovingPicture, prepareWebKitCapture, releaseWebKitCapture } from '@/lib/webkit-frame';
import { connectMovieAudio, type MovieAudio } from '@/lib/recording-audio';
import { recordingShot, stageCamera, type RecordingHeight } from '@/lib/recording-shot';
import { recordingFormat, recordingName, recordingSink, type RecordedFile } from '@/lib/recording-file';

interface TakeOptions {
    canvas: HTMLCanvasElement;
    height: RecordingHeight;
    shot: string;
    direct: boolean;
    silent: boolean;
}

function abort() { return new DOMException('已取消錄製', 'AbortError'); }
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function record(options: TakeOptions, action: AbortSignal): Promise<RecordedFile> {
    const { canvas, height } = options;
    const webKit = isAppleWebKit(navigator.userAgent);
    const state = useStore.getState();
    const clip = state.contentTextures.find(t => t.id === state.activeContentId);
    const video = clip && getTimelineVideo(clip.id, clip.file_path);
    const camera = stageCamera(canvas);
    const original = camera?.read();
    const session = stageSessionId();
    if (!clip || !video || state.cameraStreamActive || !Number.isFinite(video.duration) || video.duration <= 0) {
        throw new Error('正在等待影片長度。請等到播放列顯示片長再開始。');
    }
    if (!camera || !original || state.isRecordingMode || !state.firstFrameRendered) {
        throw new Error('舞台還在載入，請稍候再錄製。');
    }
    const shot = recordingShot(state, options.shot, original);
    const duration = video.duration;
    const previous = { time: video.currentTime, playing: state.videoPlaying && !video.paused,
        muted: video.muted, volume: video.volume, loop: video.loop, rate: video.playbackRate };
    const restore = {
        drawingMode: state.drawingMode, measureMode: state.measureMode, walkMode: state.walkMode,
        paperFigureMode: state.paperFigureMode, gizmoEnabled: state.gizmoEnabled, selectedObjectId: state.selectedObjectId,
        selectedLightId: state.selectedLightId, selectedNullId: state.selectedNullId,
        recordingHeight: state.recordingHeight, isRecordingMode: false,
    };
    const same = () => stageSessionId() === session && useStore.getState().activeContentId === clip.id &&
        video === getTimelineVideo(clip.id, clip.file_path);
    const doc = document.documentElement;
    const title = document.title;
    const events = new AbortController();
    const signal = events.signal;
    const current = () => same() && canvas.isConnected && !video.error && stageCamera(canvas) === camera;
    let audio: MovieAudio | undefined;
    let sink: Awaited<ReturnType<typeof recordingSink>> | undefined;
    let recorder: MediaRecorder | undefined, stream: MediaStream | undefined;
    let started = false, complete = false, early = false, armed = false, closed = false;
    let error: Error | undefined;
    let finish!: () => void;
    const finished = new Promise<void>(resolve => { finish = resolve; });
    const stop = (reason?: Error) => {
        if (reason && !error) error = reason;
        if (closed) return;
        closed = true;
        if (recorder && recorder.state !== 'inactive') recorder.stop();
        else if (!started) finish();
    };
    const sourceFailed = () => stop(new Error('來源影片無法繼續播放。請先確認這台裝置能播放影片，再重試。'));
    const check = () => {
        if (error) throw error;
        if (action.aborted || closed) throw abort();
        if (!current()) throw new Error('影片或舞台已更換，這次錄製已取消。');
    };
    const requested = () => {
        if (action.reason === 'save' && started) { early = true; stop(); }
        else stop(abort());
    };
    const fit = () => doc.style.setProperty('--stage-movie-scale', String(Math.min(innerWidth / 1280, innerHeight / 720)));
    const keyboard = (e: KeyboardEvent) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === 'Escape' || e.code === 'KeyR') {
            if (started && !e.shiftKey) { early = true; stop(); }
            else stop(abort());
        }
    };
    const lastFrame = () => {
        if (!started || closed) return;
        audio?.hasSignal();
        document.title = '● ' + Math.floor(100 * video.currentTime / duration) + '% · StagePV 錄製';
    };
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let firstTick: ReturnType<typeof setTimeout> | undefined;
    let stopWatching: (() => void) | undefined;
    let slowDrawing = false;
    function suspend() {
        if (!started || closed) return;
        if (recorder?.state === 'recording') recorder.pause();
        document.title = 'Ⅱ 等待影片 · StagePV';
        clearTimeout(timeout);
        if (!document.hidden) timeout = setTimeout(() => {
            stop(new Error('影片已等待超過 90 秒。請檢查網路和影片存取權限。'));
        }, 90000);
    }
    function resume() {
        if (document.hidden || closed) return;
        clearTimeout(timeout);
        if (recorder?.state === 'paused') recorder.resume();
    }
    const visibility = () => {
        if (!started || closed) return;
        if (document.hidden) { suspend(); video.pause(); }
        else { void video.play().then(resume, sourceFailed); }
    };
    const stopOnRoute = useStore.subscribe((s, prior) => {
        if (s.activeContentId !== clip.id || s.cameraStreamActive || stageSessionId() !== session ||
            (prior.isRecordingMode && !s.isRecordingMode)) stop(abort());
    });
    action.addEventListener('abort', requested, { once: true, signal });
    try {
        // Prime audio and the native save picker inside the same user gesture.
        if (!options.silent) {
            try { audio = connectMovieAudio(video); }
            catch { throw new Error('無法取得原音。請確認影片能出聲，或改選「只錄畫面」。'); }
        }
        const format = recordingFormat(!!audio?.track);
        if (!format) throw new Error('這個瀏覽器目前無法錄製舞台。');
        sink = await recordingSink(recordingName(clip.name || '舞台', format.ext), format, options.direct);
        if (audio) await audio.ready;
        check();
        armed = true;
        const focused = document.activeElement;
        if (focused instanceof HTMLElement) focused.blur();
        fit();
        doc.setAttribute('data-stage-take', 'preparing');
        document.title = '準備錄製 · StagePV';
        window.addEventListener('resize', fit, { signal });
        window.addEventListener('keydown', keyboard, { capture: true, signal });
        window.addEventListener('pagehide', () => stop(abort()), { signal });
        window.addEventListener('beforeunload', e => {
            if (started && !closed) { e.preventDefault(); e.returnValue = true; }
        }, { signal });
        canvas.addEventListener('webglcontextlost', () => {
            stop(new Error('3D 繪圖中斷。請等舞台畫面恢復後再試，或改用較低畫質。'));
        }, { signal });
        video.addEventListener('error', sourceFailed, { signal });
        cancelRigAnimation();
        if (state.liveRole === 'following') state.setLiveRole('pausedFollow');
        video.pause();
        useStore.setState({
            isRecordingMode: true, recordingHeight: height, videoPlaying: false, videoCurrentTime: 0, pausedCueId: null,
            drawingMode: false, measureMode: false, walkMode: false, paperFigureMode: false,
            gizmoEnabled: false, selectedObjectId: null, selectedLightId: null, selectedNullId: null,
        });
        video.loop = false;
        video.playbackRate = 1;
        if (audio?.viaGraph) { video.muted = false; video.volume = 1; }
        if (video.currentTime !== 0 || video.ended) video.currentTime = 0;
        camera.place(shot);
        // Let the actual postprocessing chain and its mirror/LED passes settle
        // at the requested resolution and frame 0, before starting the clock.
        const wait = performance.now();
        let stable = 0;
        while (stable < 3) {
            check();
            if (performance.now() - wait > 30000) {
                throw new Error('無法準備起始影格。請確認影片能回到開頭，或改用 720p。');
            }
            await delay(35);
            const ready = !document.hidden && video.readyState >= 2 && !video.seeking && video.currentTime < .08 &&
                canvas.width === height * 16 / 9 && canvas.height === height;
            stable = ready ? stable + 1 : 0;
        }
        check();
        stream = canvas.captureStream(30);
        if (webKit) {
            // Establish the capture surface on the paused opening frame.
            // Attaching a new WebGL stream at play time can clip the start.
            const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
            slowDrawing = await prepareWebKitCapture(track, action);
            check();
            if (slowDrawing) {
                const fail = () => stop(new Error('錄製畫面無法繼續更新，請改用其他瀏覽器重試。'));
                try {
                    const mirror = captureWebKitMirror(canvas, signal, fail);
                    if (mirror) {
                        stream.getTracks().forEach(t => t.stop());
                        stream = mirror;
                    }
                } catch {
                    // Keep the direct stream and the slow-frame warning.
                }
            }
        }
        if (audio?.track) {
            if (audio.track.readyState !== 'live') throw new Error('來源音軌中斷，請重新載入影片。');
            stream.addTrack(audio.track);
        }
        recorder = new MediaRecorder(stream, {
            mimeType: format.mime, videoBitsPerSecond: height === 1080 ? 8500000 : 4500000,
            ...(audio?.track ? { audioBitsPerSecond: 160000 } : {}),
        });
        let mime = format.mime;
        const file = sink;
        recorder.ondataavailable = e => {
            if (e.data.type) mime = e.data.type;
            file.push(e.data, () => stop(new Error('檔案寫入太慢或空間不足，請改用其他磁碟。')));
        };
        recorder.onstop = finish;
        recorder.onerror = () => stop(new Error('瀏覽器無法編碼這段錄影。請改用其他畫質或瀏覽器再試。'));
        video.addEventListener('waiting', suspend, { signal });
        video.addEventListener('playing', resume, { signal });
        video.addEventListener('timeupdate', lastFrame, { signal });
        video.addEventListener('ended', () => { complete = true; stop(); }, { once: true, signal });
        document.addEventListener('visibilitychange', visibility, { signal });
        const encoder = recorder;
        const begin = () => {
            if (closed || started) return;
            stopWatching?.();
            clearTimeout(firstTick);
            if (document.hidden || !current()) { stop(abort()); return; }
            try {
                // Small in-memory MP4s do not need periodic flushes. Avoid
                // fragment boundaries in WebKit's short video-only streams.
                if (webKit && !options.direct && duration <= 60) encoder.start();
                else encoder.start(1000);
                started = true;
                doc.setAttribute('data-stage-take', 'recording');
            } catch {
                stop(new Error('瀏覽器無法開始錄製。請改用其他畫質或瀏覽器再試。'));
            }
        };
        // On desktop Safari the decoder may not be advancing for hundreds
        // of ms after play(), even when readyState is HAVE_ENOUGH_DATA.
        // Keep that silence out of the take. Other engines are already in
        // sync when the recorder starts just before play().
        if (webKit) {
            timeout = setTimeout(sourceFailed, 30000);
            video.addEventListener('playing', () => {
                // WebKit can dispatch playing at a frozen time of zero while
                // the audio graph is warming up. Use the media clock, never
                // a fixed trim: a clip may intentionally open in silence.
                const startTime = performance.now();
                if (audio?.track) stopWatching = firstMovingPicture(video, begin);
                const watchClock = () => {
                    if (closed || started) return;
                    if (document.hidden || !current()) { stop(abort()); return; }
                    // On some Macs currentTime first jumps ahead of both the
                    // audio graph and the displayed picture. Prefer whichever
                    // arrives first. Bound the fallback for slow/silent clips.
                    const fallback = Math.min(stopWatching ? .12 : .05, duration / 4);
                    if (!audio?.track || audio.hasSignal() || video.currentTime >= fallback) {
                        begin();
                    } else if (performance.now() - startTime > 30000) {
                        sourceFailed();
                    } else {
                        firstTick = setTimeout(watchClock, 8);
                    }
                };
                watchClock();
            }, { once: true, signal });
        } else {
            begin();
            check();
        }
        state.setVideoPlaying(true);
        void video.play().catch(() => {
            if ((!document.hidden || !started) && !closed) stop(new Error('瀏覽器未允許影片播放。請先播放影片，再按錄製。'));
        });
        await finished;
        if (error) throw error;
        if (!early && !complete) throw new Error('錄製提前中斷，請重新錄製。');
        const seconds = complete ? duration : video.currentTime;
        video.pause();
        state.setVideoPlaying(false);
        document.title = '儲存錄影 · StagePV';
        const result = await file.commit(mime);
        sink = undefined;
        return { ...result, hasAudio: audio?.hasSignal() ?? false, early, seconds, slowDrawing };
    } finally {
        events.abort();
        clearTimeout(timeout);
        clearTimeout(firstTick);
        stopWatching?.();
        stopOnRoute();
        if (recorder && recorder.state !== 'inactive') recorder.stop();
        stream?.getTracks().forEach(track => track.stop());
        audio?.release();
        if (webKit && stream && !document.hidden && canvas.isConnected) {
            // Give the encoder time to release the original dimensions before
            // react-three-fiber restores the viewport and pixel ratio.
            await delay(160);
            releaseWebKitCapture(canvas);
        }
        if (armed) {
            doc.removeAttribute('data-stage-take');
            doc.style.removeProperty('--stage-movie-scale');
            document.title = title;
            if (stageSessionId() === session) {
                if (same()) {
                    video.pause();
                    video.loop = previous.loop;
                    video.playbackRate = previous.rate;
                    video.muted = previous.muted;
                    video.volume = previous.volume;
                    if (!video.error && video.readyState >= 1) video.currentTime = previous.time;
                    if (!previous.playing) restorePausedFrame(video, previous.time);
                    applyTimelineFrame({ stageObjects: state.stageObjects, stageLights: state.stageLights, rigValues: state.rigValues });
                    useStore.setState({ ...restore, videoCurrentTime: previous.time, videoPlaying: previous.playing,
                        pausedCueId: previous.playing ? null : state.pausedCueId });
                    if (previous.playing) void video.play().catch(() => { if (same()) state.setVideoPlaying(false); });
                } else useStore.setState(restore);
                if (stageCamera(canvas) === camera) camera.place(original);
                if (state.liveRole === 'following' && useStore.getState().liveRole === 'pausedFollow') {
                    state.setLiveRole('following');
                }
            }
        }
        if (sink) await sink.abort();
    }
}

export function useRecorder() {
    const active = useRef<AbortController | null>(null);
    const startRecording = useCallback(async (options: TakeOptions) => {
        if (active.current) throw new Error('正在錄製中');
        const job = new AbortController();
        active.current = job;
        try { return await record(options, job.signal); }
        finally { if (active.current === job) active.current = null; }
    }, []);
    useEffect(() => () => active.current?.abort(), []);
    const stopRecording = useCallback(() => active.current?.abort('save'), []);
    return { startRecording, stopRecording };
}
