'use client';

import { isSelfOrDescendant } from '@/lib/rig-utils';
import { getObjectDisplayName } from '@/lib/object-utils';
import { MaterialPanel } from './MaterialPanel';
import { isDeck, canPlace } from '@/lib/stage-kit';
import { CueCheck } from '@/components/plot/Fields';
import { openPlot } from '@/components/plot/session';
import { useStore, StageObject } from '@/store/useStore';

// Type label mapping for display names
const typeLabels: Record<string, string> = {
    'venues': '場館 Venue',
    'stage': '舞台 Stage',
    'static_LED': '靜態LED Static LED',
    'moving_LED': '移動LED Moving LED',
    'moving_prop': '移動道具 Moving Prop',
    'basic_camera': '攝影機 Camera',
    'floor_plan': '平面圖 Floor Plan',
    'prop': '道具 Prop',
    'band': '樂團成員 Band'
};

// Helper to get object display name
function getObjectName(obj: StageObject) {
    // 1. 統一命名工具:obj.name(3D 軟體原始命名/使用者改名)→ mesh 名 → 檔名
    const displayName = getObjectDisplayName(obj);
    if (displayName) return displayName;
    // 2. Fallback: use type-based label
    return typeLabels[obj.type] || obj.type || `Object ${obj.id.slice(0, 6)}`;
}

// Helper component for Link to Parent dropdown
function LinkToParentDropdown({
    selectedObjectId,
    stageObjects,
    currentParentId
}: {
    selectedObjectId: string;
    stageObjects: StageObject[];
    currentParentId?: string;
}) {
    const linkObject = useStore((state) => state.linkObject);
    const pivot = useStore(state => state.nulls.find(n => n.id === currentParentId));

    // Filter out self and already-linked children to prevent circular dependencies
    const availableParents = stageObjects.filter(obj =>
        !isSelfOrDescendant(stageObjects, selectedObjectId, obj.id)
    );

    const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const value = e.target.value;
        linkObject(selectedObjectId, value === '' ? null : value);
    };

    return (
        <div className="space-y-2 pt-2 border-t border-gray-700">
            <label className="text-xs text-gray-400 font-bold">連結到 (Link to Parent)</label>
            <select
                value={currentParentId || ''}
                onChange={handleChange}
                className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-xs text-white focus:border-violet-500 outline-none"
            >
                <option value="">無 (None)</option>
                {pivot && <option value={pivot.id}>{pivot.name} (Null)</option>}
                {availableParents.map(obj => (
                    <option key={obj.id} value={obj.id}>
                        {getObjectName(obj)}
                    </option>
                ))}
            </select>
            {currentParentId && (
                <p className="text-[10px] text-gray-500">
                    此物件將跟隨父物件移動
                </p>
            )}
        </div>
    );
}

