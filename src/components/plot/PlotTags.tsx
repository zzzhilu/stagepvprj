import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as T from 'three';
import { useStore } from '@/store/useStore';
import { getObjectDisplayName } from '@/lib/object-utils';
import { kitId } from '@/lib/stage-kit';
import { kitGeometry } from '@/lib/procedural/band';
import { usePlot, select } from './session';
import css from './plot.module.css';

type Tag = { root: T.Object3D; button: HTMLButtonElement; top: number; span: number };
function setTag(button: HTMLButtonElement, show: boolean, x: number, row: number) {
    if (show) {
        const transform = 'translate(' + x + 'px,' + row + 'px) translate(-50%,-50%)';
        if (button.style.transform !== transform) button.style.transform = transform;
    }
    const visibility = show ? 'visible' : 'hidden';
    if (button.style.visibility !== visibility) button.style.visibility = visibility;
}
// DOM labels remain crisp at mobile resolutions. Resolve models on edits,
// then only update screen positions on frames the stage is already drawing.
export function PlotTags() {
    const gl = useThree((s) => s.gl);
    const scene = useThree((s) => s.scene);
    const invalidate = useThree((s) => s.invalidate);
    const tags = useRef<Tag[]>([]);
    const objects = useStore((s) => s.stageObjects);
    const selected = useStore((s) => s.selectedObjectId);
    const enabled = usePlot((p) => !p.tool && (p.names ?? p.camera === 'top'));
    const top = usePlot((p) => p.camera === 'top');
    useEffect(() => {
        const host = gl.domElement.parentElement;
        if (!host || !enabled) return;
        const layer = document.createElement('div');
        layer.className = css.tags;
        const map = new Map<string, T.Object3D>();
        scene.traverse((o) => {
            if (o.userData.stageObjectId && o.userData.stageIndex === 0) map.set(o.userData.stageObjectId, o);
        });
        const order = objects.filter(
            (o) => o.type === 'band' || o.id === selected || (!top && o.type === 'prop' && kitId(o.model_path))
        );
        order.sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
        for (const o of order.slice(0, 80)) {
            const root = map.get(o.id);
            if (!root) continue;
            const label = getObjectDisplayName(o);
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.selected = String(o.id === selected);
            button.title = label;
            const short = label.split('＋')[0];
            button.textContent = short.length > 9 ? short.slice(0, 8) + '…' : short;
            button.setAttribute('aria-label', '選取 ' + label);
            button.addEventListener('click', () => select(o.id));
            button.style.visibility = 'hidden';
            layer.appendChild(button);
            const k = kitId(o.model_path);
            const y = k ? kitGeometry(k).boundingBox!.max.y : 1.7;
            tags.current.push({ root, button, top: y, span: Math.max(32, short.slice(0, 9).length * 12 + 12) });
        }
        host.appendChild(layer);
        invalidate();
        return () => {
            layer.remove();
            tags.current = [];
        };
    }, [objects, selected, gl, scene, invalidate, enabled, top]);
    const point = useRef(new T.Vector3());
    useFrame(({ camera, size }) => {
        if (!tags.current.length) return;
        const placed: { x: number; y: number; span: number }[] = [];
        camera.updateMatrixWorld();
        for (const { root, button, top: y, span } of tags.current) {
            const p = point.current;
            root.updateWorldMatrix(true, false);
            p.set(0, y + 0.08, 0)
                .applyMatrix4(root.matrixWorld)
                .project(camera);
            const x = Math.round(((p.x + 1) * size.width) / 2);
            const row = Math.round(((1 - p.y) * size.height) / 2) - 22;
            let show = p.z >= -1 && p.z <= 1 && x >= 0 && x <= size.width && row > 22 && row < size.height - 12;
            for (let parent: T.Object3D | null = root; parent && show; parent = parent.parent)
                show = parent.visible;
            if (show && placed.some((q) => Math.abs(q.y - row) < 22 && Math.abs(x - q.x) < (span + q.span) / 2))
                show = false;
            if (show) placed.push({ x, y: row, span });
            setTag(button, show, x, row);
        }
    });
    return null;
}
