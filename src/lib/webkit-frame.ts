const releasing = new WeakMap<HTMLCanvasElement, number>();

// Some WebKit compositors present the WebGL display buffer only once per
// second even while foreground timers and the media clock are running.
// Only after that stall has been measured, capture an equally sized 2D
// surface. The pixels still come from the fully composited stage.
export function captureWebKitMirror(canvas: HTMLCanvasElement, signal: AbortSignal, failed: () => void) {
    const mirror = document.createElement('canvas');
    mirror.width = canvas.width;
    mirror.height = canvas.height;
    if (signal.aborted) return;
    const gl = canvas.getContext('webgl2');
    const context = mirror.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!gl || !context || gl.isContextLost()) return;
    const { width, height } = mirror;
    // A direct drawImage of this surface can wait for WebKit's next display
    // update. Read the preserved stage instead, without touching GL state.
    // Reuse the row views and copy from bottom-left to top-left exactly once.
    const pixels = context.createImageData(width, height);
    const bytes = new Uint8Array(width * height * 4);
    const step = width * 4;
    const rows = Array.from({ length: height }, (_, y) =>
        bytes.subarray((height - 1 - y) * step, (height - y) * step));
    const copy = () => {
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        for (let y = 0; y < height; y++) pixels.data.set(rows[y], y * step);
        context.putImageData(pixels, 0, 0);
    };
    copy();
    const stream = mirror.captureStream(30);
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
    if (!track) return;
    const timer = window.setInterval(() => {
        if (document.hidden || signal.aborted) return;
        if (!canvas.isConnected || gl.isContextLost() || canvas.width !== mirror.width || canvas.height !== mirror.height) {
            failed();
            return;
        }
        try {
            copy();
            track.requestFrame?.();
        } catch {
            failed();
        }
    }, 1000 / 30);
    signal.addEventListener('abort', () => {
        window.clearInterval(timer);
        track.stop();
        mirror.width = mirror.height = 1;
    }, { once: true });
    return stream;
}

// A visible WebKit window can get one animation callback per second while
// media and timers still run normally. Only in that case, ask the same R3F
// root to draw at the recording cadence. Never catch up a backlog of frames.
export function driveWebKitCapture(invalidate: () => void, draw: (timestamp: number) => void) {
    let frame: number | undefined;
    let last = performance.now(), previous = last;
    let fallback = false;
    function presented() {
        frame = undefined;
        const now = performance.now();
        if (now - last < 120) fallback = false;
        last = now;
    }
    const timer = window.setInterval(() => {
        const now = performance.now();
        const blocked = now - previous > 125;
        previous = now;
        if (document.hidden || blocked) {
            // A busy main thread or a background tab must not start more work.
            fallback = false;
            last = now;
            if (document.hidden) return;
        }
        if (frame === undefined) frame = requestAnimationFrame(presented);
        if (now - last > 250) fallback = true;
        if (fallback && now - last > 25) draw(now);
        else invalidate();
    }, 1000 / 30);
    return () => {
        window.clearInterval(timer);
        if (frame !== undefined) cancelAnimationFrame(frame);
    };
}

// A resize may be reflected by canvas.width before WebKit has composited
// the new WebGL surface. Warm it on the paused first frame. Use actual
// presentation opportunities as well as the minimum settling time, and
// bound the wait if a tab is hidden or a GPU stalls.
export function prepareWebKitCapture(track: CanvasCaptureMediaStreamTrack | undefined, signal: AbortSignal) {
    return new Promise<boolean>((resolve, reject) => {
        const start = performance.now();
        let frames = 0, raf = 0, last = start, stalled = 0;
        const finish = (ready: boolean) => {
            cancelAnimationFrame(raf);
            clearTimeout(limit);
            signal.removeEventListener('abort', cancelled);
            if (ready || signal.aborted) resolve(stalled >= 2);
            else reject(new Error('起始畫面尚未就緒。請保持視窗在前景，或改用 720p 再試。'));
        };
        const cancelled = () => finish(false);
        const limit = window.setTimeout(cancelled, 6000);
        function frame() {
            frames++;
            const now = performance.now();
            if (now - last > 400) stalled++;
            last = now;
            if (frames >= 3 && now - start >= 200) finish(true);
            else raf = requestAnimationFrame(frame);
        }
        if (signal.aborted) return cancelled();
        signal.addEventListener('abort', cancelled, { once: true });
        try { track?.requestFrame?.(); } catch { /* the 30 fps stream still requests frames */ }
        raf = requestAnimationFrame(frame);
    });
}

// A paused preview can still deliver a callback for frame zero. Look
// for a decoded picture after it, and stop observing as soon as the
// encoder starts. This is only armed for desktop WebKit with audio.
export function firstMovingPicture(video: HTMLVideoElement, seen: () => void) {
    if (typeof video.requestVideoFrameCallback !== 'function') return;
    let request: number | undefined;
    const next: VideoFrameRequestCallback = (_, frame) => {
        if (request === undefined) return;
        if (frame.mediaTime > 0) {
            request = undefined;
            seen();
        } else request = video.requestVideoFrameCallback(next);
    };
    request = video.requestVideoFrameCallback(next);
    return () => {
        if (request !== undefined) video.cancelVideoFrameCallback?.(request);
        request = undefined;
    };
}

// After captureStream stops, WebKit may still be releasing a shared surface.
// Let the first resize draw through WebGL alone. Do not move those pixels to
// a second canvas as the browser switches back to the client view.
export function releaseWebKitCapture(canvas: HTMLCanvasElement) {
    releasing.set(canvas, performance.now() + 800);
}

// A WebKit canvas may present a blank layer after its backing store has
// changed, even though WebGL has rendered a complete frame. Schedule one
// transfer when the resize settles. Keep it outside the render loop.
export function syncWebKitFrame(canvas: HTMLCanvasElement, render: () => void) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 1;
    let timer = 0;
    const sync = () => {
        window.clearTimeout(timer);
        if (document.hidden) return;
        timer = window.setTimeout(() => {
            if (document.hidden || !canvas.isConnected || !canvas.width || !canvas.height) return;
            // Recording continuously draws the stage. Avoid an extra read
            // back through the 2D compositor at the same time as WebKit is
            // allocating or releasing its canvas-capture buffers.
            const until = releasing.get(canvas);
            if (until !== undefined) releasing.delete(canvas);
            if (document.documentElement.dataset.stageTake || (until !== undefined && performance.now() < until)) {
                render();
                return;
            }
            try {
                tile.getContext('2d')?.drawImage(canvas, 0, 0, 1, 1);
            } catch {
                // Safari can reject canvas transfers on some GPU backends.
                // Still request a fresh frame, without a blocking GPU read.
            }
            render();
        }, 90);
    };
    const observer = new MutationObserver(sync);
    observer.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pageshow', sync);
    canvas.addEventListener('webglcontextrestored', sync);
    sync();
    return () => {
        observer.disconnect();
        window.clearTimeout(timer);
        document.removeEventListener('visibilitychange', sync);
        window.removeEventListener('pageshow', sync);
        canvas.removeEventListener('webglcontextrestored', sync);
    };
}
