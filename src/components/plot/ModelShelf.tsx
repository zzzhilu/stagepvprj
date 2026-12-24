import { useMemo, useState } from 'react';
import { Ray, Vector3 } from 'three';
import { useStore, type StageObject } from '@/store/useStore';
import { getObjectDisplayName } from '@/lib/object-utils';
import { MODELS, sections, kitId, canPlace, DECK, isDeck, partner } from '@/lib/stage-kit';
import { followsCue } from '@/lib/stage-cue';
import { plotSpace } from '@/lib/plot/space';
import { surfaces, footprint, landing, mainDeck } from '@/lib/plot/surfaces';
import { libraryItem, type Tool } from '@/lib/plot/edit';
import type { Vec3 } from '@/lib/rig-utils';
import {
    edit,
    usePlot,
    setPlot,
    beginItem,
    beginMove,
    select,
    turn,
    stage,
    adjust,
    alignPair,
    toolFor,
    drop,
} from './session';
import { CueCheck, Field } from './Fields';
import { Thumbnail } from './Thumbnail';
import css from './plot.module.css';

const sizes: Vec3[] = [
    [2, 0.3, 1],
    [2.4, 0.4, 1.2],
    [3, 0.5, 2],
    [4, 0.6, 3],
];
export function Dimensions({ size, change }: { size: Vec3; change: (n: Vec3) => void }) {
    return (
        <div className={css.fields}>
            {[0, 2, 1].map((i) => (
                <Field
                    key={i}
                    label={['寬 (m)', '高 (m)', '深 (m)'][i]}
                    value={size[i]}
                    min={0.05}
                    max={100}
                    onChange={(n) => {
                        const next: Vec3 = [...size];
                        next[i] = n;
                        change(next);
                    }}
                />
            ))}
        </div>
    );
}

export function TargetFields() {
    const { tool, surface, grid, mount, cutaway, panel } = usePlot();
    const objects = useStore((s) => s.stageObjects);
    const values = useStore((s) => s.rigValues);
    const selected = useStore((s) => s.selectedObjectId);
    const active = panel === 'edit' ? objects.find((o) => o.id === selected) : undefined;
    const excluded = tool ? (tool.action === 'move' ? tool.object.id : undefined) : active?.id;
    const list = useMemo(() => {
        const s = { ...stage(), stageObjects: objects, rigValues: values };
        return surfaces(s, plotSpace(s), excluded);
    }, [objects, values, excluded]);
    const target = list.some((d) => d.key === surface) ? surface : 'auto';
    const center = list.find((d) => d.key === target) ?? mainDeck(list);
    function centerItem() {
        const current = tool ?? (active && toolFor(active));
        if (!current) return;
        const box = footprint(current.object, current.world, stage().objectBounds);
        const origin = new Vector3(...center.center);
        origin.y += 2;
        const hit = landing(new Ray(origin, new Vector3(0, -1, 0)), list, center.key, 0, box);
        if (hit) drop(current, hit, box.min.y);
    }
    return (
        <div className={css.target}>
            <label>
                放置表面
                <select
                    aria-label="放置表面"
                    value={target}
                    onChange={(e) => setPlot({ surface: e.target.value, message: '' })}
                >
                    <option value="auto">自動找台面</option>
                    {list.map((d) => (
                        <option key={d.key} value={d.key}>
                            {d.name}
                            {!d.mesh ? ' · ' + Number(d.center[1].toFixed(3)) + ' m' : ''}
                        </option>
                    ))}
                </select>
            </label>
            <label>
                移動間距
                <select
                    aria-label="移動間距"
                    value={grid}
                    onChange={(e) => setPlot({ grid: Number(e.target.value) })}
                >
                    {[0, 0.01, 0.05, 0.1, 0.25, 0.5, 1].map((v) => (
                        <option key={v} value={v}>
                            {v === 0 ? '自由' : v < 1 ? v * 100 + ' cm' : '1 m'}
                        </option>
                    ))}
                </select>
            </label>
            <label className={css.check}>
                <input type="checkbox" checked={mount} onChange={(e) => setPlot({ mount: e.target.checked })} />
                放下後跟隨台板
            </label>
            {objects.some((o) => o.type === 'venues') && (
                <label className={css.check}>
                    <input
                        type="checkbox"
                        checked={cutaway}
                        onChange={(e) => setPlot({ cutaway: e.target.checked })}
                    />
                    斜看時避開上方吊架
                </label>
            )}
            {!center.mesh && (tool || (active && target !== 'auto')) && (
                <button className={css.centerButton} onClick={centerItem}>
                    置中放到「{center.name}」
                </button>
            )}
        </div>
    );
}

