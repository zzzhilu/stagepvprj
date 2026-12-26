import type { CameraView, useStore } from '@/store/useStore';
import { fitFov } from './design/framing';
import { isDeck } from './stage-kit';

type State = ReturnType<typeof useStore.getState>;
export type Shot = CameraView['camera'];
export type RecordingHeight = 720 | 1080;
interface CameraAccess {
    read: () => Shot | null;
    place: (value: Shot) => void;
}

const cameras = new WeakMap<HTMLCanvasElement, CameraAccess>();
export function registerStageCamera(canvas: HTMLCanvasElement, camera: CameraAccess) {
    cameras.set(canvas, camera);
    return () => { if (cameras.get(canvas) === camera) cameras.delete(canvas); };
}
export const stageCamera = (canvas: HTMLCanvasElement) => cameras.get(canvas);
const aspect = 16 / 9;

function valid(c?: Shot) {
    return c && c.position?.length === 3 && c.target?.length === 3 &&
        [...c.position, ...c.target, c.fov].every(Number.isFinite) && c.fov > 0 && c.fov < 160;
}

export function recordingShot(s: Pick<State, 'views' | 'stageObjects' | 'objectBounds'>,
    selected: string, current: Shot): Shot {
    if (selected === 'current') return current;
    const views = s.views.filter(v => valid(v.camera));
    const preset = views.find(v => 'view:' + v.id === selected);
    const fit = (c: Shot) => ({ ...c, fov: fitFov(c.fov, aspect, c.frameAspect) });
    if (preset) return fit(preset.camera);
    // Prefer a named production camera, including shows built on a rotated
    // stage. The remaining default convention is audience at positive Z.
    const named = views.find(v => /^(?:front|foh)\b|正面|正視|正中/i.test(v.name?.trim()));
    if (named) return fit(named.camera);
    const center = views.find(({ camera: c }) => {
        const dz = c.position[2] - c.target[2];
        return dz > 1 && Math.abs(c.position[0] - c.target[0]) < dz * .14 &&
            Math.abs(c.position[1] - c.target[1]) < dz * .6;
    });
    if (center) {
        const c = fit(center.camera);
        return { ...c, position: [c.target[0], c.position[1], c.position[2]] };
    }
    // Ignore the arena shell, rigging and seats when framing the stage.
    const boxes = s.stageObjects.filter(o => o.type !== 'venues' && o.type !== 'floor_plan' &&
        (isDeck(o) || o.type === 'stage' || o.type === 'moving_LED' || o.type === 'static_LED' ||
        o.material_id === 'emissive' || o.material_id === 'emissiveMesh' || o.material_id === 'projectionScreen'))
        .map(o => s.objectBounds[o.id]).filter(b => b && [...b.min, ...b.max].every(Number.isFinite));
    if (boxes.length) {
        const lo = [0,1,2].map(i => Math.min(...boxes.map(b => b.min[i])));
        const hi = [0,1,2].map(i => Math.max(...boxes.map(b => b.max[i])));
        const target: Shot['target'] = [(lo[0]+hi[0])/2, (lo[1]+hi[1])/2, (lo[2]+hi[2])/2];
        const span = Math.max((hi[0]-lo[0])/aspect, hi[1]-lo[1]+(hi[2]-lo[2])*.13, 2);
        const depth = span * .61 / Math.tan(Math.PI / 9) + (hi[2]-lo[2])/2;
        return { position:[target[0],target[1]+depth*.08,target[2]+depth], target, fov:40 };
    }
    const [x,y,z] = current.target;
    const distance = Math.max(4, Math.hypot(current.position[0]-x, current.position[2]-z));
    return { position:[x,y+distance*.1,z+distance], target:[x,y,z], fov:current.fov };
}
