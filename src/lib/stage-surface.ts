import { Mesh, Raycaster, Vector2, type Camera, type Object3D, type Scene, type Vector3 } from 'three';

// A tap may start an orbit, a pinch, or a pen drag. Commit only a single
// unambiguous tap, even if a swipe returns to its exact starting position.
export function onStageTap(canvas: HTMLCanvasElement, scene: Scene, camera: Camera,
    enabled: () => boolean, place: (point: Vector3) => void, avoidFigures = false) {
    let active: PointerEvent | null = null;
    const pointer = new Vector2();
    const ray = new Raycaster();
    const down = (e: PointerEvent) => {
        active = enabled() && e.isPrimary && e.button === 0 ? e : null;
    };
    const move = (e: PointerEvent) => {
        if (active && (active.pointerId !== e.pointerId ||
            Math.hypot(active.clientX - e.clientX, active.clientY - e.clientY) > 5)) active = null;
    };
    const cancel = () => { active = null; };
    const up = (e: PointerEvent) => {
        move(e);
        if (!active) return;
        cancel();
        if (!enabled()) return;
        const rect = canvas.getBoundingClientRect();
        pointer.set((e.clientX - rect.left) * 2 / rect.width - 1, 1 - (e.clientY - rect.top) * 2 / rect.height);
        if (Math.abs(pointer.x) > 1 || Math.abs(pointer.y) > 1) return;
        ray.setFromCamera(pointer, camera);
        const surfaces: Mesh[] = [];
        const figures = new Set<Object3D>();
        scene.traverseVisible(item => {
            if (!(item instanceof Mesh)) return;
            for (let node: Object3D | null = item; node; node = node.parent) {
                if (node.userData.isStageSurface) { surfaces.push(item); return; }
                if (node.userData.isPaperFigure) {
                    if (avoidFigures) { surfaces.push(item); figures.add(item); }
                    return;
                }
            }
        });
        const hit = ray.intersectObjects(surfaces, false)[0];
        if (hit && !figures.has(hit.object)) place(hit.point);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('lostpointercapture', cancel);
    return () => {
        canvas.removeEventListener('pointerdown', down);
        canvas.removeEventListener('pointermove', move);
        canvas.removeEventListener('pointerup', up);
        canvas.removeEventListener('pointercancel', cancel);
        canvas.removeEventListener('lostpointercapture', cancel);
    };
}
