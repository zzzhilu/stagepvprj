'use client';
import { getObjectDisplayName } from '@/lib/object-utils';
import { adminAuthHeaders } from '@/lib/admin-client';

import { useStore, ModelType } from '@/store/useStore';
import { useState, useRef, useMemo } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { MaterialId } from '@/lib/materials';
import { MaterialSelector } from './MaterialSelector';
import { getDRACOLoader } from '@/lib/draco';
import { collectSceneMeshes, meshMatrixInScene, mirroredInstanceFromMatrix } from '@/lib/node-transform';


// GLB 內的單一 mesh(index = 場景遍歷順序,對應 StageObject.meshIndices)
interface ParsedMesh {
    index: number;
    name: string;
    autoType: ModelType | null; // 依命名規則自動辨識;null = 不符合規則
    matrix: THREE.Matrix4;      // 相對 GLB 場景根節點的世界矩陣
}

interface ParsedModel {
    type: ModelType;
    meshes: ParsedMesh[];
    count: number;
}

// 逐 mesh 拆成獨立物件的類型(其餘類型聚合成單一物件)
const SPLIT_TYPES: ModelType[] = ['moving_LED', 'static_LED', 'moving_prop', 'prop', 'band'];
// 可手動指定的類型(basic_camera 非上傳用)
const ASSIGNABLE_TYPES: ModelType[] = ['venues', 'stage', 'static_LED', 'moving_LED', 'moving_prop', 'prop', 'band', 'floor_plan'];
const DEFAULT_INSTANCE = {
    pos: [0, 0, 0] as [number, number, number],
    rot: [0, 0, 0] as [number, number, number],
    scale: [1, 1, -1] as [number, number, number],
};

interface CompressionStats {
    originalSize: number;
    compressedSize: number;
    ratio: string;
}

