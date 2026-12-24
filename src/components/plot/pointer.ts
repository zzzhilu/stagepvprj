import * as T from 'three';
import { create } from 'zustand';
import { canPlace, isDeck, kitId } from '@/lib/stage-kit';
import { kitGeometry, retainGeometry } from '@/lib/procedural/band';
import { plotSpace } from '@/lib/plot/space';
import { surfaces, footprint, landing, type Surface } from '@/lib/plot/surfaces';
import type { Tool } from '@/lib/plot/edit';
import { drop, stage, select, setPlot, toolFor, usePlot } from './session';

export const useHover = create<{ text: string }>(() => ({ text: '' }));
function hint(text = '') {
    if (text !== useHover.getState().text) useHover.setState({ text });
}
function model(node: T.Object3D | null) {
    while (node && !node.userData.stageObjectId) node = node.parent;
    return node;
}
function models(scene: T.Scene) {
    const index = new Map<string, T.Object3D>();
    scene.traverseVisible((o) => {
        if (o.userData.stageObjectId && o.userData.stageIndex === 0) index.set(o.userData.stageObjectId, o);
    });
    return index;
}
function meshes(group: T.Object3D) {
    const list: T.Mesh[] = [];
    group.traverseVisible((o) => {
        if (o instanceof T.Mesh && model(o) === group) list.push(o);
    });
    return list;
}
const up = new T.Vector3(0, 1, 0);
export function meshTarget(root: T.Object3D, ray: T.Ray) {
    const picker = new T.Raycaster();
    picker.ray.copy(ray);
    for (const hit of picker.intersectObjects(meshes(root), false)) {
        if (!hit.face || hit.distance < 0.001) continue;
        const normal = hit.face.normal
            .clone()
            .applyNormalMatrix(new T.Matrix3().getNormalMatrix(hit.object.matrixWorld));
        if (normal.dot(up) > 0.96) return hit.point;
    }
}
function pick(scene: T.Scene, ray: T.Ray) {
    const roots = models(scene);
    const test = new T.Raycaster();
    test.ray.copy(ray);
    let nearest = Infinity,
        id: string | undefined,
        close: string | undefined;
    let edge = Infinity;
    for (const o of stage().stageObjects) {
        const root = roots.get(o.id);
        if (!root || !canPlace(o)) continue;
        const hits = test.intersectObjects(meshes(root), false);
        if (hits.length && hits[0].distance < nearest) {
            id = o.id;
            nearest = hits[0].distance;
        }
        // A little tolerance around narrow silhouettes, especially microphones.
        const kit = kitId(o.model_path);
        if (kit && kit !== 'deck' && !hits.length) {
            const box = kitGeometry(kit).boundingBox!.clone().applyMatrix4(root.matrixWorld).expandByScalar(0.045);
            const p = ray.intersectBox(box, new T.Vector3());
            if (p && p.distanceTo(ray.origin) < edge) {
                close = o.id;
                edge = p.distanceTo(ray.origin);
            }
        }
    }
    const hit =
        close && edge < nearest && (!id || stage().stageObjects.some((o) => o.id === id && isDeck(o)))
            ? close
            : id;
    return stage().stageObjects.find((o) => o.id === hit);
}