function PairButton({ tool }: { tool: Tool }) {
    const [selected, choose] = useState('');
    const objects = useStore((s) => s.stageObjects);
    const k = kitId(tool.object.model_path);
    const pair = k && partner[k];
    if (!pair) return null;
    const choices = objects.filter((o) => kitId(o.model_path) === pair);
    const other = choices.find((o) => o.id === selected) ?? choices[0];
    if (!other) return null;
    return (
        <div className={css.row}>
            {choices.length > 1 && (
                <select aria-label="對齊目標" value={other.id} onChange={(e) => choose(e.target.value)}>
                    {choices.map((o) => (
                        <option key={o.id} value={o.id}>
                            {getObjectDisplayName(o)}
                        </option>
                    ))}
                </select>
            )}
            <button onClick={() => alignPair(tool, other.id)}>
                對齊{choices.length === 1 ? getObjectDisplayName(other) : MODELS[pair]}
            </button>
        </div>
    );
}

export function ModelShelf({ onOrchestra }: { onOrchestra?: () => void }) {
    const { tab, tool, repeat, track, size } = usePlot();
    const section = sections[tab];
    const armed = tool?.action === 'add' ? kitId(tool.object.model_path) : undefined;
    return (
        <>
            <div className={css.switches}>
                {sections.map((g, i) => (
                    <button
                        key={g.title}
                        aria-pressed={tab === i}
                        onClick={() => setPlot({ tab: i, tool: undefined, message: '' })}
                    >
                        {g.title}
                    </button>
                ))}
            </div>
            <div className={css.options}>
                <label className={css.check}>
                    <input
                        type="checkbox"
                        checked={track}
                        onChange={(e) => {
                            const follow = e.target.checked;
                            setPlot({
                                track: follow,
                                tool: tool
                                    ? { ...tool, object: { ...tool.object, cueTransform: follow } }
                                    : undefined,
                            });
                        }}
                    />
                    跟隨 Cue 走位
                </label>
                <label className={css.check}>
                    <input
                        type="checkbox"
                        checked={repeat}
                        onChange={(e) => setPlot({ repeat: e.target.checked })}
                    />
                    連續放置
                </label>
            </div>
            {section.id === 'deck' && (
                <>
                    <div className={css.sizes}>
                        {sizes.map(([w, h, d]) => (
                            <button
                                key={w}
                                aria-pressed={w === size[0] && h === size[1] && d === size[2]}
                                onClick={() => {
                                    setPlot({ size: [w, h, d] });
                                    beginItem('deck');
                                }}
                            >
                                <b>
                                    {w} × {d} m
                                </b>
                                高 {h * 100} cm
                            </button>
                        ))}
                    </div>
                    <Dimensions
                        size={size}
                        change={(next) => setPlot({ size: next, tool: libraryItem('deck', next, track) })}
                    />
                </>
            )}
            <div className={css.cards} data-deck={section.id === 'deck'}>
                {section.items.map((id) => (
                    <button
                        key={id}
                        aria-label={MODELS[id]}
                        aria-pressed={id === armed}
                        onClick={() => {
                            if (id === armed) setPlot({ tool: undefined });
                            else beginItem(id);
                        }}
                    >
                        <Thumbnail id={id} />
                        <span>{MODELS[id]}</span>
                    </button>
                ))}
            </div>
            {section.id === 'orchestra' && (
                <>
                    <p className={css.note}>
                        坐姿樂手已含演奏椅。勾選「連續放置」可排出整排弦樂席，譜架在「器材」。
                    </p>
                    {onOrchestra && <button onClick={onOrchestra}>載入管弦排練範例</button>}
                </>
            )}
            {section.id === 'instruments' && tool && <PairButton tool={tool} />}
            {section.id === 'instruments' && (
                <p className={css.note}>
                    先放樂器，再選樂手並按「對齊」，就能獨立安排走位。要一起移動，可選「人物」中的整組模型。
                </p>
            )}
            {section.id === 'deck' && (
                <p className={css.note}>選尺寸，再點舞台放置。台板可層疊，物件會自動對齊台面。</p>
            )}
        </>
    );
}

