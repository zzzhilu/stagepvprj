'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { canPlace } from '@/lib/stage-kit';
import { followsCue } from '@/lib/stage-cue';
import { getObjectDisplayName } from '@/lib/object-utils';
import { useHover } from './pointer';
import { ModelShelf, PlacedList, TargetFields, nudge } from './ModelShelf';
import { CueCheck } from './Fields';
import { PlotFiles } from './PlotFiles';
import { usePlot, setPlot, stage, turn, beginMove, closePlot, edit, recall, storeBlocking, undo } from './session';
import css from './plot.module.css';

function CueShelf() {
    const cues = useStore((s) => s.cues);
    const active = useStore((s) => s.activeCueId);
    const items = useStore((s) => s.stageObjects).filter(canPlace);
    const [name, rename] = useState('');
    const count = items.filter(followsCue).length;
    return (
        <>
            <div className={css.options}>
                <strong>
                    走位 {count} · 固定 {items.length - count}
                </strong>
                {active && (
                    <button className={css.primary} disabled={!count} onClick={() => storeBlocking(active)}>
                        更新站位
                    </button>
                )}
            </div>
            <p className={css.note}>
                勾選要走位的角色與器材。更新站位只寫入這些物件的位置、朝向和大小，燈光與機關值保持不變。
            </p>
            <div className={css.list}>
                {cues.map((c, i) => (
                    <button key={c.id} aria-pressed={active === c.id} onClick={() => recall(c.id)}>
                        <span>
                            <i>{String(i + 1).padStart(2, '0')}</i> {c.name}
                        </span>
                        <small>{active === c.id ? '目前' : '套用'}</small>
                    </button>
                ))}
            </div>
            <form
                className={css.row}
                onSubmit={(e) => {
                    e.preventDefault();
                    const text = name.trim() || 'Cue ' + (cues.length + 1);
                    edit((s) => s.addCue(text), '已新增 ' + text);
                    rename('');
                }}
            >
                <input
                    placeholder={'Cue ' + (cues.length + 1)}
                    value={name}
                    aria-label="新 Cue 名稱"
                    onChange={(e) => rename(e.target.value)}
                />
                <button type="submit">＋ 新增 Cue</button>
            </form>
            <h3>記錄走位</h3>
            <div className={css.checks}>
                {items.map((o) => (
                    <CueCheck key={o.id} object={o}>
                        {getObjectDisplayName(o)}
                    </CueCheck>
                ))}
            </div>
            <p className={css.note}>取消勾選會保留舊走位。固定物件仍跟隨已連結的台板和機關。</p>
        </>
    );
}

function Instructions() {
    const { tool, message } = usePlot();
    const hover = useHover((s) => s.text);
    const label = tool ? getObjectDisplayName(tool.object) : '';
    return (
        <div className={css.hint} data-busy={!!tool}>
            <span role="status">
                {hover || message || (tool ? '點台面放置 ' + label : '點選或拖曳物件 · 拖空白處調整視角')}
            </span>
            {tool && (
                <div>
                    <button onClick={() => turn(-15)}>−15°</button>
                    <button onClick={() => turn(15)}>+15°</button>
                    <button onClick={() => setPlot({ tool: undefined, message: '' })}>取消</button>
                </div>
            )}
        </div>
    );
}
function shortcuts(e: KeyboardEvent) {
    if (e.target instanceof HTMLElement && e.target.closest('input,select,textarea,[contenteditable]')) return;
    const p = usePlot.getState();
    if (!p.active || e.isComposing) return;
    const s = stage(),
        key = e.key.toLowerCase(),
        mod = e.metaKey || e.ctrlKey;
    const obj = s.stageObjects.find((o) => o.id === s.selectedObjectId && canPlace(o));
    const step = (p.grid || 0.01) * (e.shiftKey ? 0.1 : 1);
    if (mod && key === 'z') undo(e.shiftKey);
    else if (mod && key === 'd' && obj) beginMove(obj, true);
    else if (mod || e.altKey) return;
    else if (key === 'escape') setPlot({ tool: undefined, message: '' });
    else if (key === 'r' && (p.tool || obj)) turn(e.shiftKey ? -15 : 15);
    else if (!p.tool && obj && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
        nudge(
            obj,
            key === 'arrowleft' || key === 'arrowright' ? 0 : 2,
            (key === 'arrowleft' || key === 'arrowup' ? -1 : 1) * step
        );
    } else return;
    e.preventDefault();
    e.stopPropagation();
}

