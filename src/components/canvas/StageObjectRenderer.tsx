import { useGLTF } from '@react-three/drei';
import { StageObject, useStore, rectToUv } from '@/store/useStore';
import * as THREE from 'three';
import { createMaterial, createPerfectMaterial, MATERIAL_LIBRARY, createMeshLEDAlphaMap, applyMaterialOverrides } from '@/lib/materials';
import { useMemo, useEffect, useRef, forwardRef, useImperativeHandle, useSyncExternalStore } from 'react';
import { useStageImage, followImageFrame } from '@/lib/stage-image';
import { currentVideoTexture, subscribeVideo, VideoTile } from '@/lib/stage-video';
import { attachProbe } from '@/lib/probe-material';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { collectSceneMeshes, meshMatrixInScene } from '@/lib/node-transform';
import { getObjectDisplayName } from '@/lib/object-utils';
import { applyParallaxEnvMap } from '@/lib/parallax-envmap';
import { REFLECT_LAYER } from '@/lib/reflect-layer';
import { useLedReceiver, useLedSource } from './LedFieldProvider';
import { setPlanarReflection } from '@/lib/planar-reflection';

const noVideo = () => null;
const noSubscription = () => () => {};
export const StageObjectRenderer = forwardRef<THREE.Group, {
    object: StageObject;
    onClick?: (e: ThreeEvent<MouseEvent>) => void;
    envMap?: THREE.CubeTexture | THREE.Texture | null;
}>(({ object, onClick, envMap }, forwardedRef) => {
    const renderMode = useStore((state) => state.renderMode);
    const darkStandby = useStore((state) => state.envPreset === 'concert');
    // Only emissive surfaces consume playback. Never decode GIFs or allocate video
    // textures for every truss, instrument and wall when the signal changes.
    const usesSignal = object.material_id === 'emissive' || object.material_id === 'emissiveMesh';
    const invalidate = useThree(s => s.invalidate);
    const activeTexture = useStore(s => usesSignal && s.activeContentId
        ? s.contentTextures.find(t => t.id === s.activeContentId) ?? null : null);
    const floorPlanTextureUrl = useStore((state) => object.type === 'floor_plan' ? state.floorPlanTextureUrl : null);
    const cameraStreamActive = useStore((state) => usesSignal && state.cameraStreamActive);
    const setHoveredObjectName = useStore((state) => state.setHoveredObjectName);
    const cameraStreamMode = useStore((state) => cameraStreamActive ? state.cameraStreamMode : null);
    const screenCropRatio = useStore((state) => cameraStreamMode === 'screen' ? state.screenCropRatio : 1);
    const screenCropOverride = useStore((state) => cameraStreamMode === 'screen' ? state.screenCropOverride : null);
    // 客戶端臨時覆蓋優先,否則用後台預設
    const effectiveCropRatio = screenCropOverride !== null ? screenCropOverride : screenCropRatio;
    const videoTexture = useSyncExternalStore(usesSignal ? subscribeVideo : noSubscription,
        usesSignal ? currentVideoTexture : noVideo, noVideo);

    const groupRef = useRef<THREE.Group>(null);
    useImperativeHandle(forwardedRef, () => groupRef.current as THREE.Group);

    // Use useGLTF hook with Draco decoder path
    const gltfData = useGLTF(object.model_path, 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/');

    // LED 排列:有 active 排列且此物件在排列中,依矩形讀大圖(覆蓋預設 repeat/offset)
    // Subscribe to the effective layout only. A UV edit should not rerender
    // other geometry or cause unrelated floor plans to reattach materials.
    const activeLayout = useStore(s => {
        if (!usesSignal) return null;
        const id = s.clientLayoutOverride !== undefined ? s.clientLayoutOverride : s.activeLedLayoutId;
        return id ? s.ledLayouts.find(l => l.id === id) ?? null : null;
    });
    const layoutRect = activeLayout?.rects.find(r => r.objectId === object.id);
    // 有 active 排列時:此 LED 不在排列中(沒被加進畫布)→ 黑屏;在排列中但 enabled=false 也黑屏(相容舊資料)
    const layoutDisabled = !!activeLayout && (!layoutRect || layoutRect.enabled === false);

    const assigned = !layoutDisabled && (!activeTexture?.targetNodeId || activeTexture.targetNodeId === object.id);
    const staticSource = useStageImage(!cameraStreamActive && assigned &&
        (activeTexture?.type === 'gif' || activeTexture?.type === 'image') ? activeTexture.file_path : null,
        activeTexture?.type === 'gif' ? 'gif' : 'image');
    const rawTextureMap = cameraStreamActive || activeTexture?.type === 'video' || activeTexture?.type === 'r2_video'
        ? videoTexture : staticSource;

    // [效能重構] clone 只在「來源/顯示與否」變化時發生一次,並 dispose 舊 clone。
    // UV 參數(排列/裁切/預設 repeat/offset)改由下方 effect 直接 mutate——
    // repeat/offset 是 uniform,不需要 clone 也不需要 needsUpdate(needsUpdate 會強制整張圖重新上傳 GPU)。
    // 舊寫法把裁切比例/排列放進 clone 依賴,拖一格滑桿 = 每個 LED 重新 clone + GPU 重傳,是效能風暴。
    const textureMap = useMemo(() => {
        if (!rawTextureMap) return null;
        if (layoutDisabled) return null; // 排列中不啟用 → 不貼內容(黑屏)
        // Skip targetNodeId filter when camera is active (camera goes to all LEDs)
        if (!cameraStreamActive && activeTexture?.targetNodeId && activeTexture.targetNodeId !== object.id) {
            return null;
        }
        if (rawTextureMap instanceof THREE.VideoTexture) return new VideoTile(rawTextureMap);
        return new THREE.Texture().copy(rawTextureMap);
    }, [rawTextureMap, cameraStreamActive, activeTexture?.targetNodeId, object.id, layoutDisabled]);

    useEffect(() => {
        const stop = followImageFrame(staticSource, textureMap);
        return () => { stop?.(); textureMap?.dispose(); };
    }, [staticSource, textureMap]);

    // UV 參數套用:直接 mutate repeat/offset(即時生效,零 GPU 重傳)
    useEffect(() => {
        if (!textureMap) return;
        // 螢幕擷取裁切:保留底部 cropRatio(flipY=false → 保留底部 = Y 從 (1-crop) 到 1)
        const cropActive = cameraStreamActive && cameraStreamMode === 'screen' && effectiveCropRatio < 1;
        const cropScale = cropActive ? effectiveCropRatio : 1;
        const cropBase = cropActive ? (1 - effectiveCropRatio) : 0;

        if (activeLayout && layoutRect && layoutRect.enabled !== false) {
            // 排列:依像素矩形換算 UV;Y 再映射進裁切後的有效範圍
            const uv = rectToUv(layoutRect, activeLayout.canvasWidth, activeLayout.canvasHeight);
            textureMap.repeat.set(uv.repeat[0], uv.repeat[1] * cropScale);
            textureMap.offset.set(uv.offset[0], cropBase + uv.offset[1] * cropScale);
        } else {
            const w = activeTexture?.width ?? 1;
            const h = activeTexture?.height ?? 1;
            const x = activeTexture?.x ?? 0;
            const y = activeTexture?.y ?? 0;
            textureMap.repeat.set(w, h * cropScale);
            textureMap.offset.set(x, cropBase + y * cropScale);
        }
        invalidate();
    }, [textureMap, invalidate, activeTexture, cameraStreamActive, cameraStreamMode, effectiveCropRatio, activeLayout, layoutRect]);

    const floorPlanTexture = useStageImage(object.type === 'floor_plan' ? floorPlanTextureUrl : null);

    const perfectRenderEnabled = useStore((state) => state.perfectRenderEnabled);

    // Create material based on render mode
    const material = useMemo(() => {
        switch (renderMode) {
            case 'wireframe':
                return new THREE.MeshBasicMaterial({
                    color: '#00ffff',
                    wireframe: true,
                    side: THREE.DoubleSide,
                });
            case 'clay':
                return new THREE.MeshStandardMaterial({
                    color: '#cccccc',
                    roughness: 0.8,
                    metalness: 0.0,
                    side: THREE.DoubleSide,
                });
            case 'beauty':
            default:
                // Floor plan with uploaded texture
                if (object.type === 'floor_plan') {
                    const MatClass = perfectRenderEnabled ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
                    const matParams: THREE.MeshStandardMaterialParameters = {
                        color: '#111111',
                        roughness: 1.0,
                        metalness: 0.0,
                        side: THREE.DoubleSide,
                        transparent: true,
                        opacity: 0.7,
                    };
                    if (floorPlanTexture) {
                        matParams.map = floorPlanTexture;
                        matParams.color = '#ffffff'; // White so texture renders at full brightness
                    } else {
                        matParams.opacity = 0.5;
                    }
                    if (perfectRenderEnabled) {
                        matParams.envMapIntensity = 0.3;
                    }
                    return new MatClass(matParams);
                }
                // For emissive material with texture
                if (object.material_id === 'emissive') {
                    if (textureMap) {
                        if (perfectRenderEnabled) {
                            // Matte LED masks. Area lights must illuminate the band without
                            // putting sharp white rectangles over dark parts of the movie.
                            return new THREE.MeshPhysicalMaterial({
                                color: new THREE.Color('#000000'),
                                roughness: 0.68,
                                specularIntensity: 0.1,
                                metalness: 0.0,
                                side: THREE.FrontSide,
                                emissive: new THREE.Color('#ffffff'),
                                emissiveMap: textureMap,
                                emissiveIntensity: 1.0,
                                envMapIntensity: 0.05,
                                toneMapped: false,
                            });
                        } else {
                            // Normal mode: color-accurate display (no lighting influence)
                            return new THREE.MeshBasicMaterial({
                                map: textureMap,
                                side: THREE.FrontSide,
                                toneMapped: false,
                            });
                        }
                    } else if (layoutDisabled || darkStandby) {
                        // 排列中未加入此 LED → 真正黑屏(不發光),而非待機亮橘色
                        return new THREE.MeshBasicMaterial({
                            color: new THREE.Color('#000000'),
                            side: THREE.FrontSide,
                            toneMapped: false,
                        });
                    } else {
                        // Fallback: no texture, show solid emissive color
                        return new THREE.MeshBasicMaterial({
                            color: new THREE.Color('#ffaa00'),
                            side: THREE.FrontSide,
                            toneMapped: false,
                        });
                    }
                }
                // For emissiveMesh (transparent grid LED)
                if (object.material_id === 'emissiveMesh') {
                    const alphaMap = createMeshLEDAlphaMap();

                    if (textureMap) {
                        if (perfectRenderEnabled) {
                            return new THREE.MeshPhysicalMaterial({
                                color: new THREE.Color('#000000'),
                                roughness: 0.68,
                                specularIntensity: 0.1,
                                metalness: 0.0,
                                side: THREE.FrontSide,
                                emissive: new THREE.Color('#ffffff'),
                                emissiveMap: textureMap,
                                emissiveIntensity: 1.0,
                                envMapIntensity: 0.05,
                                toneMapped: false,
                                transparent: true,
                                alphaMap: alphaMap,
                            });
                        } else {
                            return new THREE.MeshBasicMaterial({
                                map: textureMap,
                                side: THREE.FrontSide,
                                toneMapped: false,
                                transparent: true,
                                alphaMap: alphaMap,
                            });
                        }
                    } else if (layoutDisabled || darkStandby) {
                        // 排列中未加入 → 黑屏(不發光)
                        return new THREE.MeshBasicMaterial({
                            color: new THREE.Color('#000000'),
                            side: THREE.FrontSide,
                            toneMapped: false,
                            transparent: true,
                            alphaMap: alphaMap,
                        });
                    } else {
                        return new THREE.MeshBasicMaterial({
                            color: new THREE.Color('#ffaa00'),
                            side: THREE.FrontSide,
                            toneMapped: false,
                            transparent: true,
                            alphaMap: alphaMap,
                        });
                    }
                }
                // Use perfect material when perfect render is enabled
                return perfectRenderEnabled
                    ? createPerfectMaterial(object.material_id)
                    : createMaterial(object.material_id);
        }
    }, [renderMode, object.material_id, object.type, textureMap, floorPlanTexture, perfectRenderEnabled, layoutDisabled, darkStandby]);

    useEffect(() => () => material.dispose(), [material]);

    // Apply realtime envMap to non-emissive materials for LED reflection
    useEffect(() => {
        if (!material || !envMap || !perfectRenderEnabled) return;
        // LED / 投影幕等自發光面板不套環境反射(避免鏡面高光疊在畫面上)
        if (
            object.material_id === 'emissive' ||
            object.material_id === 'emissiveMesh' ||
            object.material_id === 'projectionScreen' ||
            object.type === 'static_LED' ||
            object.type === 'moving_LED' ||
            object.type === 'floor_plan'
        ) return;
        if (renderMode !== 'beauty') return;

        applyParallaxEnvMap(material);
        return attachProbe(material, envMap, 1.5);
    }, [material, envMap, perfectRenderEnabled, object.material_id, object.type, renderMode]);

    // 材質參數微調:就地 mutate(不重建材質、不重編譯 shader),滑桿拖動即時反映。
    // 特殊功能材質(LED 螢幕/投影幕/平面圖)維持各自路徑,不套用覆寫。
    const overridesJson = JSON.stringify(object.materialOverrides ?? null);
    useEffect(() => {
        if (!material || Array.isArray(material)) return;
        if (
            object.material_id === 'emissive' ||
            object.material_id === 'emissiveMesh' ||
            object.material_id === 'projectionScreen' ||
            object.type === 'floor_plan'
        ) return;
        const def = MATERIAL_LIBRARY[object.material_id];
        if (!def) return;
        applyMaterialOverrides(material as THREE.MeshStandardMaterial, def, object.materialOverrides);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [material, overridesJson, object.material_id, object.type]);

    // 🪞 平面反射:反射直接做在此物件的材質上(只在完美渲染 + beauty 生效;關閉只改 uniform、不重編譯)
    useEffect(() => {
        if (!material || Array.isArray(material)) return;
        if (
            object.material_id === 'emissive' ||
            object.material_id === 'emissiveMesh' ||
            object.material_id === 'projectionScreen' ||
            object.type === 'static_LED' ||
            object.type === 'moving_LED' ||
            object.type === 'floor_plan'
        ) return;
        setPlanarReflection(material, !!object.planarReflector && perfectRenderEnabled && renderMode === 'beauty');
    }, [material, object.planarReflector, perfectRenderEnabled, renderMode, object.material_id, object.type]);

    // LED 物件加入反射圖層(層 0 保留給主相機,層 REFLECT_LAYER 供反射相機挑選)
    const isLedType = usesSignal || object.type === 'static_LED' || object.type === 'moving_LED';
    useEffect(() => {
        const g = groupRef.current;
        if (!g) return;
        g.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) {
                if (isLedType) o.layers.enable(REFLECT_LAYER);
                else o.layers.disable(REFLECT_LAYER);
            }
        });
    }, [isLedType, gltfData, object.meshIndices, object.meshNames]);

    // Find all meshes in the loaded GLTF(memoize:供 geometry clone 依賴,避免每次 render 重算)
    const meshNodes = useMemo(() => {
        // 新版上傳物件:依場景遍歷順序取 mesh(nodes 以名稱為 key,未命名/同名 mesh 會遺失)
        if (object.meshIndices && gltfData?.scene) {
            const all = collectSceneMeshes(gltfData.scene);
            return object.meshIndices.map(idx => all[idx]).filter((m): m is THREE.Mesh => !!m);
        }
        let list = Object.values(gltfData.nodes).filter((node): node is THREE.Mesh =>
            (node as THREE.Object3D).type === 'Mesh'
        );
        if (object.meshNames && object.meshNames.length > 0) {
            list = list.filter(mesh => object.meshNames!.includes(mesh.name));
        }
        return list;
    }, [gltfData, object.meshNames, object.meshIndices]);

    // 保留 GLB 節點 transform(僅 applyNodeTransform 的物件;舊物件為 null → 行為不變)
    const nodeTransforms = useMemo(() => {
        if (!object.applyNodeTransform || !gltfData?.scene) return null;
        return meshNodes.map(n => {
            const matrix = meshMatrixInScene(n, gltfData.scene);
            const position = new THREE.Vector3();
            const quaternion = new THREE.Quaternion();
            const scale = new THREE.Vector3();
            matrix.decompose(position, quaternion, scale);
            return { matrix, position, quaternion, scale };
        });
    }, [object.applyNodeTransform, gltfData, meshNodes]);

    // ⚠️ 關鍵修復:geometry 只在來源變更時 clone 一次,並在替換/卸載時 dispose。
    // 原本在 render JSX 內 clone 且從不釋放,機關滑桿拖動(每秒數十次 re-render)
    // 會讓 GPU buffer 無限堆積 → VRAM 耗盡 → 模型消失 / WebGL context lost。
    const clonedGeometries = useMemo(
        () => meshNodes.map(n => n.geometry.clone()),
        [meshNodes]
    );
    useEffect(() => {
        const geos = clonedGeometries;
        return () => { geos.forEach(g => g.dispose()); };
    }, [clonedGeometries]);

    useLedSource(isLedType ? textureMap : null, groupRef, clonedGeometries, nodeTransforms);
    useLedReceiver(!!object.receiveLed && !isLedType && renderMode === 'beauty', material, object.ledResponse);

    // Back-face black material for emissive objects (LED screens show black on back)
    const backFaceMaterial = useMemo(() => {
        if (object.material_id !== 'emissive' && object.material_id !== 'emissiveMesh') return null;
        if (renderMode === 'wireframe' || renderMode === 'clay') return null;

        const MatClass = perfectRenderEnabled ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
        const params: THREE.MeshStandardMaterialParameters = {
            color: '#000000',
            roughness: 0.9,
            metalness: 0.1,
            side: THREE.BackSide,
        };

        // For emissiveMesh, apply the same grid alphaMap to the back face
        if (object.material_id === 'emissiveMesh') {
            params.transparent = true;
            params.alphaMap = createMeshLEDAlphaMap();
        }

        return new MatClass(params);
    }, [object.material_id, renderMode, perfectRenderEnabled]);

    useEffect(() => () => backFaceMaterial?.dispose(), [backFaceMaterial]);

    const isEmissiveType = object.material_id === 'emissive' || object.material_id === 'emissiveMesh';

    // 條件回傳一律放在所有 hooks 之後(hooks 順序在每次 render 必須一致)
    if (!gltfData) return null;
    if (object.renderModel?.file === object.model_path && object.renderModel.source !== object.model_path &&
        meshNodes.length !== object.renderModel.meshNames.length) {
        throw new Error('加速模型缺少物件，改用原始模型。');
    }
    if (meshNodes.length === 0) {
        return (
            <mesh position={[0, 0, 0]}>
                <boxGeometry args={[0.5, 0.5, 0.5]} />
                <meshStandardMaterial color="orange" wireframe />
            </mesh>
        );
    }

    return (
        <group
            ref={groupRef}
            onClick={onClick}
            onPointerOver={(e) => { e.stopPropagation(); setHoveredObjectName(getObjectDisplayName(object) || object.id); }}
            onPointerOut={() => setHoveredObjectName(null)}
        >
            {meshNodes.map((node, i) => {
                const geometry = clonedGeometries[i];
                if (!geometry) return null;

                const nodeTf = nodeTransforms?.[i];
                return (
                    <group
                        key={node.uuid}
                        position={nodeTf?.position}
                        quaternion={nodeTf?.quaternion}
                        scale={nodeTf?.scale}
                    >
                        {/* Front face - main material */}
                        <mesh
                            geometry={geometry}
                            material={material}
                            castShadow={perfectRenderEnabled}
                            receiveShadow={perfectRenderEnabled && !isEmissiveType}
                        />
                        {/* Back face - black for emissive objects */}
                        {backFaceMaterial && (
                            <mesh
                                geometry={geometry}
                                material={backFaceMaterial}
                                castShadow={perfectRenderEnabled}
                            />
                        )}
                    </group>
                );
            })}
        </group>
    );
});

StageObjectRenderer.displayName = 'StageObjectRenderer';
