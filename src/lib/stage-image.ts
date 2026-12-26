import * as T from 'three';
import { useCallback, useSyncExternalStore } from 'react';
import { useThree } from '@react-three/fiber';

type Listener = () => void;
type Kind = 'image' | 'gif';
type Feed = {
    key: string;
    texture: T.Texture | null;
    listeners: Map<Listener, Listener>;
    stop: AbortController;
};
const feeds = new Map<string, Feed>();
type SizeListener = (w:number,h:number) => void;
const sizeListeners = new Map<string, Set<SizeListener>>();
const tiles = new WeakMap<T.Texture, Set<T.Texture>>();

function reportSize(texture:T.Texture, report:SizeListener) {
    const image = texture.image as HTMLImageElement | HTMLCanvasElement;
    if ('naturalWidth' in image) report(image.naturalWidth,image.naturalHeight);
    else report(image.width,image.height);
}

// Passive observation only. An LED owns the texture feed and its lifetime.
// Checking a layout must not start a second fetch or a second GIF decoder.
export function watchStageImageSize(url:string, kind:Kind, report:SizeListener) {
    const key = kind + ':' + url;
    const group = sizeListeners.get(key) ?? new Set<SizeListener>();
    sizeListeners.set(key,group);
    group.add(report);
    const loaded = feeds.get(key)?.texture;
    if (loaded) reportSize(loaded,report);
    return () => {
        group.delete(report);
        if (!group.size) sizeListeners.delete(key);
    };
}

export function followImageFrame(source: T.Texture | null, tile: T.Texture | null) {
    if (!source || !tile) return;
    const views = tiles.get(source);
    views?.add(tile);
    return () => { views?.delete(tile); };
}

function configure(texture: T.Texture) {
    texture.colorSpace = T.SRGBColorSpace;
    texture.minFilter = texture.magFilter = T.LinearFilter;
    texture.generateMipmaps = false;
    texture.flipY = false;
}

function surface() {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    return ctx;
}

type Reader = {
    count: number;
    draw: (index: number, context: CanvasRenderingContext2D) => Promise<number> | number;
    close: () => void;
};

// Keep compressed blocks, one patch, and (only for disposal=3) the region to
// restore. A long animation no longer allocates width × height × frames × 4.
async function fallbackReader(data: ArrayBuffer): Promise<Reader> {
    const { parseGIF, decompressFrame } = await import('gifuct-js');
    const gif = parseGIF(data);
    const frames = gif.frames.filter(f => 'image' in f);
    if (!frames.length) throw new Error('Empty GIF');
    const patch = surface();
    let saved: ImageData | undefined;
    let previous: { left: number; top: number; width: number; height: number; disposal: number } | undefined;
    return {
        count: frames.length,
        draw(index, ctx) {
            const { width, height } = gif.lsd;
            if (index === 0) {
                if (!previous) { ctx.canvas.width = width; ctx.canvas.height = height; }
                ctx.clearRect(0,0,width,height);
            } else if (previous?.disposal === 2) {
                ctx.clearRect(previous.left, previous.top, previous.width, previous.height);
            } else if (previous?.disposal === 3 && saved) {
                ctx.putImageData(saved, previous.left, previous.top);
            }
            const frame = decompressFrame(frames[index], gif.gct, true);
            const d = frame.dims;
            saved = frame.disposalType === 3 ? ctx.getImageData(d.left, d.top, d.width, d.height) : undefined;
            if (patch.canvas.width !== d.width) patch.canvas.width = d.width;
            if (patch.canvas.height !== d.height) patch.canvas.height = d.height;
            const pixels = patch.createImageData(d.width, d.height);
            pixels.data.set(frame.patch);
            patch.putImageData(pixels, 0, 0);
            // Transparent patch pixels preserve the previous frame.
            ctx.drawImage(patch.canvas, d.left, d.top);
            previous = { ...d, disposal: frame.disposalType };
            return Math.max(20, frame.delay || 100);
        },
        close() { saved = undefined; patch.canvas.width = 0; },
    };
}

