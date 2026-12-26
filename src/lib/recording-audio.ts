type Movie = HTMLVideoElement & {
    audioTracks?: { length: number };
};

type Graph = { context: AudioContext; source: MediaElementAudioSourceNode; monitor: GainNode };
const graphs = new WeakMap<HTMLVideoElement, Graph>();

// Safari: a media element can only be connected to a Web Audio source once.
// Keep its original monitor path alive between takes, and close on disposal.
export function disposeMovieAudio(video: HTMLVideoElement) {
    const graph = graphs.get(video);
    if (!graph) return;
    graphs.delete(video);
    graph.source.disconnect();
    graph.monitor.disconnect();
    void graph.context.close().catch(() => {});
}

export interface MovieAudio {
    track?: MediaStreamTrack;
    ready: Promise<void>;
    release: () => void;
    viaGraph: boolean;
    hasSignal: () => boolean;
}

export function connectMovieAudio(video: Movie): MovieAudio {
    if (video.audioTracks?.length === 0) {
        return { viaGraph: false, hasSignal: () => false, ready: Promise.resolve(), release() {} };
    }
    let g = graphs.get(video);
    if (!g) {
        // A studio interface can default to 96 kHz, which the platform AAC
        // encoder may reject even when it reports MP4 support.
        const context = new AudioContext({ sampleRate: 48000 });
        try {
            const monitor = context.createGain();
            const source = context.createMediaElementSource(video);
            source.connect(monitor);
            monitor.connect(context.destination);
            g = { context, source, monitor };
            graphs.set(video, g);
        } catch (error) {
            void context.close().catch(() => {});
            throw error;
        }
    }
    const { source, monitor, context } = g;
    const dest = context.createMediaStreamDestination();
    // captureStream() on a muted or previously ended media element can
    // return a live but empty track. Record before the monitor gain instead.
    const meter = context.createAnalyser();
    meter.fftSize = 2048;
    const samples = new Float32Array(meter.fftSize);
    let heard = false;
    source.connect(meter);
    meter.connect(dest);
    monitor.gain.value = video.muted ? 0 : video.volume;
    const ready = context.resume();
    // Avoid an unhandled rejection if a native file picker is still open.
    void ready.catch(() => {});
    return {
        track: dest.stream.getAudioTracks()[0], ready, viaGraph: true,
        hasSignal() {
            if (heard) return true;
            meter.getFloatTimeDomainData(samples);
            heard = samples.some(x => Math.abs(x) > 0.00003);
            return heard;
        },
        release: () => {
            meter.disconnect();
            try { source.disconnect(meter); } catch { /* source already disposed */ }
            dest.stream.getTracks().forEach(t => t.stop());
            monitor.gain.value = 1;
        },
    };
}
