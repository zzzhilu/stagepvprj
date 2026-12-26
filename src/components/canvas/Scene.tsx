'use client';

import { Canvas, useThree } from '@react-three/fiber';
import { Preload } from '@react-three/drei';
import { LedFieldProvider } from './LedFieldProvider';
import { SceneGraph } from './SceneGraph';
import { Suspense, useEffect, useState } from 'react';
import { useStore } from '@/store/useStore';
import { setCanvasRef } from '@/components/client/VideoControls';
import { isAppleWebKit, isMobileDevice } from '@/lib/device';
import { useCanvasRecovery, WebKitCanvasSync } from './WebKitCanvasSync';
import { currentVideoTexture } from '@/lib/stage-video';
import { driveWebKitCapture } from '@/lib/webkit-frame';

function LoadingFallback() {
    return (
        <mesh>
            <boxGeometry args={[1, 1, 1]} />
            <meshBasicMaterial color="#333" wireframe />
        </mesh>
    );
}

// [效能重構配套] 3D 端不再訂閱 rigValues(改 useFrame getState 讀取以避免全場 re-render),
// 此元件專責:rigValues 變化時 invalidate,確保 demand frameloop 下拖機關滑桿畫面即時更新。
// 精簡模式 60fps 鎖幀:frameloop 維持 demand,由此驅動器以固定 60Hz invalidate——
// 穩定 60fps 且高刷新率螢幕(144Hz)不會超跑浪費。
function FrameDriver({ active, webkitTake }: { active: boolean; webkitTake: boolean }) {
    const getRoot = useThree((state) => state.get);
    const invalidate = useThree((state) => state.invalidate);
    const liteMode = useStore((state) => state.liteMode);
    useEffect(() => {
        if (!active || (!liteMode && !webkitTake)) return;
        // The recorder asks for 30 fps. Video callbacks and controls can
        // also request frames. Avoid a parallel full-refresh-rate render
        // loop when WebKit is copying and encoding the same surface.
        if (webkitTake) return driveWebKitCapture(invalidate, timestamp => {
            const { advance, gl } = getRoot();
            if (!gl.domElement.isConnected || gl.getContext().isContextLost()) return;
            // The decoder can outrun both rAF and its video frame callbacks.
            // Use the same texture, camera and effects as a normal stage draw.
            const texture = currentVideoTexture();
            if (texture && !texture.image.paused && texture.image.readyState >= 2) texture.needsUpdate = true;
            advance(timestamp, false);
        });
        const id = setInterval(() => invalidate(), 1000 / 60);
        return () => clearInterval(id);
    }, [liteMode, webkitTake, active, invalidate, getRoot]);
    return null;
}

function RigInvalidator() {
    const invalidate = useThree((state) => state.invalidate);
    useEffect(() => {
        return useStore.subscribe((state, prev) => {
            if (state.perfectRenderEnabled !== prev.perfectRenderEnabled || state.activeViewId !== prev.activeViewId ||
                state.stageLights !== prev.stageLights || state.rigValues !== prev.rigValues || state.rigs !== prev.rigs || state.cues !== prev.cues ||
                state.liveRigHold !== prev.liveRigHold || state.pausedCueId !== prev.pausedCueId ||
                state.activeContentId !== prev.activeContentId || state.contentTextures !== prev.contentTextures ||
                state.gdriveVideos !== prev.gdriveVideos || state.r2Videos !== prev.r2Videos ||
                (!state.videoPlaying && state.videoCurrentTime !== prev.videoCurrentTime)) {
                invalidate();
            }
        });
    }, [invalidate]);
    return null;
}

function CanvasRefCapture() {
    const canvas = useThree(s => s.gl.domElement);
    useEffect(() => {
        setCanvasRef(canvas);
        return () => setCanvasRef(null);
    }, [canvas]);

    return null;
}

