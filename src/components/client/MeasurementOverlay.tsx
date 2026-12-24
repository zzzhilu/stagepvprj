'use client';

import { useState, useEffect, useCallback, useSyncExternalStore, useRef } from 'react';
import { onStageTap } from '@/lib/stage-surface';
import { useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { useStore } from '@/store/useStore';

/** Extract projectId from URL path (e.g. /share/xxx, /free-test/xxx, /video-progress/xxx) */
function useProjectIdFromUrl(): string {
    if (typeof window === 'undefined') return 'default';
    const parts = window.location.pathname.split('/');
    if (parts[1] === 'simulation') return new URLSearchParams(window.location.search).get('p') || 'simulation';
    // URL pattern: /<route>/<projectId>
    return parts[parts.length - 1] || 'default';
}

// ===== Types =====
interface MeasurementPoint {
    id: string;
    position: [number, number, number];
}

interface MeasurementLine {
    id: string;
    p1: MeasurementPoint;
    p2: MeasurementPoint;
    distance: number; // in meters
}

interface MeasurementData {
    points: MeasurementPoint[];
    lines: MeasurementLine[];
}

const STORAGE_KEY_PREFIX = 'stagepv_measurement_';
const changes = new Set<() => void>();
const snapshots = new Map<string, MeasurementData>();
const empty: MeasurementData = { points: [], lines: [] };
const demo = () => typeof window !== 'undefined' && window.location.pathname === '/v2/client';
const POINT_COLOR = '#00ff66'; // bright green
const LINE_COLOR = '#00ff66'; // bright green
const LABEL_COLOR = '#ff6969';
const POINT_SIZE = 0.08;

// The canvas and panel subscribe to the same immutable snapshot. No polling
// or storage writes on mount. A single unfinished point stays in the scene.
function loadMeasurements(projectId: string): MeasurementData {
    if (demo()) projectId = '/v2/client';
    const snapshot = snapshots.get(projectId);
    if (snapshot) return snapshot;
    if (demo()) return empty;
    let data = empty;
    try {
        const raw = localStorage.getItem(STORAGE_KEY_PREFIX + projectId);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed.lines) && Array.isArray(parsed.points)) data = parsed;
        }
    } catch { /* Storage can be unavailable on a private tab. */ }
    snapshots.set(projectId, data);
    return data;
}

function saveMeasurements(projectId: string, data: MeasurementData) {
    if (demo()) projectId = '/v2/client';
    snapshots.set(projectId, data);
    if (!demo()) {
        try {
            localStorage.setItem(STORAGE_KEY_PREFIX + projectId, JSON.stringify(data));
        } catch { /* The in-memory drawing remains available. */ }
    }
    changes.forEach(notify => notify());
}

function subscribe(notify: () => void) {
    changes.add(notify);
    function sync(e: StorageEvent) {
        if (demo() || !e.key?.startsWith(STORAGE_KEY_PREFIX)) return;
        snapshots.delete(e.key.slice(STORAGE_KEY_PREFIX.length));
        notify();
    }
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('storage', sync); changes.delete(notify); };
}

function useMeasurements(projectId: string) {
    return useSyncExternalStore(subscribe, () => loadMeasurements(projectId), () => empty);
}

// ===== Inline sub-components =====

/** Single measurement point sphere */
function MeasurePoint({ position }: { position: [number, number, number] }) {
    return (
        <mesh position={position}>
            <sphereGeometry args={[POINT_SIZE, 16, 16]} />
            <meshBasicMaterial color={POINT_COLOR} depthTest={false} transparent opacity={0.9} />
        </mesh>
    );
}

