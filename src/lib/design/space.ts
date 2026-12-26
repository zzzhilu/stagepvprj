import type { Instance } from '@/store/useStore';
import { registerPlan, within, type Registration, type Point2 } from './plan';
import { items, num, pair, xyz, type Data } from './validate';

type Position = Instance['pos'];
const radians = (v: number) => v * Math.PI / 180;
export const placeFields = 'at pixel y yaw';

export function designSpace(plan?: Registration) {
    const fit = plan && registerPlan(plan);
    if (fit && fit.residual > .15)
        throw new Error('平面圖獨立檢核誤差 ' + fit.residual.toFixed(3) + ' m，超過 0.15 m。請核對單位、方向、裁切與定位點。');
    function point(value: unknown, path: string): Point2 {
        const p = pair(value, path, 0, 65535);
        if (!plan || !fit) throw new Error(path + ' 需要提供 plan 對位資料。');
        if (!within(p,plan.size)) throw new Error(path + ' 超出圖面範圍。');
        return fit.world(p);
    }
    function pose(o: Data, path: string, mounted = false, fallback?: Instance): Instance {
        let pos: Position;
        if (o.pixel !== undefined) {
            if (o.at !== undefined || mounted) throw new Error(path + ' 的 pixel 不可與 at 或台面掛載同時使用。');
            const [x,z] = point(o.pixel, path + '.pixel');
            pos = [x, num(o.y, path + '.y', -200, 200), z];
        } else {
            if (o.y !== undefined) throw new Error(path + ' 只有使用 pixel 時才另填 y。');
            if (o.at === undefined && o.yaw !== undefined && fallback) pos = fallback.pos;
            else pos = xyz(o.at, path + '.at');
        }
        const yaw = o.yaw === undefined ? (fallback?.rot[1] ?? 0) : radians(num(o.yaw, path + '.yaw', -360, 360));
        return { pos, rot: [0,yaw,0], scale: fallback?.scale ?? [1,1,1] };
    }
    function deck(o: Data, path: string): Instance {
        if (o.corners === undefined) {
            if (o.height !== undefined) throw new Error(path + ' 使用 size 時，厚度放在 size[1]。');
            return { ...pose(o, path), scale: xyz(o.size, path + '.size', .01, 200) };
        }
        if (o.at !== undefined || o.pixel !== undefined || o.size !== undefined || o.yaw !== undefined)
            throw new Error(path + ' 的 corners 已經決定中心、方向與平面尺寸。');
        const corners = items(o.corners, path + '.corners', 2);
        if (!fit || corners.length !== 2) throw new Error(path + ' 需要 plan 與兩個對角像素點。');
        const [a,b] = corners.map(c => pair(c, path + '.corners', 0, 65535));
        const [x,z] = point(a, path), [x2,z2] = point(b, path);
        const size = [Math.abs(a[0]-b[0])*fit.ratio, o.height, Math.abs(a[1]-b[1])*fit.ratio];
        return {
            pos: [(x+x2)/2, num(o.y, path + '.y', -200, 200), (z+z2)/2],
            rot: [0,fit.yaw,0], scale: xyz(size, path + '.corners / height', .01, 200),
        };
    }
    return { fit, point, pose, deck };
}
export type DesignSpace = ReturnType<typeof designSpace>;
