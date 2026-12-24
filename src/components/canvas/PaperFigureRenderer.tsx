'use client';

import { useRef, useState, useMemo, useCallback, useEffect } from 'react';
import { onStageTap } from '@/lib/stage-surface';
import { useStore, PaperFigure } from '@/store/useStore';
import { Billboard, Html } from '@react-three/drei';
import { ThreeEvent, useThree } from '@react-three/fiber';
import * as THREE from 'three';

// ─── Human silhouette shape ───────────────────────────────────
function createHumanShape(): THREE.Shape {
    const s = new THREE.Shape();

    // Path flows: right neck → head (square) → left neck → body → close

    // --- Start at right neck ---
    s.moveTo(0.07, 1.47);

    // --- Head (simple square) ---
    s.lineTo(0.15, 1.47);   // head bottom-right
    s.lineTo(0.15, 1.77);   // head top-right
    s.lineTo(-0.15, 1.77);  // head top-left
    s.lineTo(-0.15, 1.47);  // head bottom-left

    // --- Left neck ---
    s.lineTo(-0.07, 1.47);

    // --- Left shoulder ---
    s.lineTo(-0.24, 1.38);

    // --- Left arm ---
    s.lineTo(-0.30, 1.30);
    s.lineTo(-0.32, 0.95);
    s.lineTo(-0.30, 0.72);
    s.lineTo(-0.28, 0.68);
    s.lineTo(-0.22, 0.72);
    s.lineTo(-0.20, 0.95);
    s.lineTo(-0.20, 1.28);

    // --- Left torso & hip ---
    s.lineTo(-0.18, 0.82);
    s.lineTo(-0.20, 0.72);

    // --- Left leg ---
    s.lineTo(-0.22, 0.10);
    s.lineTo(-0.23, 0.02);
    s.lineTo(-0.24, 0.0);
    s.lineTo(-0.06, 0.0);
    s.lineTo(-0.06, 0.02);
    s.lineTo(-0.08, 0.65);

    // --- Crotch ---
    s.lineTo(-0.02, 0.62);
    s.lineTo(0.02, 0.62);
    s.lineTo(0.08, 0.65);

    // --- Right leg ---
    s.lineTo(0.06, 0.02);
    s.lineTo(0.06, 0.0);
    s.lineTo(0.24, 0.0);
    s.lineTo(0.23, 0.02);
    s.lineTo(0.22, 0.10);
    s.lineTo(0.20, 0.72);

    // --- Right torso & hip ---
    s.lineTo(0.18, 0.82);
    s.lineTo(0.20, 1.28);
    s.lineTo(0.20, 0.95);
    s.lineTo(0.22, 0.72);
    s.lineTo(0.28, 0.68);
    s.lineTo(0.30, 0.72);
    s.lineTo(0.32, 0.95);
    s.lineTo(0.30, 1.30);

    // --- Right shoulder ---
    s.lineTo(0.24, 1.38);

    // --- Close back to start (right neck) ---
    s.lineTo(0.07, 1.47);

    return s;
}

// Cache geometry
const humanShape = createHumanShape();
const humanGeometry = new THREE.ShapeGeometry(humanShape);
// shape 腳底約在 y=0.07;往下平移 0.07 使腳底落在本地 y=0(真正貼地)。
// 之前誤加 +0.07 反而讓腳底浮到 ~0.14,故改為負向修正。
humanGeometry.translate(0, -0.07, 0);

