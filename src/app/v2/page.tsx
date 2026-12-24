'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { defaultFinish, finishNames, type Finish } from '@/lib/procedural/finishes';
import { DEFAULT_SPILL } from '@/lib/stage-lighting';
import { ARENA, DOME, concertPlan, concertPlans } from '@/lib/procedural/venues/layouts';
import type { VenueLayout } from '@/lib/procedural/types';
import styles from './stage.module.css';

type Engine = NonNullable<Awaited<ReturnType<typeof import('./engine').start>>>;
const rooms = [
    ['tour-hall', '巡演大型廳'],
    ['tour-club', '小型展演廳'],
    ['tmc', '北流表演廳'],
    [DOME, '臺北大巨蛋'],
    [ARENA, '臺北小巨蛋'],
];
const viewIds = ['front', 'side', 'audience', 'deck', 'rig', 'overview'];
const cameraNames = ['正面', '側看', '台上', '台板', '桁架', '全場'];

function webGLLink() {
    const params = new URLSearchParams(location.search);
    params.set('gpu', 'gl');
    return '?' + params;
}

function saveQuery(room: string, layout: VenueLayout | undefined, view: number) {
    const url = new URL(location.href);
    url.searchParams.set('venue', room);
    if (layout) url.searchParams.set('layout', layout);
    else url.searchParams.delete('layout');
    url.searchParams.set('view', viewIds[view]);
    if (url.href !== location.href) window.history.replaceState(window.history.state, '', url);
}

