'use client';

import { useStore } from '@/store/useStore';
import { rigValue, validRigTarget, rigSliderStep } from '@/lib/rig-utils';
import { RigValueField } from '@/components/ui/RigValueField';
import { rigColorRgb, type RigControl } from '@/store/useStore';
import { memo, useMemo, useState } from 'react';
import { RigIcon } from '@/components/ui/icons';

/**
 * 機關控制面板(左側,Cues/視角面板上方)。
 * 依後台定義的機關自動生成滑桿,使用者只能在 min/max 範圍內調整。
 * Admin 模式下同樣可見,方便一邊增減機關一邊測試;
 * 並額外顯示排序箭頭,可調整滑桿順序(順序隨專案同步到客戶端)。
 */
export function RigPanel() {
    const mode = useStore((s) => s.mode);
    const rigs = useStore((s) => s.rigs);
    const nulls = useStore((s) => s.nulls);
    const stageObjects = useStore((s) => s.stageObjects);
    const resetRigValues = useStore((s) => s.resetRigValues);
    const views = useStore((s) => s.views);
    const cues = useStore((s) => s.cues);
    const clientEditMode = useStore(s => s.clientEditMode);
    const toolbarExpanded = useStore((s) => s.toolbarExpanded);
    const bottomPanelExpanded = useStore((s) => s.bottomPanelExpanded);

    const [collapsed, setCollapsed] = useState(false);
    const validRigs = useMemo(() => rigs.filter(rig => validRigTarget(rig, nulls, stageObjects)), [rigs, nulls, stageObjects]);

    if (validRigs.length === 0) return null;

    // 依 rigs 陣列順序掃描,組成「顯示區塊」:
    // - 有 group 的機關歸入該群組區塊(區塊位置 = 群組首個成員出現處)
    // - 無 group 的機關為獨立平鋪項
    // 拖拉/箭頭排序改的是 rigs 陣列順序,此處讀順序故自動反映。
    type Block =
        | { kind: 'single'; rig: typeof validRigs[number]; index: number }
        | { kind: 'group'; name: string; items: { rig: typeof validRigs[number]; index: number }[] };
    const blocks: Block[] = [];
    const groupBlockMap = new Map<string, Extract<Block, { kind: 'group' }>>();
    validRigs.forEach((rig, index) => {
        if (rig.group) {
            let blk = groupBlockMap.get(rig.group);
            if (!blk) {
                blk = { kind: 'group', name: rig.group, items: [] };
                groupBlockMap.set(rig.group, blk);
                blocks.push(blk);
            }
            blk.items.push({ rig, index });
        } else {
            blocks.push({ kind: 'single', rig, index });
        }
    });

    const isAdmin = mode === 'admin';
    const renderRig = (rig: RigControl, index: number) =>
        <RigRow key={rig.id} rig={rig} index={index} count={validRigs.length} isAdmin={isAdmin} />;

    const hasBottomPanel = clientEditMode || views.length > 0 || cues.length > 0;
    const abovePanel = !hasBottomPanel ? 'none' : bottomPanelExpanded ? 'open' : 'closed';
    const leftClass = collapsed ? 'left-4' : toolbarExpanded ? 'left-24' : 'left-14';

    return (
        <div
            className={`stage-rigs absolute ${leftClass} z-40 pointer-events-auto transition-all duration-300`}
            data-above={abovePanel} data-admin={isAdmin} data-toolbar={toolbarExpanded} data-collapsed={collapsed}
            data-ui-element
        >
            <div className="flex items-end gap-1.5">
                {/* 主面板 */}
                {!collapsed && (
                    <div className="stage-rig-card bg-black/40 backdrop-blur-md rounded-xl border border-white/10 w-64 animate-fade-in">
                        {/* 標題列 */}
                        <div className="flex items-center justify-between px-3 py-2 border-b border-white/10">
                            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-gray-500 font-medium">
                                <RigIcon className="w-3 h-3" />
                                機關 <span className="text-gray-400 tabular-nums">{validRigs.length}</span>
                            </div>
                            <button
                                onClick={resetRigValues}
                                className="text-[10px] text-gray-400 hover:text-white bg-white/5 hover:bg-white/15 px-2 py-0.5 rounded transition-colors"
                            >
                                全部重置
                            </button>
                        </div>

                        {/* 機關滑桿列表 */}
                        <div className="stage-rig-list p-3 space-y-3 max-h-[45vh] overflow-y-auto">
                            {blocks.map((blk, bi) => {
                              if (blk.kind === 'single') return renderRig(blk.rig, blk.index);
                              const headRgb = rigColorRgb(blk.items[0]?.rig.color);
                              return (
                                <div key={`grp_${blk.name}_${bi}`} className="rounded-lg border border-white/5 bg-white/[0.02] p-2 space-y-2">
                                  <div className="flex items-center gap-1.5">
                                    <span className="w-1.5 h-4 rounded-sm flex-shrink-0" style={{ background: `rgba(${headRgb}, 0.7)` }} />
                                    <span className="text-[11px] font-semibold text-gray-300 tracking-wide truncate">{blk.name}</span>
                                    <span className="text-[9px] text-gray-600">({blk.items.length})</span>
                                  </div>
                                  <div className="pl-2 space-y-3">
                                    {blk.items.map(it => renderRig(it.rig, it.index))}
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                    </div>
                )}

                {/* 開闔按鈕(機關圖標) */}
                <button
                    onClick={() => setCollapsed(!collapsed)}
                    className={`
                        w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0
                        bg-black/40 backdrop-blur-md border border-white/10
                        hover:bg-white/10 transition-all duration-200
                        ${!collapsed ? 'text-white' : 'text-gray-400'}
                    `}
                    aria-expanded={!collapsed}
                    title={collapsed ? '展開機關面板' : '收合機關面板'}
                >
                    <RigIcon className="w-4 h-4" />
                </button>
            </div>
        </div>
    );
}

// Only the changed slider subscribes to its current value. A moving rig no
// longer rebuilds every group, control and input on each animation frame.
const RigRow = memo(function RigRow({ rig, index, count, isAdmin }: {
    rig: RigControl; index: number; count: number; isAdmin: boolean;
}) {
    const value = useStore(s => rigValue(rig, s.rigValues[rig.id]));
    const setRigValue = useStore(s => s.setRigValue);
    const move = (index: number, by: -1 | 1) => {
        const { rigs, nulls, stageObjects, reorderRigs } = useStore.getState();
        const valid = rigs.filter(r => validRigTarget(r, nulls, stageObjects));
        const next = valid[index + by];
        if (next && valid[index] === rig) reorderRigs(rigs.indexOf(rig), rigs.indexOf(next));
    };
    const unit = rig.type === 'rotation' ? '°' : rig.type === 'translation' ? 'm' : '';
    const isDefault = value === rigValue(rig, undefined);
    const rgb = rigColorRgb(rig.color);
    const isVis = rig.type === 'visibility';
    return (
        <div className="stage-rig-row group/rig" data-visible-switch={isVis}>
            <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-1 min-w-0">
                    {/* Admin:排序箭頭 */}
                    {isAdmin && (
                        <div className="flex flex-col -my-1 opacity-30 group-hover/rig:opacity-100 transition-opacity">
                            <button
                                onClick={() => move(index, -1)}
                                disabled={index === 0}
                                className="text-gray-400 hover:text-white disabled:opacity-20 leading-none"
                                title="上移"
                            >
                                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
                                </svg>
                            </button>
                            <button
                                onClick={() => move(index, 1)}
                                disabled={index === count - 1}
                                className="text-gray-400 hover:text-white disabled:opacity-20 leading-none"
                                title="下移"
                            >
                                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>
                        </div>
                    )}
                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: `rgba(${rgb}, 0.7)` }} />
                    <span className="text-xs text-gray-200 truncate">{rig.name}</span>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                    {!isVis && <RigValueField rig={rig} value={value} />}
                    {!isDefault && (
                        <button
                            onClick={() => setRigValue(rig.id, rig.defaultValue)}
                            className="text-[10px] text-gray-500 hover:text-gray-300"
                            title="重置此機關"
                        >
                            ↺
                        </button>
                    )}
                </div>
            </div>
            {isVis ? (
                <button
                    aria-label={rig.name} aria-pressed={value >= 0.5}
                    onClick={() => setRigValue(rig.id, value >= 0.5 ? 0 : 1)}
                    className={`w-full py-1 rounded text-[11px] font-medium transition-colors ${value >= 0.5 ? 'text-white' : 'bg-white/5 text-gray-500'}`}
                    style={value >= 0.5 ? { background: `rgba(${rgb}, 0.6)` } : undefined}
                >
                    {value >= 0.5 ? '顯示中' : '已隱藏'}
                </button>
            ) : (
                <>
                    <input
                        type="range" aria-label={rig.name}
                        min={Math.min(rig.min, rig.max)}
                        max={Math.max(rig.min, rig.max)}
                        step={rigSliderStep(rig)}
                        value={value}
                        onChange={(e) => setRigValue(rig.id, parseFloat(e.target.value))}
                        className="w-full cursor-pointer h-1"
                        style={{ accentColor: `rgba(${rgb}, 0.9)` }}
                    />
                    <div className="stage-rig-limits flex justify-between text-[9px] text-gray-600 font-mono">
                        <span>{Math.min(rig.min, rig.max)}{unit}</span>
                        <span>{Math.max(rig.min, rig.max)}{unit}</span>
                    </div>
                </>
            )}
        </div>
    );
});
