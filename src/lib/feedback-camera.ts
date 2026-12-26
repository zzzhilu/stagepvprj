import type { PerspectiveCamera } from 'three';
import type { OrbitControls } from 'three-stdlib';
import type { FeedbackLens } from './feedback-ink';

type CameraPort = {
    getCamera: () => PerspectiveCamera | null;
    getOrbit: () => OrbitControls | null;
    suspend: (active: boolean) => void;
    invalidate: () => void;
};

const ports = new WeakMap<HTMLCanvasElement, CameraPort>();
const active = new WeakSet<CameraPort>();

export function registerInkCamera(canvas: HTMLCanvasElement, port: CameraPort) {
    ports.set(canvas, port);
    return () => { if (ports.get(canvas) === port) ports.delete(canvas); };
}

// Operate only on this tab's renderer. No saved view, selected camera,
// live frame, project or recording settings are changed.
export function borrowInkCamera(canvas: HTMLCanvasElement) {
    const port = ports.get(canvas);
    const camera = port?.getCamera(), orbit = port?.getOrbit();
    if (!port || !camera || !orbit || active.has(port)) return null;
    const original: FeedbackLens = {
        position: camera.position.toArray(),
        quaternion: camera.quaternion.toArray(),
        fov: camera.getEffectiveFOV(),
        aspect: camera.aspect,
    };
    const { fov, zoom } = camera;
    const { enabled } = orbit;
    let open = true;
    active.add(port);
    orbit.enabled = false;
    port.suspend(true);

    function place(lens: FeedbackLens, angle: number, magnification: number) {
        if (!camera || !port || ports.get(canvas) !== port || camera !== port.getCamera()) return;
        camera.position.fromArray(lens.position);
        camera.quaternion.fromArray(lens.quaternion);
        camera.fov = angle;
        camera.zoom = magnification;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        port.invalidate();
    }
    return {
        original,
        project(lens: FeedbackLens, angle: number) {
            if (open) place(lens, angle, 1);
        },
        close() {
            if (!open) return;
            open = false;
            active.delete(port);
            // Do not apply the previous project's pose after a canvas swap.
            if (ports.get(canvas) !== port) return;
            place(original, fov, zoom);
            orbit.enabled = enabled;
            port.suspend(false);
        },
    };
}
