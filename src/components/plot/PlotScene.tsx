'use client';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { OrbitControls } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import type { OrbitControls as Orbit } from 'three-stdlib';
import * as T from 'three';
import { useStore } from '@/store/useStore';
import { plotSpace } from '@/lib/plot/space';
import { footprint, mainDeck, surfaces } from '@/lib/plot/surfaces';
import { stage, usePlot } from './session';
import { bindPlotPointer } from './pointer';
import { PlotTags } from './PlotTags';

// A temporary section of the venue above the working height. Keep actual
// parts and project settings intact. The regular camera sees the full rig.
function installSection(gl: T.WebGLRenderer, h: number, invalidate: () => void) {
    const previous = gl.clippingPlanes;
    const section = new T.Plane(new T.Vector3(0, -1, 0), h);
    gl.clippingPlanes = [...previous, section];
    invalidate();
    return () => {
        gl.clippingPlanes = previous;
        invalidate();
    };
}

function Guides() {
    const gl = useThree((s) => s.gl);
    const invalidate = useThree((s) => s.invalidate);
    const cut = usePlot((p) => p.cutaway && p.camera === 'angle');
    const id = useStore((s) => s.selectedObjectId);
    const objects = useStore((s) => s.stageObjects);
    const values = useStore((s) => s.rigValues);
    const bounds = useStore((s) => s.objectBounds);
    const lines = usePlot((p) => p.lines);
    const target = usePlot((p) => p.surface);
    const { plane, outline, sectionHeight } = useMemo(() => {
        const s = { ...stage(), stageObjects: objects, rigValues: values, objectBounds: bounds };
        const space = plotSpace(s),
            list = surfaces(s, space);
        const main = mainDeck(list);
        const plane = list.find((d) => d.key === target) ?? main;
        const room = objects.find((o) => o.type === 'venues');
        const sectionHeight = room
            ? Math.max(
                  main.center[1] + (room.model_path === '__proc__:tour-club' ? 3.8 : 6),
                  (id ? (bounds[id]?.max[1] ?? 0) : 0) + 0.1
              )
            : null;
        const o = objects.find((o) => o.id === id),
            pose = id && space.world(id);
        let outline;
        if (o && pose && space.visible(o.id)) {
            const box = footprint(o, pose, bounds);
            const size = box.getSize(new T.Vector3());
            const center = box.getCenter(new T.Vector3()).add(new T.Vector3(...pose.pos));
            const y = pose.pos[1] + box.min.y + 0.018;
            const rot = pose.rot[1];
            outline = {
                cx: center.x,
                cz: center.z,
                y,
                rot,
                width: Math.max(0.52, size.x + 0.1),
                depth: Math.max(0.48, size.z + 0.1),
            };
        }
        return { plane, outline, sectionHeight };
    }, [id, objects, values, bounds, target]);
    useLayoutEffect(() => {
        if (cut && sectionHeight !== null) return installSection(gl, sectionHeight, invalidate);
    }, [gl, cut, sectionHeight, invalidate]);
    const { width, depth } = plane;
    const grid = useMemo(() => {
        const w = Number.isFinite(width) ? Math.min(width, 80) : 24;
        const d = Number.isFinite(depth) ? Math.min(depth, 80) : 16;
        const vertices: number[] = [];
        for (let x = -Math.floor(w / 2); x <= w / 2; x++) vertices.push(x, 0.009, -d / 2, x, 0.009, d / 2);
        for (let z = -Math.floor(d / 2); z <= d / 2; z++) vertices.push(-w / 2, 0.009, z, w / 2, 0.009, z);
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
        return g;
    }, [width, depth]);
    useEffect(() => () => grid.dispose(), [grid]);
    return (
        <>
            {lines && (
                <lineSegments matrixAutoUpdate={false} matrix={plane.frame} geometry={grid}>
                    <lineBasicMaterial color={0x9caebe} transparent opacity={0.22} depthWrite={false} />
                </lineSegments>
            )}
            {outline && (
                <group position={[outline.cx, outline.y, outline.cz]}>
                    <mesh
                        renderOrder={21}
                        rotation={[-Math.PI / 2, 0, 0]}
                        scale={[outline.width, outline.depth, 1]}
                    >
                        <ringGeometry args={[0.617, 0.649, 56]} />
                        <meshBasicMaterial
                            color={0xbdff69}
                            depthWrite={false}
                            depthTest={false}
                            transparent
                            opacity={0.85}
                            toneMapped={false}
                        />
                    </mesh>
                    <group rotation={[0, outline.rot, 0]}>
                        <mesh position={[0, 0, 0.35]} rotation={[Math.PI / 2, 0, 0]} renderOrder={22}>
                            <coneGeometry args={[0.082, 0.216, 4]} />
                            <meshBasicMaterial
                                color={0xc6ff61}
                                transparent
                                depthTest={false}
                                depthWrite={false}
                                toneMapped={false}
                            />
                        </mesh>
                    </group>
                </group>
            )}
        </>
    );
}

const mousePan = { LEFT: T.MOUSE.PAN, MIDDLE: T.MOUSE.DOLLY, RIGHT: T.MOUSE.PAN };
const mouseOrbit = { LEFT: T.MOUSE.ROTATE, MIDDLE: T.MOUSE.DOLLY, RIGHT: T.MOUSE.PAN };
const touchPan = { ONE: T.TOUCH.PAN, TWO: T.TOUCH.DOLLY_PAN };
const touchOrbit = { ONE: T.TOUCH.ROTATE, TWO: T.TOUCH.DOLLY_PAN };