async function nativeReader(data: ArrayBuffer): Promise<Reader> {
    const decoder = new ImageDecoder({ data, type: 'image/gif', preferAnimation: true });
    try {
        await decoder.tracks.ready;
        const count = decoder.tracks.selectedTrack?.frameCount;
        if (!count) throw new Error('Empty GIF track');
        return {
            count,
            async draw(frameIndex, ctx) {
                const { image } = await decoder.decode({ frameIndex });
                try {
                    if (ctx.canvas.width !== image.displayWidth) ctx.canvas.width = image.displayWidth;
                    if (ctx.canvas.height !== image.displayHeight) ctx.canvas.height = image.displayHeight;
                    ctx.clearRect(0,0,image.displayWidth,image.displayHeight);
                    ctx.drawImage(image, 0, 0);
                    return Math.max(20, (image.duration || 100000) / 1000);
                } finally { image.close(); }
            },
            close: () => decoder.close(),
        };
    } catch (error) {
        decoder.close();
        throw error;
    }
}

function publish(feed: Feed, texture: T.Texture) {
    if (feed.stop.signal.aborted) { texture.dispose(); return; }
    if (!feed.texture) {
        configure(texture);
        feed.texture = texture;
        sizeListeners.get(feed.key)?.forEach(report => reportSize(texture,report));
        for (const notify of feed.listeners.keys()) notify();
    }
    for (const invalidate of new Set(feed.listeners.values())) invalidate();
}

async function animate(feed: Feed, url: string) {
    const signal = feed.stop.signal;
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('GIF HTTP ' + response.status);
    const data = await response.arrayBuffer();
    if (signal.aborted) return;
    const context = surface();
    const texture = new T.CanvasTexture(context.canvas);
    const windows = new Set<T.Texture>();
    tiles.set(texture, windows);
    let reader: Reader | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let native = typeof ImageDecoder !== 'undefined';
    let decoding = false;
    function onVisibilityChange() {
        clearTimeout(timer);
        if (!document.hidden && !decoding && !signal.aborted) void tick();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    const stop = () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        clearTimeout(timer);
        reader?.close();
        reader = undefined;
        windows.clear();
        context.canvas.width = 0;
    };
    signal.addEventListener('abort', stop, { once: true });
    async function tick() {
        if (signal.aborted || document.hidden || decoding) return;
        decoding = true;
        try {
            const started = performance.now();
            reader ??= await (native ? nativeReader(data) : fallbackReader(data));
            if (signal.aborted) return stop();
            const delay = await reader.draw(frame, context);
            if (signal.aborted) return;
            texture.needsUpdate = true;
            for (const view of windows) view.version = texture.version;
            publish(feed, texture);
            if (reader.count === 1) {
                // The published canvas owns the only frame. Release the compressed bytes too.
                reader.close();
                reader = undefined;
                document.removeEventListener('visibilitychange', onVisibilityChange);
                signal.removeEventListener('abort', stop);
                return;
            }
            frame = (frame + 1) % reader.count;
            if (!document.hidden) timer = setTimeout(tick, Math.max(1, delay - (performance.now() - started)));
        } catch (error) {
            if (signal.aborted) return;
            if (!native) {
                console.warn('GIF decode failed', error);
                return;
            }
            reader?.close();
            reader = undefined;
            native = false;
            frame = 0;
            if (!document.hidden) timer = setTimeout(tick, 0);
        } finally {
            decoding = false;
        }
    }
    await tick();
}

function open(key: string, url: string, kind: Kind): Feed {
    const feed: Feed = { key, listeners: new Map(), texture: null, stop: new AbortController() };
    feeds.set(key, feed);
    if (kind === 'image') {
        new T.TextureLoader().load(url, texture => publish(feed, texture), undefined, () => {
            if (!feed.stop.signal.aborted) console.warn('Stage image could not be loaded');
        });
    } else {
        void animate(feed, url).catch(error => {
            if (!feed.stop.signal.aborted) console.warn('GIF load failed', error);
        });
    }
    return feed;
}

const noImage = () => null;

// One in-flight fetch and one decoder per current asset, regardless of LED count.
// Drop the entire source after the last consumer (including a floor plan) leaves.
export function useStageImage(url: string | null, kind: Kind = 'image') {
    const invalidate = useThree(s => s.invalidate);
    const key = url ? kind + ':' + url : '';
    const subscribe = useCallback((notify: Listener) => {
        if (!url) return () => {};
        const feed = feeds.get(key) ?? open(key, url, kind);
        feed.listeners.set(notify, invalidate);
        return () => {
            feed.listeners.delete(notify);
            if (feed.listeners.size) return;
            queueMicrotask(() => {
                if (feed.listeners.size || feeds.get(key) !== feed) return;
                feeds.delete(key);
                feed.stop.abort();
                feed.texture?.dispose();
                feed.texture = null;
            });
        };
    }, [key, url, kind, invalidate]);
    return useSyncExternalStore(subscribe, () => feeds.get(key)?.texture ?? null, noImage);
}
