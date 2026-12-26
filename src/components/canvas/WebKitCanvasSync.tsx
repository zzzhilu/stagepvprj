import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { isAppleWebKit } from '@/lib/device';

// After a backing-store resize, WebKit can present a black layer even while
// WebGL draws complete, non-black frames. A single canvas-to-canvas transfer
// refreshes the presentation surface. Never use readPixels or poll per frame.
export function WebKitCanvasSync() {
    const canvas = useThree(state => state.gl.domElement);
    const invalidate = useThree(state => state.invalidate);
    useEffect(() => {
        if (!isAppleWebKit(navigator.userAgent)) return;
        let timeout = 0;
        const tile = document.createElement('canvas');
        tile.width = tile.height = 1;
        const sync = () => {
            window.clearTimeout(timeout);
            if (document.hidden) return;
            timeout = window.setTimeout(() => {
                if (!canvas.isConnected || !canvas.width || !canvas.height || document.hidden) return;
                try {
                    tile.getContext('2d')?.drawImage(canvas, 0, 0, 1, 1);
                } catch {
                    // A suspended context can only draw again after restoration.
                }
                invalidate();
            }, 90);
        };
        const observer = new MutationObserver(sync);
        observer.observe(canvas, { attributes: true, attributeFilter: ['width','height'] });
        document.addEventListener('visibilitychange', sync);
        window.addEventListener('pageshow', sync);
        canvas.addEventListener('webglcontextrestored', sync);
        return () => {
            observer.disconnect();
            window.clearTimeout(timeout);
            document.removeEventListener('visibilitychange', sync);
            window.removeEventListener('pageshow', sync);
            canvas.removeEventListener('webglcontextrestored', sync);
        };
    }, [canvas, invalidate]);
    return null;
}