export function PlotScene() {
    const view = usePlot((p) => p.camera);
    const frame = usePlot((p) => p.frame);
    const assist = usePlot((p) => p.assist);
    const { gl, scene, get, set, invalidate } = useThree();
    const { width, height } = useThree((s) => s.size);
    const top = view === 'top';
    const ghost = useRef<T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>>(null);
    const orbit = useRef<Orbit>(null);
    const cam = useMemo(
        () =>
            top
                ? new T.OrthographicCamera(-10, 10, 10, -10, 0.05, 100)
                : new T.PerspectiveCamera(38, 1, 0.05, 300),
        [top]
    );
    useLayoutEffect(() => {
        const old = get().camera;
        set({ camera: cam });
        return () => set({ camera: old });
    }, [cam, get, set]);
    useLayoutEffect(() => {
        const controls = orbit.current;
        if (!controls || width <= 0 || height <= 0) return;
        const cam = controls.object as T.PerspectiveCamera | T.OrthographicCamera;
        const s = stage(),
            space = plotSpace(s);
        const list = surfaces(s, space);
        const primary = mainDeck(list);
        const chosen = usePlot.getState().surface;
        const d = list.find((v) => v.key === chosen) ?? primary;
        const o = s.stageObjects.find((o) => o.id === s.selectedObjectId);
        const focus = view === 'focus' && o && space.world(o.id);
        const aim = new T.Vector3(...d.center);
        let w = Math.min(36, d.width),
            depth = Math.min(24, d.depth);
        if (!Number.isFinite(d.width)) {
            w = 14;
            depth = 9;
        }
        if (focus && o) {
            const b = footprint(o, focus, s.objectBounds);
            const size = b.getSize(new T.Vector3());
            w = Math.max(3.2, size.x * 1.6, size.y * 1.9);
            depth = Math.max(3, size.z * 1.6);
            aim.fromArray(focus.pos).add(b.getCenter(new T.Vector3()));
        }
        const aspect = width / height;
        const top = cam instanceof T.OrthographicCamera;
        controls.target.copy(aim);
        cam.zoom = 1;
        if (top) {
            const h = Math.max(depth * 1.12, (w * 1.12) / aspect, 4);
            cam.left = (-h * aspect) / 2;
            cam.right = (h * aspect) / 2;
            cam.top = h / 2;
            cam.bottom = -h / 2;
            cam.up.set(0, 0, -1);
            // The camera itself is below the mother grid, even in a small hall.
            cam.position.copy(aim).add(new T.Vector3(0, 6.5, 0));
        } else {
            cam.aspect = aspect;
            const front = view === 'front';
            if (!focus) controls.target.y += front ? 1.05 : 0.55;
            const pitch = front ? 0.125 : focus ? 0.215 : 0.553;
            const dist =
                Math.max((w * 1.09 + 0.6) / aspect, front ? 4 : depth * Math.sin(pitch) + 2.15) /
                    (2 * Math.tan(T.MathUtils.degToRad(cam.fov / 2))) +
                depth * Math.cos(pitch) * 0.43;
            const side = front ? 0 : focus ? 0.28 : 0.098;
            cam.position
                .copy(controls.target)
                .add(
                    new T.Vector3(
                        Math.sin(side) * Math.cos(pitch),
                        Math.sin(pitch),
                        Math.cos(side) * Math.cos(pitch)
                    ).multiplyScalar(dist)
                );
        }
        cam.lookAt(controls.target);
        cam.updateProjectionMatrix();
        controls.update();
        invalidate();
    }, [view, frame, cam, width, height, invalidate]);
    useEffect(() => {
        const mesh = ghost.current;
        if (mesh) return bindPlotPointer(gl.domElement, scene, cam, mesh, invalidate);
    }, [cam, gl, scene, invalidate]);
    useEffect(() => {
        const material = ghost.current?.material;
        return () => material?.dispose();
    }, []);
    return (
        <>
            <OrbitControls
                ref={orbit}
                makeDefault
                camera={cam}
                domElement={gl.domElement}
                enableDamping={false}
                enableRotate={!top}
                enableZoom
                enablePan
                screenSpacePanning
                minPolarAngle={top ? 0 : 0.1}
                maxPolarAngle={top ? Math.PI : 1.54}
                minZoom={0.25}
                maxZoom={12}
                minDistance={0.5}
                maxDistance={160}
                mouseButtons={top ? mousePan : mouseOrbit}
                touches={top ? touchPan : touchOrbit}
            />
            {assist && (
                <>
                    <hemisphereLight color={0xffffff} groundColor={0xa0a9bb} intensity={1.8} />
                    <directionalLight position={[7, 12, 8]} intensity={2.05} />
                    <directionalLight position={[-4, 6, -7]} intensity={1.33} color={0xd6e1ff} />
                </>
            )}
            <Guides />
            <PlotTags />
            <mesh ref={ghost} visible={false} renderOrder={28} frustumCulled={false} dispose={null}>
                <meshBasicMaterial
                    color={0x8ffde7}
                    transparent
                    opacity={0.56}
                    depthWrite={false}
                    depthTest={false}
                    toneMapped={false}
                />
            </mesh>
        </>
    );
}