export function PlotPanel({
    name,
    demo = false,
    onOrchestra,
    actions,
}: {
    name: string;
    demo?: boolean;
    onOrchestra?: () => void;
    actions?: React.ReactNode;
}) {
    const p = usePlot();
    const contents = useRef<HTMLDivElement>(null);
    // On phones the category tabs stay pinned above the scrolled shelf. A
    // fresh session or category starts at row one, repeated placements don't.
    useLayoutEffect(() => {
        if (p.panel === 'library' && contents.current) contents.current.scrollTop = 0;
    }, [p.panel, p.tab, p.previous]);
    const count = useStore((s) => s.stageObjects.filter(canPlace).length);
    const cue = useStore((s) => s.cues.find((c) => c.id === s.activeCueId)?.name);
    const canFocus = useStore((s) => s.stageObjects.some((o) => o.id === s.selectedObjectId && canPlace(o)));
    useEffect(() => {
        window.addEventListener('keydown', shortcuts, true);
        return () => window.removeEventListener('keydown', shortcuts, true);
    }, []);
    return (
        <section className={css.root} data-plot="" data-collapsed={p.collapsed} aria-label="舞台擺位">
            <header className={css.header}>
                <strong>
                    STAGE<span>PV</span>
                </strong>
                <b>舞台擺位</b>
                <span className={css.title}>{name}</span>
                {demo && <small>試用</small>}
                <div className={css.actions}>
                    <button
                        onClick={() => undo()}
                        disabled={!p.undo.length}
                        aria-label="復原"
                        title="復原 Ctrl / ⌘ Z"
                    >
                        ↶
                    </button>
                    <button
                        onClick={() => undo(true)}
                        disabled={!p.redo.length}
                        aria-label="重做"
                        title="重做 Ctrl / ⌘ Shift Z"
                    >
                        ↷
                    </button>
                    {!demo ? (
                        <button className={css.primary} onClick={closePlot}>
                            完成擺位
                        </button>
                    ) : (
                        actions
                    )}
                </div>
            </header>
            <div className={css.controls}>
                <div className={css.tools}>
                    {(
                        [
                            ['angle', '斜看'],
                            ['top', '俯視'],
                            ['front', '正面'],
                            ['focus', '近看'],
                        ] as const
                    ).map(([key, label]) => (
                        <button
                            key={key}
                            disabled={key === 'focus' && !canFocus}
                            aria-pressed={p.camera === key}
                            onClick={() => setPlot({ camera: key, frame: p.frame + 1 })}
                        >
                            {label}
                        </button>
                    ))}
                    <span />
                    <button
                        aria-pressed={p.names ?? p.camera === 'top'}
                        onClick={() => setPlot({ names: !(p.names ?? p.camera === 'top') })}
                    >
                        名稱
                    </button>
                    <button aria-pressed={p.lines} onClick={() => setPlot({ lines: !p.lines })}>
                        格線
                    </button>
                    <button aria-pressed={p.assist} onClick={() => setPlot({ assist: !p.assist })}>
                        工作燈
                    </button>
                </div>
                <Instructions />
            </div>
            <aside className={css.dock}>
                <div className={css.tabs}>
                    {(
                        [
                            ['library', '模型庫'],
                            ['edit', '已放 ' + count],
                            ['cue', 'Cue'],
                        ] as const
                    ).map(([key, label]) => (
                        <button
                            key={key}
                            aria-pressed={p.panel === key}
                            onClick={() => setPlot({ panel: key, tool: undefined, message: '', collapsed: false })}
                        >
                            {label}
                        </button>
                    ))}
                    <button
                        title={p.collapsed ? '展開面板' : '收起面板'}
                        aria-label={p.collapsed ? '展開面板' : '收起面板'}
                        onClick={() => setPlot({ collapsed: !p.collapsed })}
                    >
                        {p.collapsed ? '＋' : '−'}
                    </button>
                </div>
                <div ref={contents} className={css.inside} key={p.panel}>
                    {p.panel !== 'cue' && <TargetFields />}
                    {p.panel === 'library' ? (
                        <>
                            <ModelShelf onOrchestra={onOrchestra} />
                            <PlotFiles demo={demo} />
                        </>
                    ) : p.panel === 'edit' ? (
                        <PlacedList />
                    ) : (
                        <CueShelf />
                    )}
                </div>
                <footer>
                    <span>{cue ? 'Cue · ' + cue : demo ? '示範舞台' : '場上物件 ' + count}</span>
                    <span>{demo ? '本機練習' : '專案編輯'}</span>
                </footer>
            </aside>
        </section>
    );
}
