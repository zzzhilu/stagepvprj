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

type Scene = Pick<State, 'views' | 'stageObjects' | 'objectBounds'>;

// A centered view saved for the client can be a close-up. In automatic mode
// only, widen it if the 16:9 picture would cut a screen. Project the box
// corners onto the tilted camera axes so overhead screens are included.
function includeScreens(s: Scene, shot: Shot): Shot {
    // An authored ultrawide lens may be inside a wraparound display.
    if (shot.fov >= 90) return shot;
    const [x,y,z] = shot.position;
    const dy = shot.target[1] - y, dz = shot.target[2] - z;
    const length = Math.hypot(dy, dz);
    const uy = dy / length, uz = dz / length;
    const inset = .95;
    let slope = 0;
    for (const o of s.stageObjects) {
        if (o.type === 'venues' || o.type === 'floor_plan' || (o.material_id !== 'emissive' &&
            o.material_id !== 'emissiveMesh' && o.material_id !== 'projectionScreen')) continue;
        const b = s.objectBounds[o.id];
        if (!b || ![...b.min,...b.max].every(Number.isFinite)) continue;
        const horizontal = Math.max(Math.abs(b.min[0] - x), Math.abs(b.max[0] - x)) / aspect;
        for (const py of [b.min[1]-y, b.max[1]-y]) {
            for (const pz of [b.min[2]-z, b.max[2]-z]) {
                const depth = py * uy + pz * uz;
                if (depth <= 0) continue;
                const vertical = Math.abs(py * uz - pz * uy);
                const extent = Math.max(horizontal, vertical);
                slope = Math.max(slope, extent / depth);
            }
        }
    }
    if (slope <= Math.tan(shot.fov * Math.PI / 360)) return shot;
    // Stay at the authored depth. Moving backwards even a few metres can
    // put the camera behind a venue wall or underneath an audience stand.
    return { ...shot, fov: Math.min(110, Math.atan(slope / inset) * 360 / Math.PI) };
}

export function recordingShot(s: Scene,
    selected: string, current: Shot): Shot {
    if (selected === 'current') return current;
    const views = s.views.filter(v => valid(v.camera));
    const preset = views.find(v => 'view:' + v.id === selected);
    const fit = (c: Shot) => ({ ...c, fov: fitFov(c.fov, aspect, c.frameAspect) });
    if (preset) return fit(preset.camera);
    // Prefer a named production camera, including shows built on a rotated stage.
    const named = views.find(v => /^(?:front|foh)\b|正面|正視|正中/i.test(v.name?.trim()));
    if (named) return fit(named.camera);
    // Some imported shows face -Z. Infer that side only when the saved
    // audience views agree. Mirrored model scales alone are not evidence.
    const reverse = views.some(({ camera: c }) => {
        const depth = c.target[2] - c.position[2];
        return depth > 1 && Math.abs(c.position[0] - c.target[0]) < depth * 2 &&
            Math.abs(c.position[1] - c.target[1]) < depth;
    });
    const side = reverse && !views.some(({ camera: c }) => c.position[2] - c.target[2] > 1) ? -1 : 1;
    const center = views.find(({ camera: c }) => {
        const dz = side * (c.position[2] - c.target[2]);
        return dz > 1 && Math.abs(c.position[0] - c.target[0]) < dz * .14 &&
            Math.abs(c.position[1] - c.target[1]) < dz * .6;
    });
    if (center) {
        const c = fit(center.camera);
        return includeScreens(s, { ...c, position: [c.target[0], c.position[1], c.position[2]] });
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
        return { position:[target[0],target[1]+depth*.08,target[2]+side*depth], target, fov:40 };
    }
    const [x,y,z] = current.target;
    const distance = Math.max(4, Math.hypot(current.position[0]-x, current.position[2]-z));
    return { position:[x,y+distance*.1,z+side*distance], target:[x,y,z], fov:current.fov };
}