export default function Scene({ plot }: { plot?: React.ReactNode }) {
    // Static frames sleep in every render mode. Video, live capture and
    // time-based effects own a continuous loop only while active.
    const videoPlaying = useStore((state) => state.videoPlaying);
    const contentTextures = useStore((state) => state.contentTextures);
    const activeContentId = useStore((state) => state.activeContentId);
    const r2Videos = useStore((state) => state.r2Videos);
    const gdriveVideos = useStore((state) => state.gdriveVideos);
    const isRecordingMode = useStore((state) => state.isRecordingMode);
    const outputHeight = useStore(s => s.recordingHeight);
    const gizmoEnabled = useStore((state) => state.gizmoEnabled);
    const cameraStreamActive = useStore((state) => state.cameraStreamActive);
    const paperFigureMode = useStore((state) => state.paperFigureMode);
    const walkMode = useStore((state) => state.walkMode);

    // Check if active content is a video.
    // ⚠️ 必須與 VideoControls 的 isVideoActive 判斷一致 —— GDrive/R2 影片的 active content
    // 可能不在 contentTextures(或 type 不符),只查 contentTextures 會漏判,
    // 導致 frameloop 停在 demand、VideoTimelineController 的 useFrame 不跑 → 時間軸 cue 不觸發。
    const activeContent = activeContentId
        ? contentTextures.find(t => t.id === activeContentId)
        : null;
    const activeR2Video = activeContentId ? r2Videos?.find(v => v.id === activeContentId) : null;
    const activeGDriveVideo = activeContentId ? gdriveVideos?.find(v => v.id === activeContentId) : null;
    const isVideoActive = activeContent
        ? activeContent.type === 'video' || activeContent.type === 'r2_video'
        : !!activeR2Video || !!activeGDriveVideo;

    const liteMode = useStore((state) => state.liteMode);
    const animatedScreen = useStore(s => s.stageObjects.some(o => o.model_path === '__projection_screen__' &&
        (!s.liteMode || s.liteModeKeepIds.includes(o.id))));
    // Modern video/camera sources wake this canvas once per decoded frame.
    // Legacy decoders still need the manager's render-loop texture update.
    const manualVideo = typeof HTMLVideoElement === 'undefined' ||
        !('requestVideoFrameCallback' in HTMLVideoElement.prototype);
    const live = animatedScreen || (manualVideo && ((isVideoActive && videoPlaying) || cameraStreamActive)) ||
        isRecordingMode || gizmoEnabled || paperFigureMode || walkMode;
    const [webKit] = useState(() => typeof navigator !== 'undefined' && isAppleWebKit(navigator.userAgent));
    const webkitTake = webKit && isRecordingMode;
    const frameloop = !liteMode && !webkitTake && live ? 'always' : 'demand';

    // 行動裝置畫質降載開關:只在「手機/平板」生效,桌機維持完整畫質。
    // 裝置類型一個 session 內不變,故只在掛載時判定一次(Scene 為 ssr:false,僅 client 執行)。
    const [isMobile] = useState<boolean>(() => isMobileDevice());
    // The preserved MSAA buffer can lose its WebGL context on WebKit
    // when switching to a recording resolution. The effect passes already
    // render without MSAA and apply SMAA to the composed image.
    const nativeAA = !isMobile && !webKit;
    const recovery = useCanvasRecovery();

    return (<>
        <Canvas
            key={recovery.attempt}
            className={isRecordingMode ? 'stage-recording-viewport' : undefined}
            resize={{ offsetSize: isRecordingMode }}
            gl={{
                antialias: nativeAA,
                powerPreference: 'high-performance',
                failIfMajorPerformanceCaveat: false,
                preserveDrawingBuffer: true, // 截圖(ClientToolbar)依賴此 buffer,必須恆開,勿條件化
                alpha: false,
            }}
            // Keep backing resolution stable across mode switches. Resizing
            // mid-switch can leave the WebKit compositor with a black surface.
            dpr={isRecordingMode ? outputHeight / 720 : isMobile ? [1, 1.5] : [1, 2]}
            camera={{ position: [0, 5, 10], fov: 50 }}
            style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}
            shadows="soft"
            frameloop={frameloop}
        >
            <color attach="background" args={['#000']} />

            <Suspense fallback={<LoadingFallback />}>
                <LedFieldProvider><SceneGraph mobile={isMobile} plot={plot} /></LedFieldProvider>
                <RigInvalidator />
                <FrameDriver active={live} webkitTake={webkitTake} />
            </Suspense>

            <Preload all />
            <CanvasRefCapture />
            <WebKitCanvasSync report={recovery.report} />
        </Canvas>
        {recovery.notice}
    </>);
}
