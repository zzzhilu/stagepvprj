import { useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { isAppleWebKit } from '@/lib/device';
import { syncWebKitFrame } from '@/lib/webkit-frame';

// Retry only the renderer. Reloading the page would drop a local draft or
// uncommitted client edits, and replaying a Cue would change the rig state.
export function useCanvasRecovery() {
    const [lost, report] = useState(false);
    const [attempt, retry] = useState(0);
    const notice = lost ? (
        <div role="alert" className="absolute left-1/2 top-1/2 z-[55] w-[min(90%,21rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-white/15 bg-slate-950/95 p-4 text-sm text-white shadow-xl">
            <strong>3D 畫面暫停</strong>
            <p className="my-2 text-slate-300">瀏覽器暫時無法使用 WebGL 2。請關閉其他使用 3D 的分頁，再試一次。重試會保留目前的專案內容。</p>
            <button type="button" className="min-h-11 rounded-lg bg-teal-300 px-4 font-medium text-slate-950"
                onClick={() => { report(false); retry(n => n + 1); }}>
                重新啟動 3D
            </button>
        </div>
    ) : null;
    return { attempt, report, notice };
}

export function WebKitCanvasSync({ report }: { report: (lost: boolean) => void }) {
    const renderer = useThree(state => state.gl);
    const canvas = renderer.domElement;
    const invalidate = useThree(state => state.invalidate);
    useEffect(() => {
        const context = renderer.getContext();
        const cleanup = isAppleWebKit(navigator.userAgent) ? syncWebKitFrame(canvas, invalidate) : undefined;
        let health = 0;
        // A tab may be suspended briefly while changing orientation. Allow
        // automatic recovery first. Check at startup too in case loss occurred
        // before React attached the listener.
        const check = () => {
            window.clearTimeout(health);
            if (document.hidden) return;
            health = window.setTimeout(() => {
                if (!canvas.isConnected || document.hidden || !canvas.clientWidth || !canvas.clientHeight) return;
                report(context.isContextLost() || !context.drawingBufferWidth || !context.drawingBufferHeight);
            }, 1700);
        };
        const restored = () => {
            report(false);
            invalidate();
            check();
        };
        check();
        document.addEventListener('visibilitychange', check);
        window.addEventListener('pageshow', check);
        canvas.addEventListener('webglcontextlost', check);
        canvas.addEventListener('webglcontextrestored', restored);
        return () => {
            cleanup?.();
            window.clearTimeout(health);
            document.removeEventListener('visibilitychange', check);
            window.removeEventListener('pageshow', check);
            canvas.removeEventListener('webglcontextlost', check);
            canvas.removeEventListener('webglcontextrestored', restored);
        };
    }, [canvas, invalidate, report, renderer]);
    return null;
}