type Gesture = {
    id: number;
    x: number;
    y: number;
    tool: Tool;
    offset: T.Vector3;
    pending: boolean;
    moved: boolean;
    orbit: boolean;
    cancelled: boolean;
};
export function bindPlotPointer(
    canvas: HTMLCanvasElement,
    scene: T.Scene,
    camera: T.Camera,
    ghost: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>,
    invalidate: () => void
) {
    let drag: Gesture | undefined,
        frame = 0;
    let last: { x: number; y: number } | undefined;
    let current: Tool | undefined;
    let release: (() => void) | undefined;
    const box = new T.BoxGeometry();
    let cached: ReturnType<typeof cacheFor> | undefined;
    function cacheFor(t: Tool) {
        const s = stage(),
            world = plotSpace(s);
        return {
            objects: s.stageObjects,
            bounds: s.objectBounds,
            values: s.rigValues,
            tool: t,
            roots: models(scene),
            list: surfaces(s, world, t.action === 'move' ? t.object.id : undefined),
            boundsBox: footprint(t.object, t.world, s.objectBounds),
        };
    }
    function rayAt(x: number, y: number) {
        const b = canvas.getBoundingClientRect();
        if (x < b.left || y < b.top || x > b.right || y > b.bottom || !b.width || !b.height) return;
        const ray = new T.Raycaster();
        ray.setFromCamera(
            new T.Vector2((2 * (x - b.left)) / b.width - 1, 1 - (2 * (y - b.top)) / b.height),
            camera
        );
        return ray.ray;
    }
    function hide() {
        if (ghost.visible) {
            ghost.visible = false;
            invalidate();
        }
        if (release) {
            release();
            release = undefined;
        }
        cached = undefined;
        current = undefined;
        hint();
    }
    function locate(t: Tool, x: number, y: number, offset?: T.Vector3) {
        const ray = rayAt(x, y);
        if (!ray) {
            hide();
            return;
        }
        if (offset) ray.origin.add(offset);
        const s = stage(),
            p = usePlot.getState();
        if (
            !cached ||
            cached.tool !== t ||
            cached.objects !== s.stageObjects ||
            cached.bounds !== s.objectBounds ||
            cached.values !== s.rigValues
        )
            cached = cacheFor(t);
        const { list, boundsBox, roots } = cached;
        const test = (d: Surface, r: T.Ray) => {
            const g = roots.get(d.key);
            if (g) return meshTarget(g, r);
        };
        const target = t.action === 'move' && t.object.id === p.surface ? 'auto' : p.surface;
        const hit = landing(ray, list, target, p.grid, boundsBox, test);
        if (!hit) {
            hide();
            hint('請點在選定台面內');
            return;
        }
        if (current !== t) {
            release?.();
            const key = kitId(t.object.model_path);
            ghost.geometry = key ? kitGeometry(key) : box;
            release = key ? retainGeometry(ghost.geometry) : undefined;
            current = t;
        }
        const isKit = !!kitId(t.object.model_path);
        ghost.position.fromArray(hit.point);
        if (isKit) {
            ghost.position.y -= boundsBox.min.y;
            ghost.rotation.set(...t.world.rot);
            ghost.scale.fromArray(t.world.scale);
        } else {
            const center = boundsBox.getCenter(new T.Vector3());
            center.y -= boundsBox.min.y;
            ghost.position.add(center);
            ghost.rotation.set(0, 0, 0);
            boundsBox.getSize(ghost.scale);
        }
        ghost.material.color.setHex(hit.overhang ? 0xffb159 : 0x82ffdb);
        ghost.visible = true;
        const [a, b, c] = hit.point;
        hint(
            (hit.overhang ? '超出台面 · ' : '') +
                hit.surface.name +
                '  ·  X ' +
                a.toFixed(2) +
                '   Y ' +
                b.toFixed(2) +
                '   Z ' +
                c.toFixed(2) +
                ' m'
        );
        invalidate();
        return { hit, minY: boundsBox.min.y };
    }
    function queue(x: number, y: number) {
        last = { x, y };
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            if (!last || drag?.cancelled || drag?.orbit) return;
            const t = drag?.tool ?? usePlot.getState().tool;
            if (t && (!drag || drag.pending || drag.moved)) locate(t, last.x, last.y, drag?.offset);
        });
    }
    function stop(e: PointerEvent) {
        e.stopImmediatePropagation();
        if (e.cancelable) e.preventDefault();
    }
    function down(e: PointerEvent) {
        if (e.button !== 0) return;
        if (drag) {
            if (drag.id !== e.pointerId && !drag.orbit) {
                drag.cancelled = true;
                hide();
                stop(e);
            }
            return;
        }
        if (!e.isPrimary) return;
        const ray = rayAt(e.clientX, e.clientY);
        if (!ray) return;
        const active = usePlot.getState().tool;
        const obj = active ? undefined : pick(scene, ray);
        const tool = active ?? (obj && toolFor(obj));
        if (!tool) return;
        const offset = new T.Vector3();
        if (!active) {
            const pos = tool.world.pos;
            const y = pos[1] + footprint(tool.object, tool.world, stage().objectBounds).min.y;
            const hit = ray.intersectPlane(new T.Plane(up, -y), new T.Vector3());
            if (hit) offset.set(pos[0] - hit.x, 0, pos[2] - hit.z);
        }
        // Dragging a large unselected stage is usually an attempt to orbit.
        // A tap selects it. Drag again or use “重新擺放” for an intentional move.
        const orbit = !!obj && (isDeck(obj) || obj.type === 'stage') && stage().selectedObjectId !== obj.id;
        drag = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            tool,
            offset,
            pending: !!active,
            moved: false,
            orbit,
            cancelled: false,
        };
        if (orbit) return;
        stop(e);
        canvas.setPointerCapture(e.pointerId);
        if (active) queue(e.clientX, e.clientY);
    }
    function move(e: PointerEvent) {
        if (drag) {
            if (e.pointerId !== drag.id) return;
            if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true;
            if (drag.orbit || drag.cancelled) return;
            stop(e);
        }
        if (drag || (usePlot.getState().tool && !e.buttons && e.pointerType !== 'touch'))
            queue(e.clientX, e.clientY);
    }
    function end(e: PointerEvent) {
        if (!drag || e.pointerId !== drag.id) return;
        const g = drag;
        drag = undefined;
        last = undefined;
        if (!g.orbit) {
            stop(e);
            if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        }
        if (!g.cancelled && e.type === 'pointerup') {
            if (!g.pending && !g.moved) select(g.tool.object.id);
            else if (!g.orbit) {
                const result = locate(g.tool, e.clientX, e.clientY, g.offset);
                if (result) drop(g.tool, result.hit, result.minY);
                else setPlot({ message: '未放置，請點在指定台面內' });
            }
        }
        hide();
    }
    function leave() {
        if (!drag) {
            last = undefined;
            hide();
        }
    }
    function cancel() {
        if (drag) drag.cancelled = true;
        last = undefined;
        hide();
    }
    function orbitEnd(e: PointerEvent) {
        if (drag?.orbit && drag.id === e.pointerId && e.target !== canvas) drag = undefined;
    }
    function key(e: KeyboardEvent) {
        if (e.key === 'Escape') cancel();
    }
    const off = usePlot.subscribe((p, prev) => {
        canvas.style.cursor = p.tool ? 'crosshair' : 'grab';
        if (p.tool !== prev.tool || p.surface !== prev.surface || p.grid !== prev.grid) {
            if (drag && p.tool !== prev.tool) drag.cancelled = true;
            if (!p.tool) hide();
            else if (last) queue(last.x, last.y);
        }
    });
    canvas.style.cursor = usePlot.getState().tool ? 'crosshair' : 'grab';
    const events = {
        pointerdown: down,
        pointermove: move,
        pointerup: end,
        pointercancel: end,
        lostpointercapture: end,
        pointerleave: leave,
    };
    for (const [name, fn] of Object.entries(events)) canvas.addEventListener(name, fn as EventListener, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('pointerup', orbitEnd);
    window.addEventListener('keydown', key, true);
    return () => {
        off();
        hide();
        cancelAnimationFrame(frame);
        if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
        canvas.style.cursor = '';
        for (const [name, fn] of Object.entries(events))
            canvas.removeEventListener(name, fn as EventListener, true);
        window.removeEventListener('blur', cancel);
        window.removeEventListener('pointerup', orbitEnd);
        window.removeEventListener('keydown', key, true);
        box.dispose();
    };
}
