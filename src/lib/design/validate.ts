import type { Instance } from '@/store/useStore';
import type { Point2, Registration } from './plan';

export type Data = Record<string, unknown>;

export function record(value: unknown, path: string, keys?: string): Data {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(path + ' 須為物件。');
    if (keys !== undefined) {
        const allowed = keys.split(' ').filter(Boolean);
        const other = Object.keys(value).find(k => !allowed.includes(k));
        if (other !== undefined) throw new Error(path + ' 不支援欄位「' + other.slice(0,60) + '」。');
    }
    return value as Data;
}

export function items(value: unknown, path: string, max = 250): unknown[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > max) throw new Error(path + ' 須為陣列，最多 ' + max + ' 項。');
    return value;
}
export function word(value: unknown, path: string, max = 100) {
    if (typeof value !== 'string' || !value.trim() || value.length > max || /[\r\n\t]/.test(value))
        throw new Error(path + ' 請使用 1 到 ' + max + ' 個字。');
    return value.trim();
}
export function key(value: unknown, path: string) {
    if (typeof value !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value) ||
        Object.prototype.hasOwnProperty.call(Object.prototype, value) || value === 'prototype')
        throw new Error(path + ' 需以英文字母起頭，只可使用英文、數字、減號或底線，最多 64 字。');
    return value;
}
export function flag(value: unknown, path: string, fallback: boolean) {
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') throw new Error(path + ' 使用 true 或 false。');
    return value;
}
export function num(value: unknown, path: string, min = -1000, max = 1000): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
        throw new Error(path + ' 須為 ' + min + ' 至 ' + max + ' 的數字。');
    return value;
}
export function pair(value: unknown, path: string, min = -1000, max = 1000): Point2 {
    if (!Array.isArray(value) || value.length !== 2) throw new Error(path + ' 請提供兩個數字。');
    return [num(value[0], path, min, max), num(value[1], path, min, max)];
}
export function xyz(value: unknown, path: string, min = -1000, max = 1000): Instance['pos'] {
    if (!Array.isArray(value) || value.length !== 3) throw new Error(path + ' 請提供 [X,Y,Z] 三個數字。');
    return [num(value[0], path, min, max), num(value[1], path, min, max), num(value[2], path, min, max)];
}

export function drawing(value: unknown): Registration {
    const p = record(value, 'plan', 'size anchors y opacity');
    return {
        size: pair(p.size, 'plan.size', 2, 65535),
        anchors: items(p.anchors, 'plan.anchors', 8).map((v,i) => {
            const path = 'plan.anchors[' + i + ']';
            const a = record(v, path, 'pixel world');
            return { pixel: pair(a.pixel, path + '.pixel', 0, 65535), world: pair(a.world, path + '.world') };
        }),
        y: num(p.y, 'plan.y', -200, 200),
        opacity: num(p.opacity === undefined ? .42 : p.opacity, 'plan.opacity', .05, 1),
    };
}
