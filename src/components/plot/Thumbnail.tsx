import * as T from 'three';
import { useEffect, useRef } from 'react';
import { kitGeometry } from '@/lib/procedural/band';
import type { KitId } from '@/lib/stage-kit';

// A cached CPU projection of the same mesh. No extra WebGL contexts, no PNG
// assets, no render loop for a scrolling model picker on iOS.
const thumbs = new Map<KitId, HTMLCanvasElement>();
function icon(id: KitId) {
    const g = kitGeometry(id);
    const image = document.createElement('canvas');
    image.width = 208;
    image.height = 132;
    const ctx = image.getContext('2d')!;
    const yaw =
        id === 'piano' || id === 'grand'
            ? 1.16
            : id === 'violin' || id === 'viola'
              ? 0.57
              : id === 'trumpet'
                ? -0.91
                : -0.38;
    const view = new T.Matrix4().makeRotationFromEuler(new T.Euler(0.27, yaw, 0));
    if (id === 'deck') view.scale(new T.Vector3(2, 0.36, 1.2));
    const bounds = g.boundingBox!.clone().applyMatrix4(view);
    const center = bounds.getCenter(new T.Vector3()),
        sizes = bounds.getSize(new T.Vector3());
    const f = Math.min(191 / sizes.x, 119 / sizes.y);
    const { position, color } = g.attributes;
    const v = Array.from({ length: position.count }, (_, i) =>
        new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(view).sub(center).multiplyScalar(f)
    );
    const u = new T.Vector3(),
        w = new T.Vector3(),
        light = new T.Vector3(0.55, 0.73, 0.39).normalize();
    const index = g.index!.array,
        rgb = new T.Color();
    const faces = [];
    for (let i = 0; i < index.length; i += 3) {
        const k = index[i],
            a = v[k],
            b = v[index[i + 1]],
            c = v[index[i + 2]];
        u.subVectors(b, a).cross(w.subVectors(c, a)).normalize();
        if (u.z <= 0) continue;
        rgb.fromBufferAttribute(color, k).multiplyScalar(0.58 + Math.max(0, u.dot(light)) * 1.18);
        faces.push({ a, b, c, z: a.z + b.z + c.z, tint: rgb.getStyle() });
    }
    ctx.translate(104, 66);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.83;
    for (const { a, b, c, tint } of faces.sort((a, b) => a.z - b.z)) {
        ctx.fillStyle = tint;
        ctx.strokeStyle = tint;
        ctx.beginPath();
        ctx.moveTo(a.x, -a.y);
        ctx.lineTo(b.x, -b.y);
        ctx.lineTo(c.x, -c.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }
    thumbs.set(id, image);
    return image;
}
export function Thumbnail({ id }: { id: KitId }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const el = ref.current;
        if (el) el.getContext('2d')?.drawImage(thumbs.get(id) ?? icon(id), 0, 0);
    }, [id]);
    return <canvas ref={ref} width="208" height="132" aria-hidden="true" />;
}
