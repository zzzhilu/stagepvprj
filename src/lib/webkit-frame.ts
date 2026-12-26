const releasing = new WeakMap<HTMLCanvasElement, number>();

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