/** Line between two points + distance label */
function MeasureLine({
    p1,
    p2,
    distance,
}: {
    p1: [number, number, number];
    p2: [number, number, number];
    distance: number;
}) {
    const positions = new Float32Array([...p1,...p2]);

    // Midpoint for label
    const mid: [number, number, number] = [
        (p1[0] + p2[0]) / 2,
        (p1[1] + p2[1]) / 2,
        (p1[2] + p2[2]) / 2,
    ];

    return (
        <group>
            <lineSegments>
                <bufferGeometry>
                    <bufferAttribute attach="attributes-position" args={[positions, 3]} />
                </bufferGeometry>
                <lineBasicMaterial color={LINE_COLOR} depthTest={false} linewidth={2} />
            </lineSegments>

            {/* Distance label */}
            <Html position={mid} center zIndexRange={[100, 0]} style={{ pointerEvents: 'none' }}>
                <div
                    style={{
                        background: 'rgba(0, 0, 0, 0.75)',
                        color: LABEL_COLOR,
                        padding: '2px 8px',
                        borderRadius: '4px',
                        fontSize: '13px',
                        fontWeight: 700,
                        fontFamily: 'monospace',
                        whiteSpace: 'nowrap',
                        border: '1px solid rgba(255, 0, 0, 0.4)',
                        backdropFilter: 'blur(4px)',
                        userSelect: 'none',
                    }}
                >
                    {distance.toFixed(1)} m
                </div>
            </Html>
        </group>
    );
}

// ===== Main Measurement Scene Component (lives inside Canvas) =====
export function MeasurementScene({ projectId: propProjectId }: { projectId?: string }) {
    const urlProjectId = useProjectIdFromUrl();
    const projectId = propProjectId || urlProjectId;
    return <MeasureLayer projectId={projectId} key={projectId} />;
}

function MeasureLayer({ projectId }: { projectId: string }) {
    const { scene, camera, gl } = useThree();
    const data = useMeasurements(projectId);
    const measureMode = useStore(s => s.measureMode);
    const first = useRef<{ point: MeasurementPoint; snapshot: MeasurementData } | null>(null);
    const [pending, setPending] = useState<typeof first.current>(null);
    useEffect(() => {
        if (!measureMode) return;
        const canvas = gl.domElement;
        const cursor = canvas.style.cursor;
        canvas.style.setProperty('cursor', 'crosshair');
        return () => canvas.style.setProperty('cursor', cursor);
    }, [measureMode, gl]);
    useEffect(() => {
        function place(value: typeof first.current) {
            first.current = value;
            setPending(value);
        }
        const off = useStore.subscribe((s,prev) => {
            if (!s.measureMode && prev.measureMode) place(null);
        });
        const stop = onStageTap(gl.domElement, scene, camera, () => useStore.getState().measureMode, hit => {
            const data = loadMeasurements(projectId);
            const start = first.current?.snapshot === data ? first.current.point : null;
            const point: MeasurementPoint = {
                id: 'mp_' + Date.now() + '_' + Math.random().toString(36).slice(2,6),
                position: hit.toArray(),
            };
            if (!start) return place({ point, snapshot: data });
            const distance = hit.distanceTo(new THREE.Vector3(...start.position));
            if (distance < 1e-5) return;
            const line = { id: 'ml_' + point.id, p1: start, p2: point, distance };
            saveMeasurements(projectId, {
                points: [...data.points, start, point],
                lines: [...data.lines, line],
            });
            place(null);
        });
        return () => { stop(); off(); };
    }, [gl, scene, camera, projectId]);

    if (!measureMode) return null;

    // Render measurement points and lines
    return (
        <group>
            {pending?.snapshot === data && <MeasurePoint position={pending.point.position} />}
            {/* Committed points */}
            {data.points.map((p) => (
                <MeasurePoint key={p.id} position={p.position} />
            ))}

            {/* Committed lines */}
            {data.lines.map((l) => (
                <MeasureLine
                    key={l.id}
                    p1={l.p1.position}
                    p2={l.p2.position}
                    distance={l.distance}
                />
            ))}
        </group>
    );
}