// ─── Single Figure ────────────────────────────────────────────
function PaperFigureMesh({
    figure,
    isPlacementMode,
}: {
    figure: PaperFigure;
    isPlacementMode: boolean;
}) {
    const removePaperFigure = useStore(s => s.removePaperFigure);
    const updatePaperFigurePosition = useStore(s => s.updatePaperFigurePosition);
    const [hovered, setHovered] = useState(false);
    const [showMenu, setShowMenu] = useState(false);
    const groupRef = useRef<THREE.Group>(null);
    const drag = useRef<{ id: number; floor: THREE.Plane; offset: THREE.Vector3; moved: boolean } | null>(null);
    const [point] = useState(() => new THREE.Vector3());
    const invalidate = useThree(s => s.invalidate);
    const canvas = useThree(s => s.gl.domElement);

    const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
        if (!isPlacementMode || !e.isPrimary || e.button !== 0) return;
        e.stopPropagation();
        // Use the surface under the figure's feet, not the global ground.
        const floor = new THREE.Plane(new THREE.Vector3(0,1,0), -figure.position[1]);
        if (!e.ray.intersectPlane(floor, point)) return;
        drag.current = { id: e.pointerId, floor, offset: new THREE.Vector3(...figure.position).sub(point), moved: false };
        (e.target as HTMLElement)?.setPointerCapture?.(e.pointerId);
    };

    const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
        const pointer = drag.current;
        if (!pointer || pointer.id !== e.pointerId || !isPlacementMode || !groupRef.current) return;
        e.stopPropagation();
        if (!e.ray.intersectPlane(pointer.floor, point)) return;
        point.add(pointer.offset);
        if (groupRef.current.position.distanceToSquared(point) < 1e-8) return;
        groupRef.current.position.copy(point);
        pointer.moved = true;
        invalidate();
    };

    const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
        const pointer = drag.current;
        if (!pointer || pointer.id !== e.pointerId) return;
        drag.current = null;
        e.stopPropagation();
        if (groupRef.current && pointer.moved) {
            // Persist a single edit, not one localStorage write per move.
            updatePaperFigurePosition(figure.id, groupRef.current.position.toArray());
        }
    };

    useEffect(() => {
        if (!isPlacementMode) return;
        const group = groupRef.current;
        const cancel = () => {
            if (drag.current) group?.position.fromArray(figure.position);
            drag.current = null;
            invalidate();
        };
        canvas.addEventListener('pointercancel', cancel);
        return () => {
            canvas.removeEventListener('pointercancel', cancel);
            cancel();
            document.body.style.cursor = '';
        };
    }, [canvas, isPlacementMode, figure.position, invalidate]);

    const handleClick = useCallback((e: ThreeEvent<MouseEvent>) => {
        if (!isPlacementMode) return;
        e.stopPropagation();
        setShowMenu(prev => !prev);
    }, [isPlacementMode]);

    const material = useMemo(() => new THREE.MeshStandardMaterial({
        color: figure.color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
        roughness: 0.8,
        metalness: 0.0,
    }), [figure.color]);

    return (
        <group
            ref={groupRef}
            position={figure.position}
            userData={{ isPaperFigure: true }}
        >
            <Billboard follow lockX={false} lockY={false} lockZ={false}>
                <group scale={[figure.scale, figure.scale, figure.scale]}>
                    {/* Human silhouette */}
                    <mesh
                        geometry={humanGeometry}
                        material={material}
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        onClick={handleClick}
                        onPointerOver={() => {
                            if (isPlacementMode) {
                                setHovered(true);
                                document.body.style.cursor = 'grab';
                            }
                        }}
                        onPointerOut={() => {
                            setHovered(false);
                            document.body.style.cursor = '';
                        }}
                    />

                    {/* Outline when hovered */}
                    {hovered && (
                        <mesh geometry={humanGeometry}>
                            <meshBasicMaterial
                                color="#ffffff"
                                side={THREE.DoubleSide}
                                transparent
                                opacity={0.3}
                                depthTest={false}
                            />
                        </mesh>
                    )}
                </group>

                {/* Shadow circle at feet */}
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
                    <circleGeometry args={[0.3 * figure.scale, 16]} />
                    <meshBasicMaterial color="#000000" transparent opacity={0.25} />
                </mesh>
            </Billboard>

            {/* Delete menu */}
            {showMenu && isPlacementMode && (
                <Html center position={[0, (1.8 * figure.scale) + 0.3, 0]} style={{ pointerEvents: 'auto' }}>
                    <div
                        className="bg-gray-900/95 backdrop-blur-md rounded-lg border border-white/20 p-2 flex gap-2 shadow-2xl"
                        style={{ whiteSpace: 'nowrap' }}
                    >
                        <button
                            onClick={() => {
                                removePaperFigure(figure.id);
                                setShowMenu(false);
                            }}
                            className="px-3 py-1.5 bg-red-500/80 hover:bg-red-500 text-white text-xs rounded-md transition-colors flex items-center gap-1"
                        >
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                            刪除
                        </button>
                        <button
                            onClick={() => setShowMenu(false)}
                            className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-white text-xs rounded-md transition-colors"
                        >
                            取消
                        </button>
                    </div>
                </Html>
            )}
        </group>
    );
}

const FIGURE_COLORS = ['#ff6b6b', '#4ecdc4', '#ffe66d', '#a29bfe', '#fd79a8', '#00cec9'];

// ─── Main Renderer ────────────────────────────────────────────
export function PaperFigureRenderer() {
    const paperFigures = useStore(s => s.paperFigures);
    const paperFigureMode = useStore(s => s.paperFigureMode);
    const addPaperFigure = useStore(s => s.addPaperFigure);
    const { scene, gl, camera } = useThree();

    useEffect(() => {
        return onStageTap(gl.domElement, scene, camera, () => useStore.getState().paperFigureMode, point => {
            const colorIdx = Math.floor(Math.random() * FIGURE_COLORS.length);
            addPaperFigure({
                id: 'fig_' + Date.now() + '_' + Math.random().toString(36).slice(2,6),
                position: point.toArray(), scale: .888, color: FIGURE_COLORS[colorIdx],
            });
        }, true);
    }, [addPaperFigure, scene, gl, camera]);

    return (
        <group userData={{ isPaperFigure: true }}>
            {/* Render all figures */}
            {paperFigures.map(figure => (
                <PaperFigureMesh
                    key={figure.id}
                    figure={figure}
                    isPlacementMode={paperFigureMode}
                />
            ))}
        </group>
    );
}

