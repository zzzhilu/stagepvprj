import * as T from 'three';
import { isAppleWebKit } from './device';

// Reuse Three's video callback to schedule a demand frame. Allocating another
// callback per LED or sampling the decoder at monitor refresh would duplicate work.
class StageVideo extends T.VideoTexture {
    lastFrame = -Infinity;
    constructor(video: HTMLVideoElement, private readonly wake: Listener) {
        super(video);
    }
    override set needsUpdate(value: boolean) {
        super.needsUpdate = value;
        if (value && 'requestVideoFrameCallback' in this.image) {
            this.lastFrame = performance.now();
            this.wake();
        }
    }
}

// One decoder callback and one Three.Source per playing element. LED panels
// share the GPU upload but have independent offset/repeat matrices.
export class VideoTile extends T.Texture {
    readonly isVideoTexture = true;
    constructor(private readonly original: T.VideoTexture) {
        super();
        this.copy(original);
        this.update();
    }
    update() { this.version = this.original.version; }
}

type Listener = () => void;
const listeners = new Set<Listener>();
const connections = new Set<Listener>();
let source: T.VideoTexture | null = null;
let connected: HTMLVideoElement | null = null;
export function subscribeVideo(listener: Listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
export function currentVideoTexture() { return source; }

// The selected element can be installed after the playlist has changed or
// already have its metadata by the time the client control mounts. Observe
// that same decoder without starting playback or waiting for a frame callback.
export function watchVideoSize(get: () => HTMLVideoElement | null, report: (w:number,h:number) => void) {
    let watching: HTMLVideoElement | null = null;
    const events = ['loadedmetadata','loadeddata','resize'];
    function measure() {
        const video = watching;
        if (video && video === get() && video.videoWidth && video.videoHeight) {
            report(video.videoWidth,video.videoHeight);
        }
    }
    function attach() {
        const next = connected && connected === get() ? connected : null;
        if (watching === next) return;
        events.forEach(event => watching?.removeEventListener(event,measure));
        watching = next;
        events.forEach(event => watching?.addEventListener(event,measure));
        measure();
    }
    connections.add(attach);
    attach();
    return () => {
        connections.delete(attach);
        events.forEach(event => watching?.removeEventListener(event,measure));
        watching = null;
    };
}

// The take restores both the paused clock and the operator's pose. The
// decoder will report the same seek again. Treat that frame as already
// sampled, then let the next real scrub or play sample the timeline.
const restoredTimes = new WeakMap<HTMLVideoElement, number>();
export function restorePausedFrame(video: HTMLVideoElement, time: number) {
    restoredTimes.set(video, time);
}
export function consumePausedFrame(video: HTMLVideoElement, time: number, playing: boolean) {
    const saved = restoredTimes.get(video);
    if (saved === undefined) return false;
    restoredTimes.delete(video);
    return !playing && Math.abs(saved - time) < .0001;
}

// Attach to the matching decoder after it has data, even when the caller
// resolved a Drive URL before React installed the replacement video element.
export function watchReadyVideo(get: () => HTMLVideoElement | null, attach: (v: HTMLVideoElement) => void | (() => void)) {
    let release: void | (() => void);
    let previous: HTMLVideoElement | null = null;
    function refresh() {
        const video = get();
        const ready = video && video.readyState >= 2 && source?.image === video ? video : null;
        if (previous === ready) return;
        release?.();
        previous = ready;
        release = ready ? attach(ready) : undefined;
    }
    const stop = subscribeVideo(refresh);
    refresh();
    return () => { stop(); release?.(); };
}

export function livePosition(offset: number, playing: boolean, started: number | null, duration: number, now = Date.now()) {
    const elapsed = playing && started !== null ? Math.max(0, now - started) / 1000 : 0;
    const time = Number.isFinite(offset) ? Math.max(0, offset + elapsed) : 0;
    if (!Number.isFinite(duration) || duration <= 0) return time;
    return playing ? time % duration : Math.min(time, duration);
}

export function connectVideo(video: HTMLVideoElement, invalidate: Listener,
    webKit = typeof navigator !== 'undefined' && isAppleWebKit(navigator.userAgent)) {
    connected = video;
    connections.forEach(notify => notify());
    let master: StageVideo | null = null;
    const callback: boolean = typeof video.requestVideoFrameCallback === 'function';
    let primed = false;
    function refresh() {
        if (connected !== video || video.readyState < 2) return;
        if (!master) {
            master = new StageVideo(video, invalidate);
            master.colorSpace = T.SRGBColorSpace;
            master.flipY = false;
            master.needsUpdate = true;
            source = master;
            listeners.forEach(notify => notify());
        } else {
            master.needsUpdate = true;
        }
        if (!callback) {
            invalidate();
            // A detached legacy decoder can report HAVE_ENOUGH_DATA with
            // transparent pixels until its first seek. Commit the initial frame
            // once, without playing, advancing, or repositioning live streams.
            if (!primed && !video.srcObject && Number.isFinite(video.duration) && video.duration > 0) {
                primed = true;
                if (video.paused && !video.seeking && video.currentTime === 0 &&
                    video.seekable.length > 0 && video.seekable.start(0) === 0) {
                    try { video.currentTime = 0; } catch { /* Non-seekable media. */ }
                }
            }
        }
    }
    // Some embedded browsers expose rVFC but suspend callbacks on a detached
    // media element. Keep the timeline moving if media time still progresses.
    function catchUp() {
        if (callback && master && !video.paused && performance.now() - master.lastFrame > 250) refresh();
    }
    // A paused Safari seek can report the new clock while the GPU still
    // exposes the old decoded frame. Upload once more after it has settled.
    // Coalesce scrubbing, and never start a loop or seek a second time.
    let settled: ReturnType<typeof setTimeout> | undefined;
    function seeked() {
        refresh();
        clearTimeout(settled);
        if (!webKit || !video.paused || video.srcObject) return;
        const time = video.currentTime;
        settled = setTimeout(() => {
            if (video.paused && !video.seeking && video.currentTime === time) refresh();
        }, 135);
    }
    video.addEventListener('timeupdate', catchUp);
    video.addEventListener('pause', refresh);
    video.addEventListener('loadeddata', refresh);
    video.addEventListener('canplay', refresh);
    video.addEventListener('playing', refresh);
    video.addEventListener('seeked', seeked);
    refresh();
    return () => {
        video.removeEventListener('timeupdate', catchUp);
        video.removeEventListener('pause', refresh);
        video.removeEventListener('loadeddata', refresh);
        video.removeEventListener('canplay', refresh);
        video.removeEventListener('playing', refresh);
        video.removeEventListener('seeked', seeked);
        clearTimeout(settled);
        if (connected === video) {
            connected = null;
            source = null;
            connections.forEach(notify => notify());
            listeners.forEach(notify => notify());
        }
        master?.dispose();
        master = null;
    };
}