export function ObjectInspector({placement=false}:{placement?:boolean}) {
    const objectBounds = useStore((state) => state.objectBounds);
    const liteModeKeepIds = useStore((state) => state.liteModeKeepIds);
    const toggleLiteModeKeep = useStore((state) => state.toggleLiteModeKeep);
    const stageObjects = useStore((state) => state.stageObjects);
    const selectedObjectId = useStore((state) => state.selectedObjectId);
    const setSelectedObject = useStore((state) => state.setSelectedObject);
    const updateObject = useStore((state) => state.updateObject);
    const transformMode = useStore((state) => state.transformMode);
    const setTransformMode = useStore((state) => state.setTransformMode);
    const updateObjectTransform = useStore((state) => state.updateObjectTransform);

    const spill = useStore(s => s.ledSpillIntensity);
    const setSpill = useStore(s => s.setLedSpillIntensity);
    const selectedObject = stageObjects.find(o => o.id === selectedObjectId);

    if (stageObjects.length === 0) {
        return (
            <div className="bg-gray-900 rounded-lg p-4 space-y-3">
                <h3 className="text-sm font-bold text-white">物件屬性 (Object Inspector)</h3>
                <p className="text-xs text-gray-500">尚未載入任何模型</p>
            </div>
        );
    }

    return (
        <div className="bg-gray-900 rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-bold text-white">物件屬性 (Object Inspector)</h3>

            {/* Object List */}
            <div className="space-y-2">
                <label className="text-xs text-gray-400 font-bold">選擇物件 (Select Object)</label>
                <div className="space-y-1 max-h-40 overflow-y-auto">
                    {stageObjects.map((obj) => (
                        <button
                            key={obj.id}
                            onClick={() => setSelectedObject(obj.id)}
                            className={`w-full text-left px-3 py-2 rounded text-xs transition-colors ${selectedObjectId === obj.id
                                ? 'bg-violet-600 text-white'
                                : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                                }`}
                        >
                            <div className="flex items-center justify-between">
                                <span className="font-medium">{getObjectName(obj)}</span>
                                {(obj.type === 'static_LED' || obj.type === 'moving_LED') ? (
                                    <span className="text-[10px] text-yellow-400/60" title="LED 在精簡模式永遠保留">⚡LED</span>
                                ) : (
                                    <span className="flex items-center gap-1">
                                        <span
                                            onClick={(e) => { e.stopPropagation(); updateObject(obj.id, { planarReflector: !obj.planarReflector }); }}
                                            className={`text-[10px] cursor-pointer px-1 rounded ${obj.planarReflector ? 'text-cyan-300 bg-cyan-500/15' : 'text-gray-600 hover:text-gray-400'}`}
                                            title="舞台板反射:此物件的頂面反射 LED,結合物件本身材質(僅完美渲染生效)"
                                        >🪞</span>
                                        <span
                                            onClick={(e) => { e.stopPropagation(); toggleLiteModeKeep(obj.id); }}
                                            className={`text-[10px] cursor-pointer px-1 rounded ${liteModeKeepIds.includes(obj.id) ? 'text-yellow-400 bg-yellow-500/15' : 'text-gray-600 hover:text-gray-400'}`}
                                            title="精簡模式保留此模型(客戶端 ⚡ 開啟時仍渲染)"
                                        >⚡</span>
                                    </span>
                                )}
                                {obj.parentId && (
                                    <span className="text-[10px] opacity-60 flex items-center gap-0.5"><svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" /></svg> 已連結</span>
                                )}
                            </div>
                        </button>
                    ))}
                </div>
            </div>

            {selectedObject && placement && canPlace(selectedObject) && <div className="rounded-lg bg-gray-800 p-3">
                <button onClick={()=>openPlot(selectedObject.id)} className="w-full bg-gray-700 hover:bg-gray-600 text-sm text-white py-2 rounded">
                    在舞台上擺位
                </button>
                <CueCheck object={selectedObject}/>
                <p className="text-xs text-gray-400">取消後固定於目前位置，仍會跟隨連結的台板與機關。</p>
            </div>}
            {selectedObject && selectedObject.model_path !== '__projection_screen__' &&
                !['emissive','emissiveMesh','projectionScreen'].includes(selectedObject.material_id) && ['venues','stage','moving_prop','prop','band'].includes(selectedObject.type) && (
                <div>
                <label className="flex items-center gap-3 min-h-12 px-3 py-2 bg-slate-900 rounded-lg text-sm text-white cursor-pointer">
                    <input type="checkbox" className="size-5 accent-cyan-400"
                        checked={!!selectedObject.receiveLed}
                        onChange={e => updateObject(selectedObject.id, { receiveLed: e.target.checked })} />
                    <span>接收 LED 分區溢光
                        <small className="block text-gray-400">一般與完美渲染皆可用，保留材質和鏡面反射</small>
                    </span>
                </label>
                {selectedObject.receiveLed && (
                    <>
                    <label className="flex items-center gap-2 px-3 pt-2 text-xs text-gray-300">
                        物件受光
                        <input aria-label="物件受光比例" type="range" min={0} max={100} step={1}
                            value={Math.round((selectedObject.ledResponse ?? 1) * 100)}
                            className="min-w-0 flex-1 h-8 accent-cyan-400"
                            onChange={e => updateObject(selectedObject.id, { ledResponse: Number(e.target.value) / 100 })} />
                        <output className="w-9 text-right tabular-nums">{Math.round((selectedObject.ledResponse ?? 1) * 100)}%</output>
                    </label>
                    <label className="flex items-center gap-2 px-3 py-2 text-xs text-gray-300">
                        全場溢光
                        <input type="range" min={0} max={3} step={0.1} value={spill}
                            className="min-w-0 flex-1 h-8 accent-cyan-400"
                            onChange={e => setSpill(Number(e.target.value))} />
                        <output>{spill.toFixed(1)}×</output>
                    </label>
                    </>
                )}
                </div>
            )}
            {/* Selected Object Details */}
            {selectedObject?.planarReflector && (() => {
                const b = objectBounds[selectedObject.id];
                const cfg = selectedObject.reflectorConfig;
                const autoHeight = b?.[isDeck(selectedObject) ? 'max' : 'min'][1];
                const y = cfg?.y ?? autoHeight;
                // 只保留高度;寬深/位置已不需要(反射跟著物件本身的形狀),舊欄位原樣保留以相容舊專案
                const setY = (v: number) => updateObject(selectedObject.id, {
                    reflectorConfig: { ...(cfg ?? { w: 10, d: 10, x: 0, z: 0 }), y: v },
                });
                return (
                    <div className="border-t border-gray-700 pt-3 space-y-2">
                        <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-cyan-300">🪞 舞台板反射</h4>
                            <button
                                onClick={() => { if (autoHeight !== undefined) setY(autoHeight); }}
                                className="text-[10px] px-2 py-0.5 rounded bg-gray-700 hover:bg-gray-600 text-gray-200"
                                title={isDeck(selectedObject) ? '以台板頂面填入' : '以物件包圍盒底面填入'}
                            >自動填入</button>
                        </div>
                        <label className="flex items-center gap-2">
                            <span className="text-[10px] text-gray-400 whitespace-nowrap">反射面高度 Y(公尺)</span>
                            <input
                                type="number"
                                step={0.01}
                                value={y !== undefined ? Number(y.toFixed(3)) : ''}
                                placeholder="自動"
                                onChange={(e) => {
                                    const v = parseFloat(e.target.value);
                                    if (Number.isFinite(v)) setY(v);
                                }}
                                className="w-full bg-gray-900 border border-gray-600 rounded px-1 py-0.5 text-[10px] text-white text-center focus:border-cyan-500 focus:outline-none"
                            />
                        </label>
                        <p className="text-[9px] text-gray-500 leading-relaxed">
                            反射直接做在此物件的材質上:只有高度 = Y 的朝上表面會反射 LED。
                            材質的粗糙度(越粗越糊越淡)、金屬度/顏色、凹凸(拉絲/格紋)都會影響反射;
                            整體強度與模糊在「完美渲染設定 → 鏡面強度/模糊程度」。僅完美渲染生效。
                        </p>
                    </div>
                );
            })()}

            {selectedObject && selectedObject.instances[0] && (
                <>
                    <div className="border-t border-gray-700 pt-3 space-y-3">
                        <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-violet-400">
                                {getObjectName(selectedObject)}
                            </h4>
                        </div>

                        {/* 改名 */}
                        <div className="space-y-1">
                            <label className="text-[10px] text-gray-500">名稱(顯示用,可修改)</label>
                            <input
                                type="text"
                                value={selectedObject.name ?? ''}
                                placeholder={getObjectName(selectedObject)}
                                onChange={(e) => updateObject(selectedObject.id, { name: e.target.value })}
                                className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-xs text-white placeholder-gray-500 focus:border-violet-500 focus:outline-none"
                            />
                        </div>

                        {/* 材質球面板 */}
                        <MaterialPanel object={selectedObject} />

                        {/* Transform Mode Toggle */}
                        <div className="flex gap-1 bg-gray-800 p-1 rounded">
                            <button
                                onClick={() => setTransformMode('translate')}
                                className={`flex-1 px-2 py-1 text-[10px] rounded transition-colors ${transformMode === 'translate'
                                    ? 'bg-violet-600 text-white'
                                    : 'text-gray-400 hover:text-white'
                                    }`}
                            >
                                移動
                            </button>
                            <button
                                onClick={() => setTransformMode('rotate')}
                                className={`flex-1 px-2 py-1 text-[10px] rounded transition-colors ${transformMode === 'rotate'
                                    ? 'bg-violet-600 text-white'
                                    : 'text-gray-400 hover:text-white'
                                    }`}
                            >
                                旋轉
                            </button>
                            <button
                                onClick={() => setTransformMode('scale')}
                                className={`flex-1 px-2 py-1 text-[10px] rounded transition-colors ${transformMode === 'scale'
                                    ? 'bg-violet-600 text-white'
                                    : 'text-gray-400 hover:text-white'
                                    }`}
                            >
                                縮放
                            </button>
                        </div>

                        {/* Position Controls */}
                        <div className="space-y-2">
                            <label className="text-xs text-gray-400 font-bold">位置 (Position)</label>
                            <div className="grid grid-cols-3 gap-2">
                                {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                                    <div key={axis} className="space-y-1">
                                        <label className="text-[10px] text-gray-500">{axis}</label>
                                        <input
                                            type="number"
                                            step="0.1"
                                            value={selectedObject.instances[0].pos[idx].toFixed(2)}
                                            onChange={(e) => {
                                                const newPos = [...selectedObject.instances[0].pos] as [number, number, number];
                                                newPos[idx] = parseFloat(e.target.value) || 0;
                                                updateObjectTransform(
                                                    selectedObject.id,
                                                    newPos,
                                                    selectedObject.instances[0].rot,
                                                    selectedObject.instances[0].scale
                                                );
                                            }}
                                            className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs text-white focus:border-violet-500 outline-none"
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Rotation Controls */}
                        <div className="space-y-2">
                            <label className="text-xs text-gray-400 font-bold">旋轉 (Rotation °)</label>
                            <div className="grid grid-cols-3 gap-2">
                                {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                                    <div key={axis} className="space-y-1">
                                        <label className="text-[10px] text-gray-500">{axis}</label>
                                        <input
                                            type="number"
                                            step="1"
                                            value={((selectedObject.instances[0].rot[idx] * 180) / Math.PI).toFixed(1)}
                                            onChange={(e) => {
                                                const degrees = parseFloat(e.target.value) || 0;
                                                const radians = (degrees * Math.PI) / 180;
                                                const newRot = [...selectedObject.instances[0].rot] as [number, number, number];
                                                newRot[idx] = radians;
                                                updateObjectTransform(
                                                    selectedObject.id,
                                                    selectedObject.instances[0].pos,
                                                    newRot,
                                                    selectedObject.instances[0].scale
                                                );
                                            }}
                                            className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs text-white focus:border-violet-500 outline-none"
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Scale Controls */}
                        <div className="space-y-2">
                            <label className="text-xs text-gray-400 font-bold">{selectedObject.model_path === '__truss__'
                                ? '桁架尺寸 (m)　X 長度 · Y 高 · Z 深' : '縮放 (Scale)'}</label>
                            <div className="grid grid-cols-3 gap-2">
                                {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                                    <div key={axis} className="space-y-1">
                                        <label className="text-[10px] text-gray-500">{axis}</label>
                                        <input
                                            type="number"
                                            step="0.1"
                                            value={selectedObject.instances[0].scale[idx].toFixed(2)}
                                            onChange={(e) => {
                                                const newScale = [...selectedObject.instances[0].scale] as [number, number, number];
                                                newScale[idx] = parseFloat(e.target.value) || 1;
                                                updateObjectTransform(
                                                    selectedObject.id,
                                                    selectedObject.instances[0].pos,
                                                    selectedObject.instances[0].rot,
                                                    newScale
                                                );
                                            }}
                                            className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs text-white focus:border-violet-500 outline-none"
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Mesh Component Names */}
                        {selectedObject.meshNames && selectedObject.meshNames.length > 0 && (
                            <div className="space-y-2 pt-2 border-t border-gray-700">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs text-gray-400 font-bold">模型元件 (Components)</label>
                                    <span className="text-[10px] text-gray-500 bg-gray-800 px-1.5 py-0.5 rounded">{selectedObject.meshNames.length}</span>
                                </div>
                                <div className="space-y-0.5 max-h-32 overflow-y-auto">
                                    {selectedObject.meshNames.map((name, i) => (
                                        <div
                                            key={i}
                                            className="flex items-center gap-1.5 px-2 py-1 bg-gray-800/60 rounded text-[11px] text-gray-300"
                                        >
                                            <svg className="w-3 h-3 text-gray-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25" />
                                            </svg>
                                            <span className="truncate">{name}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Link to Parent */}
                        <LinkToParentDropdown
                            selectedObjectId={selectedObject.id}
                            stageObjects={stageObjects}
                            currentParentId={selectedObject.parentId ?? undefined}
                        />
                    </div>
                </>
            )}

            {!selectedObject && (
                <p className="text-xs text-gray-500 text-center py-4">
                    請從上方列表選擇一個物件
                </p>
            )}
        </div>
    );
}



export default ObjectInspector;