// ===== Sidebar Panel for managing measurements (lives outside Canvas) =====
export function MeasurementPanel({ projectId: propProjectId }: { projectId?: string }) {
    const urlProjectId = useProjectIdFromUrl();
    const projectId = propProjectId || urlProjectId;
    const measureMode = useStore((s) => s.measureMode);
    const setMeasureMode = useStore((s) => s.setMeasureMode);

    const data = useMeasurements(projectId);

    const removeLine = useCallback(
        (lineId: string) => {
            const current = loadMeasurements(projectId || 'default');
            const line = current.lines.find((l) => l.id === lineId);
            if (!line) return;

            // Remove the line
            const newLines = current.lines.filter((l) => l.id !== lineId);

            // Remove orphan points (points not used by any remaining line)
            const usedPointIds = new Set<string>();
            newLines.forEach((l) => {
                usedPointIds.add(l.p1.id);
                usedPointIds.add(l.p2.id);
            });
            const newPoints = current.points.filter((p) => usedPointIds.has(p.id));

            const newData = { points: newPoints, lines: newLines };
            saveMeasurements(projectId || 'default', newData);
        },
        [projectId]
    );

    const clearAll = useCallback(() => {
        const newData: MeasurementData = { points: [], lines: [] };
        saveMeasurements(projectId || 'default', newData);
    }, [projectId]);

    if (!measureMode) return null;

    return (
        <div
            data-ui-element
            className="stage-measurements fixed left-[72px] top-1/2 -translate-y-1/2 z-[70] flex flex-col items-stretch bg-gray-900/90 backdrop-blur-xl rounded-2xl px-3 py-3 border border-emerald-400/30 shadow-2xl"
        >
            {/* Header */}
            <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-emerald-400 text-xs font-bold tracking-wider uppercase">
                    📏 測量工具
                </span>
                <button
                    onClick={() => setMeasureMode(false)}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-white/50 hover:bg-white/10 hover:text-white transition-all"
                    title="關閉測量模式"
                >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                </button>
            </div>

            {/* Instruction */}
            <div className="stage-measure-help text-white/65 text-[10px] px-1 mb-2 leading-relaxed">
                點擊模型表面放置測量點
                <br />
                兩個點自動連線並顯示距離
            </div>

            {/* Measurement list */}
            <div className="flex-1 overflow-y-auto space-y-1.5 px-0.5" style={{ maxHeight: '40vh' }}>
                {data.lines.length === 0 ? (
                    <div className="text-white/55 text-xs text-center py-4">
                        尚無測量紀錄
                    </div>
                ) : (
                    data.lines.map((line, i) => (
                        <div
                            key={line.id}
                            className="flex items-center justify-between bg-white/5 rounded-lg px-2.5 py-1.5 group hover:bg-white/10 transition-colors"
                        >
                            <div className="flex items-center gap-2">
                                <span className="text-emerald-400/60 text-[10px] font-mono">
                                    #{i + 1}
                                </span>
                                <span
                                    className="text-sm font-bold font-mono"
                                    style={{ color: LABEL_COLOR }}
                                >
                                    {line.distance.toFixed(1)} m
                                </span>
                            </div>
                            <button
                                onClick={() => removeLine(line.id)}
                                className="w-5 h-5 rounded flex items-center justify-center text-white/30 hover:text-red-400 hover:bg-red-500/10 transition-all opacity-70 group-hover:opacity-100 focus:opacity-100"
                                title="刪除此測量"
                            >
                                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>
                    ))
                )}
            </div>

            {/* Clear all */}
            {data.lines.length > 0 && (
                <>
                    <div className="h-px bg-white/10 my-2" />
                    <button
                        onClick={clearAll}
                        className="w-full py-1.5 rounded-lg text-xs text-red-400/80 hover:bg-red-500/10 hover:text-red-400 transition-all flex items-center justify-center gap-1.5"
                    >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                        清除全部測量
                    </button>
                </>
            )}
        </div>
    );
}
