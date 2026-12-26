import { OrbitControls, PerspectiveCamera, useProgress } from '@react-three/drei';
import { useStore } from '@/store/useStore';
import { StageModels } from './StageModels';
import { DrawingOverlay } from './DrawingOverlay';
import { fitFov } from '@/lib/design/framing';
import { registerStageCamera } from '@/lib/recording-shot';
import { registerInkCamera } from '@/lib/feedback-camera';
import { pickRenderer } from './pick-renderer';
import { isDeck } from '@/lib/stage-kit';
import { PaperFigureRenderer } from './PaperFigureRenderer';
import { CameraCapture } from './CameraCapture';
import { VideoManager } from './VideoManager';
import { VideoTimelineController } from './VideoTimelineController';
import { StageLightRenderer } from './StageLightRenderer';
import { WalkModeController } from './WalkModeController';
import { MeasurementScene } from '@/components/client/MeasurementOverlay';
import { EffectComposer, Bloom, SMAA, ToneMapping, N8AO, Vignette } from '@react-three/postprocessing';
import { useFrame, useThree } from '@react-three/fiber';
import { useRef, useEffect, useState, useMemo } from 'react';
import { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { PerfectRenderEnvironment } from './PerfectRenderEnvironment';
import { ToneMappingMode } from 'postprocessing';
import { CameraMarkers } from './CameraMarkers';
import { setParallaxBox, setParallaxEnabled } from '@/lib/parallax-envmap';
import { planarReflectionUniforms } from '@/lib/planar-reflection';
import { REFLECT_LAYER } from '@/lib/reflect-layer';
import { useLedField } from './LedFieldProvider';
import { LedSpillLight } from './LedSpillLight';

// Only the LED layer feeds the reflection probe. Rendering its receivers
// into their own texture triggers a framebuffer feedback loop on WebKit.
/**
 * 舞台板平面反射(反射做在被 🪞 標記的物件自己的材質上,見 lib/planar-reflection.ts)。
 * 只反射 LED 素材:鏡像相機 layers 只設 REFLECT_LAYER,而僅 LED mesh 被加入該層,
 * 因此桁架/舞台/場館完全不參與反射渲染 —— 又快又乾淨(無法線暴露、無遞迴過曝)。
 * 全場一個反射平面(高度取第一個標記物件);每幀一次額外渲染,僅完美渲染 + beauty 模式啟用。
 */
const _mirrorNormal = new THREE.Vector3(0, 1, 0);
const _mirrorPlanePos = new THREE.Vector3();
const _mirrorCamPos = new THREE.Vector3();
const _mirrorRot = new THREE.Matrix4();
const _mirrorView = new THREE.Vector3();
const _mirrorLook = new THREE.Vector3();
const _mirrorTarget = new THREE.Vector3();
const _mirrorPlane = new THREE.Plane();
const _mirrorClip = new THREE.Vector4();
const _mirrorQ = new THREE.Vector4();
const _mirrorClearColor = new THREE.Color();
const _mirrorSize = new THREE.Vector2();
const MIRROR_BIAS = new THREE.Matrix4().set(
    0.5, 0, 0, 0.5,
    0, 0.5, 0, 0.5,
    0, 0, 0.5, 0.5,
    0, 0, 0, 1
);

function PlanarMirror() {
    const perfectRenderEnabled = useStore((s) => s.perfectRenderEnabled);
    const renderMode = useStore((s) => s.renderMode);
    const reflectionMirror = useStore((s) => s.reflectionMirror);
    const reflectionBlur = useStore((s) => s.reflectionBlur);
    // 指紋 selector:只在「第一個標記物件 / 其設定高度 / 包圍盒底面」變化時 re-render
    const planeKey = useStore((s) => {
        const t = s.stageObjects.find((o) => o.planarReflector);
        if (!t) return '';
        const y = t.reflectorConfig?.y ?? s.objectBounds[t.id]?.[isDeck(t) ? 'max':'min'][1];
        return `${t.id}|${y ?? ''}`;
    });
    const [targetId, yStr] = planeKey.split('|');
    const planeY = yStr !== undefined && yStr !== '' ? parseFloat(yStr) : NaN;
    const active = perfectRenderEnabled && renderMode === 'beauty' && !!targetId && Number.isFinite(planeY);

    // 診斷:標記了卻沒有高度(未設 Y 且尚無包圍盒)→ 提示而非靜默失敗
    useEffect(() => {
        if (perfectRenderEnabled && targetId && !Number.isFinite(planeY)) {
            console.warn('[PlanarMirror] 已標記物件但尚無反射高度(未設定 Y 且無包圍盒資料):', targetId);
        }
    }, [perfectRenderEnabled, targetId, planeY]);

    const mirrorCamera = useRef<THREE.PerspectiveCamera | null>(null);
    const mirror = useMemo(() => {
        if (!active) return null;
        const rt = new THREE.WebGLRenderTarget(1024, 1024, {
            // 開啟 mipmap:模糊改用硬體三線性 mip 插值(等同 roughness 的模糊原理)
            generateMipmaps: true,
            minFilter: THREE.LinearMipmapLinearFilter,
            magFilter: THREE.LinearFilter,
        });
        return { rt };
    }, [active]);

    useEffect(() => {
        const u = planarReflectionUniforms;
        if (!mirror) {
            u.uMirrorActive.value = 0;
            return;
        }
        u.uMirrorMap.value = mirror.rt.texture;
        return () => {
            u.uMirrorActive.value = 0;
            u.uMirrorMap.value = null;
            mirror.rt.dispose();
        };
    }, [mirror]);

    // 滑桿即時更新 uniform(不重建)
    useEffect(() => {
        planarReflectionUniforms.uMirrorStrength.value = reflectionMirror; // 鏡面強度
        planarReflectionUniforms.uMirrorBlur.value = reflectionBlur * 0.3; // 滑桿 0–20 → mip LOD 0–6
    }, [reflectionMirror, reflectionBlur]);

    // 預設優先序(0):在主畫面 / 後製 composer 渲染之前更新反射畫面 → 同一幀內一致(demand 模式不會停在舊畫面)
    useFrame(({ gl, scene, camera }) => {
        const u = planarReflectionUniforms;
        if (!mirror || !(camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
            u.uMirrorActive.value = 0;
            return;
        }
        _mirrorCamPos.setFromMatrixPosition(camera.matrixWorld);
        // 相機在平面下方:看不到反射面,跳過渲染
        if (_mirrorCamPos.y <= planeY + 1e-3) {
            u.uMirrorActive.value = 0;
            return;
        }

        // 反射貼圖解析度跟隨畫布(半解析度,反射本就模糊)
        gl.getDrawingBufferSize(_mirrorSize);
        const w = THREE.MathUtils.clamp(Math.round(_mirrorSize.x * 0.5), 256, 2048);
        const h = THREE.MathUtils.clamp(Math.round(_mirrorSize.y * 0.5), 256, 2048);
        if (mirror.rt.width !== w || mirror.rt.height !== h) mirror.rt.setSize(w, h);
        u.uMirrorTexel.value.set(1 / w, 1 / h);
        u.uMirrorPlaneY.value = planeY;

        // 鏡像相機(移植自 three Reflector:對 y = planeY 平面鏡射主相機)
        if (!mirrorCamera.current) {
            mirrorCamera.current = new THREE.PerspectiveCamera();
            mirrorCamera.current.layers.set(REFLECT_LAYER);
        }
        const vc = mirrorCamera.current;
        _mirrorPlanePos.set(0, planeY, 0);
        _mirrorRot.extractRotation(camera.matrixWorld);
        _mirrorView.subVectors(_mirrorPlanePos, _mirrorCamPos).reflect(_mirrorNormal).negate().add(_mirrorPlanePos);
        _mirrorLook.set(0, 0, -1).applyMatrix4(_mirrorRot).add(_mirrorCamPos);
        _mirrorTarget.subVectors(_mirrorPlanePos, _mirrorLook).reflect(_mirrorNormal).negate().add(_mirrorPlanePos);
        vc.position.copy(_mirrorView);
        vc.up.set(0, 1, 0).applyMatrix4(_mirrorRot).reflect(_mirrorNormal);
        vc.lookAt(_mirrorTarget);
        vc.far = camera.far;
        vc.updateMatrixWorld();
        vc.projectionMatrix.copy(camera.projectionMatrix);

        // 世界座標 → 反射貼圖投影座標(材質 shader 用)
        u.uMirrorMatrix.value.copy(MIRROR_BIAS).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);

        // 斜近裁切面:平面以下的物件(例如落地 LED 被舞台板擋住的下半段)不進反射
        _mirrorPlane.setFromNormalAndCoplanarPoint(_mirrorNormal, _mirrorPlanePos).applyMatrix4(vc.matrixWorldInverse);
        _mirrorClip.set(_mirrorPlane.normal.x, _mirrorPlane.normal.y, _mirrorPlane.normal.z, _mirrorPlane.constant);
        const e = vc.projectionMatrix.elements;
        _mirrorQ.set(
            (Math.sign(_mirrorClip.x) + e[8]) / e[0],
            (Math.sign(_mirrorClip.y) + e[9]) / e[5],
            -1,
            (1 + e[10]) / e[14]
        );
        _mirrorClip.multiplyScalar(2 / _mirrorClip.dot(_mirrorQ));
        e[2] = _mirrorClip.x;
        e[6] = _mirrorClip.y;
        e[10] = _mirrorClip.z + 1;
        e[14] = _mirrorClip.w;
        vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();

        // 渲染(只有 LED 層;背景清成黑色,避免背景色被加到反射上)
        const prevTarget = gl.getRenderTarget();
        const prevXr = gl.xr.enabled;
        const prevShadowAuto = gl.shadowMap.autoUpdate;
        const prevBackground = scene.background;
        gl.getClearColor(_mirrorClearColor);
        const prevClearAlpha = gl.getClearAlpha();

        const face = gl.getActiveCubeFace();
        const mip = gl.getActiveMipmapLevel();
        try {
            gl.xr.enabled = false;
            gl.shadowMap.autoUpdate = false;
            scene.background = null;
            gl.setClearColor(0x000000, 1);
            gl.setRenderTarget(mirror.rt);
            gl.state.buffers.depth.setMask(true);
            if (!gl.autoClear) gl.clear();
            gl.render(scene, vc);
        } finally {
            gl.setRenderTarget(prevTarget, face, mip);
            gl.setClearColor(_mirrorClearColor, prevClearAlpha);
            scene.background = prevBackground;
            gl.shadowMap.autoUpdate = prevShadowAuto;
            gl.xr.enabled = prevXr;
        }
        u.uMirrorActive.value = 1;
    });

    return null;
}

/**
 * 首幀信號:資產載入完成後,實際渲染出第一幀時通知 store。
 * 載入進行中會把旗標歸零,確保旗標語意 = 「資產完成後的首幀」。
 * AssetLoadingOverlay 以此作為隱藏 loading 畫面的最終關卡。
 */
function FirstFrameGate() {
    // LoadingManager may start a request during another component's render.
    // Read the flag at frame time instead of re-rendering this gate synchronously.
    const requestFrame = useThree(s => s.invalidate);
    useEffect(() => useProgress.subscribe((next, prev) => {
        if (prev.active !== next.active) requestFrame();
    }), [requestFrame]);
    const setFirstFrameRendered = useStore((state) => state.setFirstFrameRendered);
    const framesAfterIdleRef = useRef(0);

    useFrame(({ invalidate }) => {
        const flag = useStore.getState().firstFrameRendered;
        if (useProgress.getState().active) {
            // 載入活動中:歸零(進入新一輪載入)
            framesAfterIdleRef.current = 0;
            if (flag) setFirstFrameRendered(false);
        } else {
            // 無載入活動:連續渲染數幀後判定首幀已穩定呈現
            framesAfterIdleRef.current += 1;
            if (!flag && framesAfterIdleRef.current < 2) invalidate();
            if (framesAfterIdleRef.current >= 2 && !flag) {
                setFirstFrameRendered(true);
            }
        }
    });

    return null;
}

export function SceneGraph({ mobile, plot }: { mobile: boolean; plot?:React.ReactNode }) {
    const field = useLedField();
    const requestFrame = useThree(s => s.invalidate);
    const bounds = useRef<ReturnType<typeof useStore.getState>['objectBounds'] | undefined>(undefined);
    const hasPanels = useStore(s => s.stageObjects.some(o => o.material_id === 'emissive' ||
        o.material_id === 'emissiveMesh' || o.type === 'moving_LED' || o.type === 'static_LED'));
    const ambientIntensity = useStore((state) => state.ambientIntensity);
    const directionalIntensity = useStore((state) => state.directionalIntensity);
    const mainLightAzimuth = useStore((state) => state.mainLightAzimuth);
    const mainLightElevation = useStore((state) => state.mainLightElevation);
    const bloomIntensity = useStore((state) => state.bloomIntensity);
    const bloomThreshold = useStore((state) => state.bloomThreshold);

    const [models] = useState(() => new Map<string, THREE.Group>());

    // Perfect Render Mode state
    const perfectRenderEnabled = useStore((state) => state.perfectRenderEnabled);
    const perfectLightScale = useStore((state) => state.perfectLightScale);
    const toneMappingOn = useStore((state) => state.toneMapping);
    // 反射更新頻率自適應用:內容變化中(影片播放/攝影機直播)才需要高頻更新
    const videoPlayingRT = useStore(state => state.contentTextures.some(t =>
        t.id === state.activeContentId && state.videoPlaying && (t.type === 'video' || t.type === 'r2_video')));
    const cameraStreamActiveRT = useStore((state) => state.cameraStreamActive);

    const controlsRef = useRef<OrbitControlsImpl>(null);
    const [savedTarget] = useState(()=>new THREE.Vector3());
    const cubeCameraRef = useRef<THREE.CubeCamera>(null);
    const [realtimeEnvMap, setRealtimeEnvMap] = useState<THREE.CubeTexture | null>(null);
    const lastProbeUpdate = useRef(-Infinity);
    const activeViewId = useStore((state) => state.activeViewId);
    const views = useStore((state) => state.views);
    const setActiveView = useStore((state) => state.setActiveView);
    const cameraRef = useRef<THREE.PerspectiveCamera>(null);
    const fov = useStore((state) => state.fov);
    const setFov = useStore((state) => state.setFov);

    // Drawing mode — disable orbit when drawing is active
    const drawingMode = useStore((state) => state.drawingMode);

    // Paper Figure mode
    const paperFigureMode = useStore((state) => state.paperFigureMode);

    // Walk Mode (first person)
    const walkMode = useStore((state) => state.walkMode);

    // CubeCamera for realtime LED reflections on stage surfaces
    useEffect(() => {
        if (!perfectRenderEnabled || !hasPanels) {
            setRealtimeEnvMap(null);
            setParallaxEnabled(false);
            return;
        }

        lastProbeUpdate.current = -Infinity;
        bounds.current = undefined;
        const cubeRenderTarget = new THREE.WebGLCubeRenderTarget(128, { // 128:反射柔糊已足夠,像素/PMREM 成本降 4 倍
            format: THREE.RGBAFormat,
            generateMipmaps: true,
            minFilter: THREE.LinearMipmapLinearFilter,
        });
        const cubeCamera = new THREE.CubeCamera(0.1, 300, cubeRenderTarget); // far 300:反射貼圖中遠景不可辨,大 far 只會爆炸性增加 6 面渲染成本
        cubeCamera.layers.set(REFLECT_LAYER);
        cubeCamera.position.set(0, 1, 0); // Position at stage level
        cubeCameraRef.current = cubeCamera;
        setRealtimeEnvMap(cubeRenderTarget.texture);
        requestFrame();
        setParallaxEnabled(true); // 反射 parallax 校正隨 perfect render 啟用

        return () => {
            cubeCameraRef.current = null;
            setParallaxEnabled(false);
            cubeRenderTarget.dispose();
        };
    }, [perfectRenderEnabled, hasPanels, requestFrame]);

    // Animation state refs (to avoid re-renders during animation)
    const animationRef = useRef<{
        active: boolean;
        startTime: number;
        duration: number;
        startPos: THREE.Vector3;
        endPos: THREE.Vector3;
        startTarget: THREE.Vector3;
        endTarget: THREE.Vector3;
        startFov: number;
        endFov: number;
    } | null>(null);

    const activeCamera = views.find(v => v.id === activeViewId)?.camera;
    const output = useThree(s => s.gl.domElement);
    const recording = useStore(s => s.isRecordingMode);
    const [annotating, setAnnotating] = useState(false);
    const inkPausedAt = useRef<number | null>(null);
    useEffect(() => {
        if (plot) return;
        return registerInkCamera(output, {
            getCamera: () => useStore.getState().isRecordingMode ? null : cameraRef.current,
            getOrbit: () => controlsRef.current,
            suspend: active => {
                // Opening a note mid-transition should not cancel a preset.
                const paused = inkPausedAt.current;
                if (!active && paused !== null && animationRef.current?.active) {
                    animationRef.current.startTime += performance.now() - paused;
                }
                inkPausedAt.current = active ? performance.now() : null;
                setAnnotating(active);
            },
            invalidate: requestFrame,
        });
    }, [output, plot, requestFrame]);
    useEffect(() => {
        if (plot) return;
        return registerStageCamera(output, {
            read: () => {
                const c = cameraRef.current, controls = controlsRef.current;
                return c && controls ? { position: c.position.toArray(), target: controls.target.toArray(), fov: c.fov } : null;
            },
            place: shot => {
                const c = cameraRef.current, controls = controlsRef.current;
                if (!c || !controls) return;
                animationRef.current = null;
                // Drain residual orbit damping before setting a precise frame.
                const damping = controls.enableDamping;
                controls.enableDamping = false;
                controls.update();
                c.position.fromArray(shot.position);
                controls.target.fromArray(shot.target);
                c.fov = shot.fov;
                c.updateProjectionMatrix();
                controls.update();
                controls.enableDamping = damping;
                requestFrame();
            },
        });
    }, [output, plot, requestFrame]);
    const targetFov = useThree(s => activeCamera
        ? fitFov(activeCamera.fov, s.size.width / s.size.height, activeCamera.frameAspect) : undefined);
    // Initialize camera animation when view changes
    useEffect(() => {
        if (inkPausedAt.current !== null || useStore.getState().isRecordingMode || !activeViewId || !controlsRef.current || !cameraRef.current) return;

        const view = views.find(v => v.id === activeViewId);
        if (!view) return;

        animationRef.current = {
            active: true,
            startTime: performance.now(),
            duration: 800, // Reduced for snappier transitions
            startPos: cameraRef.current.position.clone(),
            endPos: new THREE.Vector3(...view.camera.position),
            startTarget: controlsRef.current.target.clone(),
            endTarget: new THREE.Vector3(...view.camera.target),
            startFov: cameraRef.current.fov,
            endFov: targetFov ?? view.camera.fov,
        };
        // Update store FOV immediately so UI reflects target
        setFov(targetFov ?? view.camera.fov);
        requestFrame();
    }, [activeViewId, views, requestFrame, setFov, targetFov]);

    // Run animation in useFrame for sync with render loop
    useFrame(({ invalidate, gl, scene }) => {
        // Limit the six-face environment pass by time so both a 12 fps clip
        // and a high-refresh monitor retain the same reflection response.
        if (cubeCameraRef.current && perfectRenderEnabled) {
            const now = performance.now();
            const first = lastProbeUpdate.current === -Infinity;
            const live = videoPlayingRT || cameraStreamActiveRT;
            if ((!live || now - lastProbeUpdate.current >= 64) && (field?.probeChanged() || first)) {
                lastProbeUpdate.current = now;
                const shadows = gl.shadowMap.autoUpdate;
                gl.shadowMap.autoUpdate = false;
                try {
                    cubeCameraRef.current.update(gl, scene);
                } finally {
                    gl.shadowMap.autoUpdate = shadows;
                }
            }
            // Refresh the parallax box when model bounds arrive asynchronously.
            if (bounds.current !== useStore.getState().objectBounds) {
                bounds.current = useStore.getState().objectBounds;
                const st = useStore.getState();
                const ids = st.stageObjects.filter(o => o.type === 'venues').map(o => o.id);
                const useIds = ids.length > 0 ? ids : st.stageObjects.map(o => o.id);
                let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
                for (const id of useIds) {
                    const b = st.objectBounds[id];
                    if (!b) continue;
                    minX = Math.min(minX, b.min[0]); minY = Math.min(minY, b.min[1]); minZ = Math.min(minZ, b.min[2]);
                    maxX = Math.max(maxX, b.max[0]); maxY = Math.max(maxY, b.max[1]); maxZ = Math.max(maxZ, b.max[2]);
                }
                if (Number.isFinite(minX) && maxX > minX) {
                    setParallaxBox([minX, minY, minZ], [maxX, maxY, maxZ], [0, 1, 0]);
                }
            }
        }

        const anim = animationRef.current;
        if (inkPausedAt.current !== null || !anim || !anim.active || !cameraRef.current || !controlsRef.current) return;

        const elapsed = performance.now() - anim.startTime;
        const progress = Math.min(elapsed / anim.duration, 1);

        // Ease out cubic
        const ease = 1 - Math.pow(1 - progress, 3);

        cameraRef.current.position.lerpVectors(anim.startPos, anim.endPos, ease);
        controlsRef.current.target.lerpVectors(anim.startTarget, anim.endTarget, ease);

        // Lerp FOV
        cameraRef.current.fov = THREE.MathUtils.lerp(anim.startFov, anim.endFov, ease);
        cameraRef.current.updateProjectionMatrix();

        controlsRef.current.update();

        // Request next frame (for demand frameloop)
        invalidate();

        if (progress >= 1) {
            anim.active = false;
        }
    });

    return (
        <>
            {/* 3D 機位模型(導播參考) */}
            <PlanarMirror />
            <LedSpillLight />
            {!plot && !recording && <CameraMarkers />}

            <PerspectiveCamera
                ref={cameraRef}
                makeDefault
                position={[0, 5, 20]}
                fov={fov}
                near={0.1}
                far={5000}
            />

            {/* OrbitControls with vertical rotation limits (disabled during drawing/walkMode) */}
            {plot || <OrbitControls
                ref={controlsRef}
                makeDefault
                target={savedTarget}
                onChange={() => { if (controlsRef.current) savedTarget.copy(controlsRef.current.target); }}
                enabled={!annotating && !drawingMode && !paperFigureMode && !walkMode}
                enablePan={true}
                enableZoom={true}
                enableRotate={true}
                minDistance={2}
                maxDistance={500}
                minPolarAngle={0.1}
                maxPolarAngle={Math.PI * 0.85}
                dampingFactor={0.05}
                enableDamping={true}
                onStart={() => {
                    // Clear active view when user starts interacting with camera
                    if (activeViewId && !recording) {
                        setActiveView(null);
                    }
                }}
            />}

            {/* Walk Mode Controller — always mounted so WASD auto-enter works */}
            {!plot && !recording && !annotating && <WalkModeController />}

            {/* Helper component to capture camera state when triggered from Admin UI */}
            <CameraCapture controlsRef={controlsRef} />

            {/* Video Manager and its Timeline Cue Controller */}
            <VideoManager />
            <FirstFrameGate />
            <VideoTimelineController frozen={!!plot} />

            {/* Paper Figures (Billboard Sprites) */}
            <PaperFigureRenderer />

            {/* 3D Measurement Overlay */}
            {!recording && <MeasurementScene />}

            {/* Enhanced lighting for better model visibility */}
            {/* 完美渲染另有環境光 IBL,直接光按補償係數降低,避免同一組數值在兩模式亮度落差 */}
            <ambientLight intensity={ambientIntensity * (perfectRenderEnabled ? perfectLightScale : 1)} />
            <directionalLight
                position={[
                    20 * Math.cos(mainLightElevation * Math.PI / 180) * Math.sin(mainLightAzimuth * Math.PI / 180),
                    20 * Math.sin(mainLightElevation * Math.PI / 180),
                    20 * Math.cos(mainLightElevation * Math.PI / 180) * Math.cos(mainLightAzimuth * Math.PI / 180)
                ]}
                intensity={directionalIntensity * (perfectRenderEnabled ? perfectLightScale : 1)}
                castShadow={perfectRenderEnabled}
                shadow-mapSize-width={mobile ? 1024 : 2048}
                shadow-mapSize-height={mobile ? 1024 : 2048}
                shadow-camera-left={-30}
                shadow-camera-right={30}
                shadow-camera-top={30}
                shadow-camera-bottom={-30}
                shadow-camera-near={0.1}
                shadow-camera-far={60}
                shadow-bias={-0.001}
            />
            <directionalLight position={[-10, 10, -5]} intensity={directionalIntensity * 0.4 * (perfectRenderEnabled ? perfectLightScale : 1)} />
            <hemisphereLight intensity={Math.min(0.4, ambientIntensity * 0.5)} groundColor="#444" />

            {/* Perfect Render Environment - HDR, SpotLights, ContactShadows */}
            <PerfectRenderEnvironment mobile={mobile} />

            {/* Stage Light System - dynamic lights only in Perfect Render */}
            <StageLightRenderer models={models} />
            <StageModels envMap={realtimeEnvMap} models={models} plotting={!!plot} rendererFor={pickRenderer} />
            {!recording && <DrawingOverlay />}

            {/* Ground plane - simple dark surface */}
            <mesh userData={{ isStageSurface: true }} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]}>
                <planeGeometry args={[100, 100]} />
                <meshStandardMaterial color="#1a1a1a" roughness={0.8} metalness={0.2} />
            </mesh>

            {/* Post-Processing Effects */}
            {perfectRenderEnabled ? (
                <EffectComposer multisampling={0}>
                    <N8AO
                        aoRadius={2}
                        distanceFalloff={1}
                        intensity={3}
                        color="black"
                        halfRes={mobile}
                        quality="medium"
                    />
                    {/* Tone mapping 必須在 composer 內做:EffectComposer 會接管輸出並忽略
                        gl.toneMapping(材質編譯期 define 的競態正是「載入即開啟完美渲染會卡
                        錯誤光照、重開才正常」的根因)。
                        順序:ACES 在 Bloom「之前」— 與既有調校時的機制一致(舊行為是材質內
                        先映射、Bloom 後處理),bloomIntensity/Threshold 現值直接適用,觀感不變。 */}
                    {toneMappingOn ? <ToneMapping mode={ToneMappingMode.ACES_FILMIC} /> : <></>}
                    <Bloom
                        intensity={bloomIntensity * 1.5}
                        luminanceThreshold={bloomThreshold}
                        luminanceSmoothing={0.9}
                        mipmapBlur={true}
                        resolutionX={1024}
                        resolutionY={1024}
                    />
                    <SMAA />
                    {/* 電影感暗角(僅完美渲染;無噪點,保持清晰) */}
                    <Vignette offset={0.28} darkness={0.55} eskil={false} />
                </EffectComposer>
            ) : bloomIntensity > 0 ? (
                <EffectComposer multisampling={0}>
                    <Bloom
                        intensity={bloomIntensity}
                        luminanceThreshold={bloomThreshold}
                        luminanceSmoothing={0.9}
                        mipmapBlur={true}
                        resolutionX={512}
                        resolutionY={512}
                    />
                    <SMAA />
                </EffectComposer>
            ) : null}
        </>
    );
}
