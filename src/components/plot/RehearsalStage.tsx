'use client';

import { useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import type { Group } from 'three';
import { StageModels } from '@/components/canvas/StageModels';
import { KitRenderer } from '@/components/canvas/KitRenderer';
import { useCanvasRecovery, WebKitCanvasSync } from '@/components/canvas/WebKitCanvasSync';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { isAppleWebKit, isMobileDevice } from '@/lib/device';
import { PlotScene } from './PlotScene';

const kitOnly = () => KitRenderer;

// The isolated page accepts built-in models only. Use the exact editor model
// tree, attachments and camera without downloading video, post FX, GLTF/HDR
// loaders or remote project services. No clock or loop on an idle frame.
export function RehearsalStage() {
    const models = useMemo(() => new Map<string, Group>(), []);
    const mobile = isMobileDevice();
    const recovery = useCanvasRecovery();
    // WebKit can drop the composited frame when the canvas changes size.
    // Keep the last frame for the one-off sync on rotation and tab restore.
    const retainFrame = typeof navigator !== 'undefined' && isAppleWebKit(navigator.userAgent);
    return (
        <ErrorBoundary
            fallback={
                <p role="alert" style={{ color: 'white', padding: '6rem 2rem' }}>
                    無法啟動 3D 預覽，請使用支援 WebGL 2 的瀏覽器。你仍可在面板調整座標並匯出擺位檔。
                </p>
            }
        >
            <Canvas
                key={recovery.attempt}
                gl={{
                    antialias: !mobile,
                    powerPreference: 'high-performance',
                    alpha: false,
                    preserveDrawingBuffer: retainFrame,
                }}
                frameloop="demand"
                camera={{ position: [0, 5, 10], fov: 50 }}
                dpr={mobile ? [1, 1.5] : [1, 2]}
            >
                <color attach="background" args={['#000']} />
                <ambientLight intensity={0.1} />
                <directionalLight position={[8.112, 16.383, 8.112]} intensity={0.32} />
                <directionalLight position={[-10, 10, -5]} intensity={0.128} />
                <hemisphereLight intensity={0.05} groundColor="#444" />
                <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                    <planeGeometry args={[100, 100]} />
                    <meshStandardMaterial color="#1a1a1a" roughness={0.8} metalness={0.2} />
                </mesh>
                <StageModels models={models} plotting envMap={null} rendererFor={kitOnly} />
                <PlotScene />
                <WebKitCanvasSync report={recovery.report} />
            </Canvas>
            {recovery.notice}
        </ErrorBoundary>
    );
}