export default function Preview() {
    const host = useRef<HTMLDivElement>(null);
    const engine = useRef<Engine | null>(null);
    const [backend, setBackend] = useState('');
    const [room, setRoom] = useState(rooms[0][0]);
    const [stats, setStats] = useState<ReturnType<Engine['venue']>>();
    const [layout, setLayout] = useState<VenueLayout>();
    const plans = concertPlans(room);
    const [view, setView] = useState(0);
    const [power, setPower] = useState<number>(DEFAULT_SPILL);
    const [blackout, setBlackout] = useState(false);
    const [receiver, setReceiver] = useState(true);
    const [playing, setPlaying] = useState(true);
    const [name, setName] = useState('');
    const [finish, setFinish] = useState<Finish>('graphite');
    const [work, setWork] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => {
        const ctrl = new AbortController();
        (async () => {
            const { start } = await import('./engine');
            if (ctrl.signal.aborted) return;
            const el = host.current!;
            const query = new URLSearchParams(location.search);
            const force = query.get('gpu') === 'gl';
            const api = await start(el, ctrl.signal, force).catch((err) => {
                if (force || ctrl.signal.aborted) throw err;
                return start(el, ctrl.signal, true);
            });
            if (!api || ctrl.signal.aborted) return;
            engine.current = api;
            const initialRoom = rooms.find(([key]) => key === query.get('venue'))?.[0] ?? rooms[0][0];
            setRoom(initialRoom);
            setFinish(defaultFinish(initialRoom));
            const selected = concertPlan(initialRoom, query.get('layout'))?.id;
            setLayout(selected);
            setStats(api.venue(initialRoom, defaultFinish(initialRoom), false, selected));
            const desired = viewIds.indexOf(query.get('view') ?? '');
            if (desired > 0 && (desired < 5 || selected)) {
                setView(desired);
                api.setView(desired);
            }
            setBackend(api.backend);
        })().catch(() => {
            if (!ctrl.signal.aborted) setError('無法啟動 3D，請開啟瀏覽器硬體加速後重試。');
        });
        return () => {
            ctrl.abort();
            engine.current = null;
        };
    }, []);
    async function load(file?: File) {
        setError('');
        try {
            if (!(await engine.current?.file(file))) return;
            setName(file?.name ?? '');
            setBlackout(false);
            engine.current?.blackout(false);
        } catch {
            setError('無法播放此檔案。已保留原訊號，請改用瀏覽器支援的圖片或影片。');
        }
    }
    return (
        <main className={styles.root}>
            <header>
                <strong>
                    STAGE<span>PV</span>
                </strong>
                <b>2.0</b>
                <small aria-live="polite">{backend || '啟動中'}</small>
                <Link href="/" prefetch={false}>
                    專案管理 ↗
                </Link>
            </header>
            <section className={styles.stage}>
                <div ref={host} className={styles.viewport} />
                <div className={styles.hud}>
                    <h1>{rooms.find((r) => r[0] === room)?.[1]}</h1>
                    {stats && (
                        <p title={concertPlan(room, layout)?.note}>
                            {plans ? '模擬 ' : ''}
                            {stats.seats.toLocaleString('en-US')} 席　/　場館最多 {stats.calls} 批
                        </p>
                    )}
                    {plans && (
                        <div className={styles.layout}>
                            <select
                                aria-label="舞台配置"
                                value={layout}
                                disabled={!backend}
                                onChange={(e) => {
                                    const id = e.target.value as VenueLayout;
                                    setLayout(id);
                                    setStats(engine.current?.venue(room, finish, false, id));
                                    saveQuery(room, id, view);
                                }}
                            >
                                {plans.map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.name}
                                    </option>
                                ))}
                            </select>
                            <Link prefetch={false} href={`/v2/client?venue=${room}&layout=${layout}`}>
                                客戶視角 ↗
                            </Link>
                        </div>
                    )}
                </div>
                <div className={styles.finish}>
                    <button
                        disabled={!backend}
                        aria-pressed={work}
                        onClick={() => {
                            setWork(!work);
                            engine.current?.workLight(!work);
                        }}
                    >
                        工作燈
                    </button>
                    <select
                        aria-label="場館材質"
                        disabled={!backend}
                        value={finish}
                        onChange={(e) => {
                            const next = e.target.value as Finish;
                            setFinish(next);
                            setStats(engine.current?.venue(room, next, true, layout));
                        }}
                    >
                        {Object.entries(finishNames).map(([id, name]) => (
                            <option key={id} value={id}>
                                {name}
                            </option>
                        ))}
                    </select>
                </div>
                {!backend && !error && <div className={styles.center}>正在建立場館…</div>}
                {error && (
                    <div role="alert" className={styles.center}>
                        {error}
                        {backend ? (
                            <button onClick={() => setError('')}>關閉</button>
                        ) : (
                            <a href={webGLLink()}>改用 WebGL 2</a>
                        )}
                    </div>
                )}
                <div className={`${styles.camera} ${plans ? styles.wide : ''}`}>
                    {cameraNames.slice(0, plans ? 6 : 5).map((label, i) => (
                        <button
                            key={label}
                            disabled={!backend}
                            aria-pressed={view === i}
                            onClick={() => {
                                setView(i);
                                engine.current?.setView(i);
                                saveQuery(room, layout, i);
                            }}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </section>
            <fieldset disabled={!backend} className={styles.panel}>
                <label>
                    場館
                    <select
                        aria-label="場館"
                        value={room}
                        onChange={(e) => {
                            setRoom(e.target.value);
                            setFinish(defaultFinish(e.target.value));
                            const next = concertPlan(e.target.value)?.id;
                            const camera = !next && view === 5 ? 0 : view;
                            setView(camera);
                            setLayout(next);
                            setStats(
                                engine.current?.venue(e.target.value, defaultFinish(e.target.value), false, next),
                            );
                            saveQuery(e.target.value, next, camera);
                        }}
                    >
                        {rooms.map(([key, label]) => (
                            <option value={key} key={key}>
                                {label}
                            </option>
                        ))}
                    </select>
                </label>
                <div className={styles.source}>
                    <div>
                        LED 訊號 <small>{name || '內建波形'}</small>
                    </div>
                    <div className={styles.row}>
                        <label className={styles.file}>
                            載入素材
                            <input
                                type="file"
                                accept="image/*,video/*"
                                onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) void load(f);
                                    e.target.value = '';
                                }}
                            />
                        </label>
                        <button
                            onClick={async () => {
                                try {
                                    await engine.current?.play(!playing);
                                    setPlaying(!playing);
                                } catch {
                                    setError('請重新選擇影片。');
                                }
                            }}
                        >
                            {playing ? '暫停' : '播放'}
                        </button>
                        <button
                            aria-pressed={blackout}
                            onClick={() => {
                                setBlackout(!blackout);
                                engine.current?.blackout(!blackout);
                            }}
                        >
                            {blackout ? '開屏' : '熄屏'}
                        </button>
                        {name && <button onClick={() => void load()}>重設</button>}
                    </div>
                </div>
                <label>
                    LED 溢光 <output>{power.toFixed(1)}×</output>
                    <input
                        type="range"
                        min="0"
                        max="3"
                        step=".1"
                        value={power}
                        onChange={(e) => {
                            const v = Number(e.target.value);
                            setPower(v);
                            engine.current?.light(v);
                        }}
                    />
                </label>
                <label className={styles.check}>
                    <input
                        type="checkbox"
                        checked={receiver}
                        onChange={(e) => {
                            setReceiver(e.target.checked);
                            engine.current?.receiver(e.target.checked);
                        }}
                    />
                    道具受光
                </label>
            </fieldset>
            <footer>
                拖曳旋轉 · 雙指或滾輪縮放 <span>本機預覽 · 靜音</span>
            </footer>
        </main>
    );
}