export function ModelUploader() {
    const addObject = useStore((state) => state.addObject);
    const removeObject = useStore((state) => state.removeObject);
    const updateObjectMaterial = useStore((state) => state.updateObjectMaterial);
    const stageObjects = useStore((state) => state.stageObjects);
    const setLoading = useStore((state) => state.setLoading);
    const [selectedFile, setSelectedFile] = useState<File | null>(null);

    const [parsedMeshes, setParsedMeshes] = useState<ParsedMesh[]>([]);
    // 不符合命名規則的 mesh 手動指定類型('' = 不匯入)
    const [manualTypes, setManualTypes] = useState<Record<number, ModelType | ''>>({});
    // 保留 GLB 節點的位置/旋轉/縮放(關閉 = 舊行為,全部歸零到世界中心)
    const [preserveTransform, setPreserveTransform] = useState<boolean>(true);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const deleteTimerRef = useRef<NodeJS.Timeout | null>(null);

    // Compression state
    const [enableCompression, setEnableCompression] = useState<boolean>(true);
    const [compressionStats, setCompressionStats] = useState<CompressionStats | null>(null);

    const unclassifiedMeshes = useMemo(() => parsedMeshes.filter(m => !m.autoType), [parsedMeshes]);

    // 依類型分組(自動辨識 + 手動指定)
    const parsedModels: ParsedModel[] = useMemo(() => {
        const groups = new Map<ModelType, ParsedMesh[]>();
        for (const m of parsedMeshes) {
            const type = m.autoType ?? (manualTypes[m.index] || null);
            if (!type) continue;
            if (!groups.has(type)) groups.set(type, []);
            groups.get(type)!.push(m);
        }
        return Array.from(groups, ([type, meshes]) => ({ type, meshes, count: meshes.length }));
    }, [parsedMeshes, manualTypes]);

    const resetParsed = () => {
        setParsedMeshes([]);
        setManualTypes({});
    };

    const handleMaterialChange = (objectId: string, materialId: MaterialId) => {
        updateObjectMaterial(objectId, materialId);
    };

    const getDefaultMaterial = (type: ModelType): MaterialId => {
        switch (type) {
            case 'venues':
                return 'blackPlastic';
            case 'stage':
                return 'polishedAluminum';
            case 'static_LED':
            case 'moving_LED':
            case 'moving_prop':
                return 'emissive';
            case 'floor_plan':
                return 'matteLightGray';
            case 'prop':
                return 'matteMetal';
            case 'band':
                return 'blackPlastic';
            default:
                return 'matteMetal';
        }
    };

    // Map part names to model types
    const getModelType = (name: string): ModelType | null => {
        const lowerName = name.toLowerCase();

        if (lowerName.includes('moving') && lowerName.includes('led')) return 'moving_LED';
        if (lowerName.includes('moving') && lowerName.includes('prop')) return 'moving_prop';
        if (lowerName.includes('static') && lowerName.includes('led')) return 'static_LED';
        // prop_1, prop_2, etc. (but NOT "moving_prop")
        if (/\bprop[_\s]?\d*/i.test(name) && !lowerName.includes('moving')) return 'prop';
        // band_1, band_2, etc.
        if (/\bband[_\s]?\d*/i.test(name)) return 'band';
        if (lowerName.includes('stage')) return 'stage';
        if (lowerName.includes('venue')) return 'venues';
        if (lowerName.includes('plane')) return 'floor_plan';

        return null;
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (!file.name.endsWith('.glb')) {
            alert('只允許上傳 .glb 格式檔案 (Only .glb files allowed)');
            return;
        }

        setSelectedFile(file); // Store file for upload later

        setLoading(true, enableCompression ? '壓縮模型中...' : '解析模型中...');
        resetParsed();
        setCompressionStats(null);

        try {
            // Validate GLB file by checking magic number
            let arrayBuffer = await file.arrayBuffer();
            const dataView = new DataView(arrayBuffer);

            // GLB files start with the magic number 0x46546C67 ("glTF" in ASCII)
            if (dataView.byteLength < 4 || dataView.getUint32(0, true) !== 0x46546C67) {
                alert('無效的 GLB 檔案格式！\n請確保上傳的是正確的 GLB 3D 模型檔案。');
                setLoading(false);
                e.target.value = '';
                return;
            }

            const originalSize = arrayBuffer.byteLength;

            // Compress if enabled
            if (enableCompression) {
                setLoading(true, '使用 Draco 壓縮中...');
                try {
                    const response = await fetch('/api/compress-glb', {
                        method: 'POST',
                        body: arrayBuffer,
                        headers: {
                            'Content-Type': 'application/octet-stream',
                            ...adminAuthHeaders(),
                        },
                    });

                    if (response.ok) {
                        const compressedBuffer = await response.arrayBuffer();
                        const compressedSize = parseInt(response.headers.get('X-Compressed-Size') || '0');
                        const ratio = response.headers.get('X-Compression-Ratio') || '0';

                        setCompressionStats({
                            originalSize,
                            compressedSize,
                            ratio,
                        });

                        arrayBuffer = compressedBuffer;
                        console.log(`Compression: ${originalSize} → ${compressedSize} bytes (${ratio}% reduction)`);
                    } else {
                        console.warn('Compression failed, using original file');
                    }
                } catch (compressionError) {
                    console.warn('Compression error, using original file:', compressionError);
                }
            }

            // Create object URL for the (possibly compressed) file
            const blob = new Blob([arrayBuffer], { type: 'model/gltf-binary' });
            const url = URL.createObjectURL(blob);

            // NB: If we compressed the file, we should update selectedFile to be the compressed one
            // so we upload the smaller version to Cloudinary!
            if (enableCompression && arrayBuffer.byteLength !== originalSize) {
                const compressedFile = new File([blob], file.name, { type: 'model/gltf-binary' });
                setSelectedFile(compressedFile);
            }

            setLoading(true, '載入 3D 模型...');

            // Load and parse the GLB file with DRACOLoader
            const loader = new GLTFLoader();
            loader.setDRACOLoader(getDRACOLoader());

            loader.load(
                url,
                (gltf) => {
                    URL.revokeObjectURL(url);
                    // 偵測所有 mesh(含未命名、同名、不符合命名規則者),順序即 meshIndices
                    const parsed: ParsedMesh[] = collectSceneMeshes(gltf.scene).map((mesh, index) => ({
                        index,
                        name: mesh.name,
                        autoType: getModelType(mesh.name),
                        matrix: meshMatrixInScene(mesh, gltf.scene),
                    }));

                    setParsedMeshes(parsed);
                    setManualTypes({});
                    setLoading(false);
                    if (parsed.length === 0) {
                        alert('此 GLB 檔案中沒有任何網格(mesh)。');
                    }
                },
                undefined,
                (error) => {
                    URL.revokeObjectURL(url);
                    console.error('Error loading GLB:', error);
                    alert('載入 GLB 檔案失敗！');
                    setLoading(false);
                    e.target.value = '';
                }
            );
        } catch (error) {
            console.error('Error uploading model:', error);
            alert('上傳失敗！檔案可能已損壞。');
            setLoading(false);
            e.target.value = '';
        }
    };

    const handleConfirmUpload = async () => {
        if (!selectedFile || parsedModels.length === 0) return;
        const uploadName = selectedFile.name;

        setLoading(true, '上傳模型至雲端 (Firebase)...');

        try {
            // Import Firebase functions dynamically to ensure clean SSR
            const { ref, uploadBytes, getDownloadURL } = await import('firebase/storage');
            const { storage } = await import('@/lib/firebase');

            // Create reference
            const fileName = `models/${Date.now()}_${selectedFile.name}`;
            const storageRef = ref(storage, fileName);

            // Upload directly
            const snapshot = await uploadBytes(storageRef, selectedFile);
            console.log('Uploaded a blob or file!', snapshot);

            // Get URL
            const cloudUrl = await getDownloadURL(snapshot.ref);
            console.log('Model uploaded to:', cloudUrl);

            // Create StageObject for each type using cloud URL
            // 新版上傳帶 meshIndices(依順序取 mesh,支援未命名/同名)與節點 transform;舊物件不受影響
            parsedModels.forEach(parsed => {
                // For moving objects, props, and band members, create individual controllable objects for EACH mesh
                if (SPLIT_TYPES.includes(parsed.type)) {
                    parsed.meshes.forEach(mesh => {
                        const displayName = mesh.name || `未命名_${mesh.index}`;
                        const newObject = {
                            // id 需全域唯一:跨檔案可能有同名 mesh(如多個 GLB 都含 "truss"),
                            // 直接用 mesh.name 當 id 會碰撞 → React key 重複導致渲染錯亂。
                            // 故加唯一後綴;mesh 名稱保留在 name / meshNames 供顯示與機關辨識。
                            id: `${displayName}__${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                            model_path: cloudUrl,
                            material_id: getDefaultMaterial(parsed.type),
                            type: parsed.type,
                            name: displayName, // 保留 3D 軟體中的原始命名作為顯示名稱
                            meshNames: [mesh.name], // Filter to ONLY show this specific mesh
                            meshIndices: [mesh.index],
                            // 單一 mesh:節點 transform 直接寫進 instance(軸心 = mesh 原點,Gizmo 顯示實際數值)
                            instances: [preserveTransform ? mirroredInstanceFromMatrix(mesh.matrix) : { ...DEFAULT_INSTANCE }]
                        };
                        addObject(newObject);
                    });
                } else {
                    // For static objects (venues, stage), keep them aggregated as one object
                    const newObject = {
                        id: `obj_${parsed.type}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        model_path: cloudUrl,
                        material_id: getDefaultMaterial(parsed.type),
                        type: parsed.type,
                        // 聚合物件:單一 mesh 用 mesh 名,多 mesh 用原始上傳檔名(不含時間戳)
                        name: parsed.meshes.length === 1 && parsed.meshes[0].name
                            ? parsed.meshes[0].name
                            : uploadName.replace(/\.glb$/i, ''),
                        meshNames: parsed.meshes.map(m => m.name),
                        meshIndices: parsed.meshes.map(m => m.index),
                        // 聚合物件:各 mesh 保留自己的節點 transform,物件本身維持預設 instance
                        ...(preserveTransform ? { applyNodeTransform: true } : {}),
                        instances: [{ ...DEFAULT_INSTANCE }]
                    };
                    addObject(newObject);
                }
            });

            // Clear the UI
            resetParsed();
            setSelectedFile(null);
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }

        } catch (error) {
            console.error('Firebase upload failed:', error);
            alert(`雲端上傳失敗: ${error instanceof Error ? error.message : '未知錯誤'}`);
        } finally {
            setLoading(false);
        }
    };

    const handleDeleteFile = async (fileUrl: string) => {
        if (!confirm('警告：這將會永久刪除此檔案以及所有相關的模型物件。確定要繼續嗎？')) return;

        setLoading(true, '正在刪除雲端檔案...');

        try {
            // 1. Delete from Firebase Storage
            const { ref, deleteObject } = await import('firebase/storage');
            const { storage } = await import('@/lib/firebase');

            // Extract path from URL roughly, or simply use refFromURL if available (Firebase SDK has ref(storage, url))
            const fileRef = ref(storage, fileUrl);
            await deleteObject(fileRef);

            // 2. Remove all objects using this URL
            const objectsToRemove = stageObjects.filter(obj => obj.model_path === fileUrl);
            objectsToRemove.forEach(obj => removeObject(obj.id));

            alert('檔案已成功刪除');

        } catch (error) {
            console.error('Delete failed:', error);
            alert('刪除失敗，可能是檔案已不存在或權限不足。但會嘗試清理場景中的物件。');
            // Even if cloud delete fails, we might want to clean up local references if desired, 
            // but let's stick to safe behavior: only remove if confirm.
            // For now, if cloud delete fails, we just alert. 
            // EDIT: User might want to force remove objects if file is gone.
            // Let's remove objects anyway if the user confirms "Force Remove" in a real scenario,
            // but here we will just remove them to sync state if it's a "Object not found" error or similar.
            // For simplicity, let's remove local objects even if cloud delete fails (maybe file is already gone).
            const objectsToRemove = stageObjects.filter(obj => obj.model_path === fileUrl);
            objectsToRemove.forEach(obj => removeObject(obj.id));
        } finally {
            setLoading(false);
        }
    };

    const handleLongPressStart = (id: string) => {
        setDeletingId(id);
        deleteTimerRef.current = setTimeout(() => {
            removeObject(id);
            setDeletingId(null);
        }, 800);
    };

    const handleLongPressEnd = () => {
        if (deleteTimerRef.current) {
            clearTimeout(deleteTimerRef.current);
            deleteTimerRef.current = null;
        }
        setDeletingId(null);
    };

    // Group objects by type for display
    const groupedObjects = stageObjects.reduce((acc, obj) => {
        if (!acc[obj.type]) {
            acc[obj.type] = [];
        }
        acc[obj.type].push(obj);
        return acc;
    }, {} as Record<ModelType, typeof stageObjects>);

    // Group objects by Source File URL
    const groupedByFile = stageObjects.reduce((acc, obj) => {
        const url = obj.model_path;
        // A generated model or bundled preset has no file in Firebase Storage.
        if (url.startsWith('__') || url.startsWith('/models/presets/')) return acc;
        if (!acc[url]) {
            acc[url] = [];
        }
        acc[url].push(obj);
        return acc;
    }, {} as Record<string, typeof stageObjects>);

    const typeLabels: Record<ModelType, string> = {
        'venues': '場館 (Venue)',
        'stage': '舞台 (Stage)',
        'static_LED': '靜態LED (Static LED)',
        'moving_LED': '移動LED (Moving LED)',
        'moving_prop': '移動道具 (Moving Prop)',
        'basic_camera': '攝影機 (Camera)',
        'floor_plan': '平面圖 (Floor Plan)',
        'prop': '道具 (Prop)',
        'band': '樂團成員 (Band)'
    };

    const getFileNameFromUrl = (url: string) => {
        try {
            // Firebase URLs encode the path, usually '.../o/models%2F123_name.glb?alt=...'
            // We can decode and extract
            const decoded = decodeURIComponent(url);
            const basename = decoded.split('/').pop()?.split('?')[0] || 'Unknown File';
            // Remove 'models/' prefix if present
            return basename.replace('models/', '');
        } catch {
            return 'Unknown File';
        }
    };

    return (
        <div className="bg-gray-900 text-white rounded-lg overflow-hidden">
            <div className="p-4 bg-gray-800 border-b border-gray-700">
                <h3 className="text-lg font-bold mb-3 flex items-center gap-2"><svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg> 模型上傳</h3>

                <div className="mb-3">
                    <p className="text-xs text-blue-400 mb-2">
                        <svg className="w-3.5 h-3.5 inline-block mr-1 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg> 上傳包含多個命名部件的 GLB 模型
                    </p>
                    <p className="text-xs text-gray-400 mb-3">
                        部件命名規則：moving led / static led / stage / venue / prop_1 / band_1
                    </p>
                </div>

                <input
                    ref={fileInputRef}
                    type="file"
                    accept=".glb"
                    onChange={handleFileUpload}
                    className="block w-full text-sm text-gray-400
                        file:mr-4 file:py-2 file:px-4
                        file:rounded-full file:border-0
                        file:text-sm file:font-semibold
                        file:bg-violet-500 file:text-white
                        hover:file:bg-violet-600
                        file:cursor-pointer
                        disabled:opacity-50 disabled:cursor-not-allowed
                        mb-3
                    "
                />

                {/* Compression Toggle */}
                <label className="flex items-center gap-2 text-sm text-gray-300 mb-3 cursor-pointer">
                    <input
                        type="checkbox"
                        checked={enableCompression}
                        onChange={(e) => setEnableCompression(e.target.checked)}
                        className="w-4 h-4 rounded border-gray-600 bg-gray-700 text-violet-500 focus:ring-violet-500"
                    />
                    <span><svg className="w-3.5 h-3.5 inline-block mr-1 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg> 啟用 Draco 壓縮</span>
                    <span className="text-xs text-yellow-500">(iOS Safari 可能不支援)</span>
                </label>

                {/* Preserve node transform toggle */}
                <label className="flex items-center gap-2 text-sm text-gray-300 mb-3 cursor-pointer">
                    <input
                        type="checkbox"
                        checked={preserveTransform}
                        onChange={(e) => setPreserveTransform(e.target.checked)}
                        className="w-4 h-4 rounded border-gray-600 bg-gray-700 text-violet-500 focus:ring-violet-500"
                    />
                    <span>保留模型原始位置</span>
                    <span className="text-xs text-gray-500">(關閉 = 全部歸零到世界中心)</span>
                </label>

                {/* Compression Stats */}
                {compressionStats && (
                    <div className="bg-green-900/30 border border-green-700 rounded p-2 mb-3">
                        <p className="text-xs text-green-400 font-semibold mb-1"><svg className="w-3.5 h-3.5 inline-block mr-1 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg> 壓縮完成</p>
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-400">原始大小:</span>
                            <span className="text-gray-300">{(compressionStats.originalSize / 1024 / 1024).toFixed(2)} MB</span>
                        </div>
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-400">壓縮後:</span>
                            <span className="text-green-400">{(compressionStats.compressedSize / 1024 / 1024).toFixed(2)} MB</span>
                        </div>
                        <div className="flex justify-between text-xs">
                            <span className="text-gray-400">節省:</span>
                            <span className="text-green-400 font-bold">{compressionStats.ratio}%</span>
                        </div>
                    </div>
                )}

                {/* Parsed Models Preview */}
                {parsedMeshes.length > 0 && (
                    <div className="bg-gray-900 rounded p-3 mb-3">
                        <h4 className="text-sm font-semibold text-green-400 mb-2">
                            <svg className="w-3.5 h-3.5 inline-block mr-1 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg> 解析完成！共 {parsedMeshes.length} 個部件{parsedModels.length > 0 ? `,將匯入 ${parsedModels.length} 種類型:` : ''}
                        </h4>
                        <div className="space-y-1 mb-3">
                            {parsedModels.map((parsed) => (
                                <div key={parsed.type} className="flex items-center justify-between text-xs bg-gray-800 p-2 rounded">
                                    <span className="text-gray-300">{typeLabels[parsed.type]}</span>
                                    <span className="text-blue-400 font-mono">{parsed.count} 個部件</span>
                                </div>
                            ))}
                        </div>

                        {/* 不符合命名規則的部件:手動指定類型 */}
                        {unclassifiedMeshes.length > 0 && (
                            <div className="bg-amber-900/20 border border-amber-700/60 rounded p-2 mb-3">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                    <span className="text-xs font-semibold text-amber-300">
                                        {unclassifiedMeshes.length} 個部件不符合命名規則
                                    </span>
                                    <select
                                        value=""
                                        onChange={(e) => {
                                            const type = e.target.value as ModelType | '';
                                            setManualTypes(Object.fromEntries(unclassifiedMeshes.map(m => [m.index, type])));
                                        }}
                                        className="bg-gray-800 border border-gray-600 rounded px-1 py-0.5 text-[11px] text-gray-200"
                                        title="全部指定為"
                                    >
                                        <option value="" disabled>全部設為…</option>
                                        <option value="">不匯入</option>
                                        {ASSIGNABLE_TYPES.map(t => <option key={t} value={t}>{typeLabels[t]}</option>)}
                                    </select>
                                </div>
                                <p className="text-[10px] text-gray-400 mb-2">請為每個部件指定類型;維持「不匯入」則略過</p>
                                <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                                    {unclassifiedMeshes.map(m => (
                                        <div key={m.index} className="flex items-center justify-between gap-2 text-xs bg-gray-800 px-2 py-1 rounded">
                                            <span className={`truncate ${m.name ? 'text-gray-300' : 'text-gray-500 italic'}`} title={m.name || `未命名 #${m.index}`}>
                                                {m.name || `未命名 #${m.index}`}
                                            </span>
                                            <select
                                                value={manualTypes[m.index] ?? ''}
                                                onChange={(e) => setManualTypes(prev => ({ ...prev, [m.index]: e.target.value as ModelType | '' }))}
                                                className="flex-shrink-0 bg-gray-900 border border-gray-600 rounded px-1 py-0.5 text-[11px] text-gray-200"
                                            >
                                                <option value="">不匯入</option>
                                                {ASSIGNABLE_TYPES.map(t => <option key={t} value={t}>{typeLabels[t]}</option>)}
                                            </select>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <button
                            onClick={handleConfirmUpload}
                            disabled={parsedModels.length === 0}
                            className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-700 disabled:text-gray-400 disabled:cursor-not-allowed text-white py-2 px-4 rounded font-semibold transition-colors"
                        >
                            {parsedModels.length === 0 ? '請先為部件指定類型' : '確認上傳'}
                        </button>
                    </div>
                )}

                <p className="text-xs text-gray-500">
                    <svg className="w-3.5 h-3.5 inline-block mr-1 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg> 所有模型將自動反轉 Z 軸
                </p>
            </div>

            {/* Source Files Management */}
            {Object.keys(groupedByFile).length > 0 && (
                <div className="p-4 bg-gray-800 border-b border-gray-700">
                    <h4 className="text-sm font-semibold text-gray-300 mb-2 flex items-center gap-1.5"><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg> 來源檔案管理 (Source Files)</h4>
                    <div className="space-y-2">
                        {Object.entries(groupedByFile).map(([url, objects]) => (
                            <div key={url} className="flex items-center justify-between bg-gray-900 p-2 rounded text-xs">
                                <div className="flex flex-col overflow-hidden mr-2">
                                    <span className="text-gray-300 truncate font-mono" title={getFileNameFromUrl(url)}>
                                        {getFileNameFromUrl(url)}
                                    </span>
                                    <span className="text-gray-500">
                                        包含 {objects.length} 個物件
                                    </span>
                                </div>
                                <button
                                    onClick={() => handleDeleteFile(url)}
                                    className="bg-red-900/50 hover:bg-red-800 text-red-200 px-2 py-1.5 rounded flex items-center gap-1 flex-shrink-0 transition-colors"
                                    title="刪除檔案及所有相關物件"
                                >
                                    <span><svg className="w-3.5 h-3.5 inline-block mr-1 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg> 刪除</span>
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Uploaded Objects List */}
            <div className="p-4 max-h-80 overflow-y-auto">
                <div className="flex items-center justify-between mb-2">
                    <h4 className="text-sm font-semibold text-gray-300">已載入的模型物件</h4>
                    <span className="text-xs text-gray-500">
                        共 {Object.keys(groupedObjects).length} 種類型
                    </span>
                </div>

                {stageObjects.length === 0 ? (
                    <p className="text-xs text-gray-500 text-center py-4">尚未上傳任何模型</p>
                ) : (
                    <div className="space-y-2">
                        {Object.entries(groupedObjects).map(([type, objects]) => (
                            <div key={type} className="bg-gray-800 rounded p-2">
                                <div className="flex items-center justify-between mb-1">
                                    <span className="text-xs font-medium text-violet-400">
                                        {typeLabels[type as ModelType]}
                                    </span>
                                    <span className="text-xs text-gray-500">
                                        {objects.length} 項
                                    </span>
                                </div>
                                <div className="space-y-2">
                                    {objects.map(obj => {
                                        const isDeleting = deletingId === obj.id;
                                        return (
                                            <div key={obj.id} className="p-2 bg-gray-900/30 rounded hover:bg-gray-900/50 transition-colors group">
                                                <div className="flex items-center justify-between text-xs text-gray-400 mb-1">
                                                    <span className="truncate flex-1" title={obj.id}>{getObjectDisplayName(obj) || getFileNameFromUrl(obj.model_path)} ({obj.meshNames?.length || 0})</span>
                                                    <button
                                                        onMouseDown={() => handleLongPressStart(obj.id)}
                                                        onMouseUp={handleLongPressEnd}
                                                        onMouseLeave={handleLongPressEnd}
                                                        onTouchStart={() => handleLongPressStart(obj.id)}
                                                        onTouchEnd={handleLongPressEnd}
                                                        className={`ml-2 opacity-0 group-hover:opacity-100 transition-all relative ${isDeleting ? 'text-red-500 scale-110' : 'text-red-400 hover:text-red-300'
                                                            }`}
                                                        title="長按 1 秒刪除單個物件"
                                                    >
                                                        {isDeleting && (
                                                            <div className="absolute inset-0 border-2 border-red-500 rounded animate-ping"></div>
                                                        )}
                                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                        </svg>
                                                    </button>
                                                </div>
                                                <MaterialSelector
                                                    currentMaterial={obj.material_id}
                                                    onChange={(materialId) => handleMaterialChange(obj.id, materialId)}
                                                />
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