export function nudge(o: StageObject, index: number, delta: number) {
    adjust(o, (pose) => {
        const pos: Vec3 = [...pose.pos];
        pos[index] = Number((pos[index] + delta).toFixed(5));
        return { ...pose, pos };
    });
}
function changeSize(o: StageObject, size: Vec3) {
    adjust(o, (p) => {
        const pos: Vec3 = [...p.pos];
        if (o.model_path === '__box__') pos[1] += (size[1] - Math.abs(p.scale[1])) * 0.5;
        return { ...p, scale: size, pos };
    });
}
function Details({ o, pose }: { o: StageObject; pose: StageObject['instances'][number] }) {
    const step = usePlot((p) => p.grid) || 0.01;
    const parent = useStore((s) => s.stageObjects.find((it) => it.id === o.parentId));
    const count = useStore((s) => s.stageObjects.filter((it) => it.parentId === o.id).length);
    const current = useStore((s) => s.selectedObjectId);
    const name = getObjectDisplayName(o);
    const deck = isDeck(o);
    return (
        <>
            <div className={css.row}>
                <input
                    className={css.name}
                    key={o.id + '-' + name}
                    aria-label="物件名稱"
                    defaultValue={name}
                    onBlur={(e) => {
                        const value = e.target.value.trim();
                        if (value && value !== name) edit((s) => s.updateObject(o.id, { name: value }));
                        else e.target.value = name;
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') e.currentTarget.value = name;
                        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
                    }}
                />
                <button onClick={() => setPlot((p) => ({ camera: 'focus', frame: p.frame + 1 }))}>近看</button>
            </div>
            <div className={css.row}>
                <button className={css.primary} onClick={() => beginMove(o)}>
                    重新擺放
                </button>
                <button onClick={() => beginMove(o, true)}>複製擺放</button>
            </div>
            <PairButton tool={{ action: 'move', object: o, world: pose }} />
            <div className={css.options}>
                <CueCheck object={o} />
                <label className={css.check}>
                    <input
                        type="checkbox"
                        checked={!!o.receiveLed}
                        onChange={(e) => edit((s) => s.updateObject(o.id, { receiveLed: e.target.checked }))}
                    />
                    LED 受光
                </label>
            </div>
            {parent && o.deckMount ? (
                <div className={css.link}>
                    <span>跟隨 {getObjectDisplayName(parent)}</span>
                    <button onClick={() => edit((s) => s.linkObject(o.id, null), '已解除台板連結')}>解除</button>
                </div>
            ) : o.parentId ? (
                <p className={css.note}>保留原有上層連結與機關。</p>
            ) : null}
            <h3>世界座標 · 公尺</h3>
            <div className={css.fields}>
                {['左右 X', '高度 Y', '前後 Z'].map((label, i) => (
                    <Field
                        key={i}
                        label={label}
                        value={pose.pos[i]}
                        onChange={(v) =>
                            adjust(o, (now) => {
                                const pos: Vec3 = [...now.pos];
                                pos[i] = v;
                                return { ...now, pos };
                            })
                        }
                    />
                ))}
            </div>
            <div className={css.nudge}>
                {(
                    [
                        ['左', 0, -1],
                        ['後', 2, -1],
                        ['前', 2, 1],
                        ['右', 0, 1],
                        ['降低', 1, -1],
                        ['升高', 1, 1],
                    ] as const
                ).map(([title, i, sign]) => (
                    <button
                        key={title}
                        title={title + ' ' + Number((step * 100).toFixed(2)) + ' cm'}
                        onClick={() => nudge(o, i, step * sign)}
                    >
                        {title}
                    </button>
                ))}
            </div>
            <div className={css.row}>
                <Field
                    label="朝向 °"
                    value={(pose.rot[1] * 180) / Math.PI}
                    digits={1}
                    onChange={(v) => adjust(o, (p) => ({ ...p, rot: [p.rot[0], (v * Math.PI) / 180, p.rot[2]] }))}
                />
                <button aria-label="逆轉 15 度" onClick={() => turn(-15)}>
                    −15°
                </button>
                <button aria-label="順轉 15 度" onClick={() => turn(15)}>
                    +15°
                </button>
                <button onClick={() => turn(90)}>+90°</button>
            </div>
            {deck && (
                <>
                    <h3>台板尺寸</h3>
                    <Dimensions size={pose.scale} change={(size) => changeSize(o, size)} />
                </>
            )}
            {kitId(o.model_path) && o.model_path !== DECK && (
                <div className={css.row}>
                    <Field
                        label="等比大小 %"
                        value={pose.scale[1] * 100}
                        min={10}
                        max={500}
                        onChange={(v) => adjust(o, (p) => ({ ...p, scale: [v / 100, v / 100, v / 100] }))}
                    />
                    <button onClick={() => adjust(o, (p) => ({ ...p, scale: [1, 1, 1] }))}>原尺寸</button>
                </div>
            )}
            <button
                className={css.remove}
                onClick={() => {
                    if (
                        current !== o.id ||
                        !window.confirm(
                            '從舞台移除「' + name + '」？' + (count ? '台上的 ' + count + ' 個物件會保留。' : '')
                        )
                    )
                        return;
                    edit((s) => s.removeObject(o.id), '已移除，可復原');
                    setPlot({ tool: undefined, surface: 'auto' });
                }}
            >
                移除此物件
            </button>
        </>
    );
}
export function PlacedList() {
    const list = useStore((s) => s.stageObjects).filter(canPlace);
    const selected = useStore((s) => s.selectedObjectId);
    useStore((s) => s.rigValues);
    const obj = list.find((o) => o.id === selected);
    const pose = obj && plotSpace(stage()).world(obj.id);
    return (
        <>
            {!list.length ? (
                <p className={css.note}>尚未放置物件。從模型庫選一項，再點舞台。</p>
            ) : (
                <select
                    value={obj?.id ?? ''}
                    aria-label="選擇已擺物件"
                    className={css.picker}
                    onChange={(e) => select(e.target.value)}
                >
                    <option value="" disabled>
                        選擇已擺物件
                    </option>
                    {list.map((o) => (
                        <option key={o.id} value={o.id}>
                            {getObjectDisplayName(o)} · {followsCue(o) ? 'Cue' : '固定'}
                        </option>
                    ))}
                </select>
            )}
            {obj && pose ? (
                <Details o={obj} pose={pose} />
            ) : (
                <div className={css.list}>
                    {list.map((o) => (
                        <button key={o.id} onClick={() => select(o.id)}>
                            {getObjectDisplayName(o)}
                            <small>{followsCue(o) ? 'Cue' : '固定'}</small>
                        </button>
                    ))}
                </div>
            )}
        </>
    );
}
