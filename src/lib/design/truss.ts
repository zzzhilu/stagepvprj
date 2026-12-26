import type { StageObject } from '@/store/useStore';
import { span, type Point2 } from './plan';

export const TRUSS = '__truss__';

// Endpoints are on the chord assembly's centreline, not the bottom edge.
// A truss is a regular selectable prop. Its dimensions live in the existing
// scale controls so rigs, Cue transforms and duplication remain compatible.
export function trussObject(id: string, name: string, from: Point2, to: Point2,
    y: number, height = .4, depth = height): StageObject {
    const length = span(from, to);
    if (![...from, ...to, y, length, height, depth].every(Number.isFinite) ||
        length < .2 || length > 150 || Math.min(height, depth) < .12 || Math.max(height, depth) > 4)
        throw new Error(name + ' 的桁架長度須介於 0.2 至 150 m，斷面須介於 0.12 至 4 m。');
    return {
        id, name, model_path: TRUSS, type: 'prop', material_id: 'polishedAluminum',
        materialOverrides: { color: '#a3acb9', roughness: .34, metalness: .72 },
        cueTransform: false, receiveLed: true, ledResponse: .55,
        instances: [{
            pos: [(from[0]+to[0])/2, y, (from[1]+to[1])/2],
            rot: [0, Math.atan2(from[1]-to[1], to[0]-from[0]), 0],
            scale: [length, height, depth],
        }],
    };
}
