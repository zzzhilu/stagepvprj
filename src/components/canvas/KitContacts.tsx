import * as T from 'three';
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useStore, type StageObject } from '@/store/useStore';
import { kitId, type KitId, withChair } from '@/lib/stage-kit';
import { kitGeometry } from '@/lib/procedural/band';

// A single transparent draw for soft contact under the cast. These are
// grounding marks only, independent of the actual shadow-casting stage lights.
const templates = new Map<KitId, T.Matrix4[]>();
function marks(o: StageObject) {
    const id = kitId(o.model_path);
    if (!id || id === 'deck') return [];
    const existing = templates.get(id);
    if (existing) return existing;
    const shapes: T.Matrix4[] = [];
    function ellipse(x: number, z: number, w: number, d: number) {
        shapes.push(
            new T.Matrix4()
                .makeScale(w, d, 1)
                .premultiply(new T.Matrix4().makeRotationX(-Math.PI / 2))
                .setPosition(x, 0.004, z)
        );
    }
    const box = kitGeometry(id).boundingBox!;
    const size = box.getSize(new T.Vector3()),
        center = box.getCenter(new T.Vector3());
    const musician = o.type === 'band';
    const seated = withChair.has(id) || ['pianist', 'drummer', 'drumsOnly', 'piano'].includes(id);
    if (withChair.has(id)) {
        ellipse(0, 0, 1.04, 0.97);
        for (const s of [-1, 1]) ellipse(s * (id === 'cello' ? 0.25 : 0.179), 0.36, 0.39, 0.5);
        if (id === 'cello') ellipse(0, 0.54, 0.21, 0.23);
    }
    if (id === 'doubleBass') ellipse(0.39, 0.43, 0.32, 0.31);
    if (!musician || ['drummer', 'keys', 'piano', 'backing'].includes(id))
        ellipse(center.x, center.z, Math.max(0.55, size.x * 1.47), Math.max(0.46, size.z * 1.53));
    if (musician && !seated) {
        const dancing = id === 'dancer' || id === 'turn';
        const x = dancing ? 0.402 : id === 'singer' ? 0.209 : 0.179;
        const z = ['keys', 'keyboardist'].includes(id) ? -0.48 : 0;
        ellipse(0, z, 0.99, 0.68);
        for (const s of [-1, 1])
            ellipse(s * x, z + 0.04 + (id === 'dancer' ? 0.179 : id === 'turn' ? -0.18 : 0.063) * s, 0.39, 0.5);
    }
    templates.set(id, shapes);
    return shapes;
}
function gradient() {
    const pixels = new Uint8Array(32 * 32 * 4);
    for (let z = 0; z < 32; z++)
        for (let x = 0; x < 32; x++) {
            const r = ((x - 15.5) ** 2 + (z - 15.5) ** 2) / 256;
            pixels[4 * (x + z * 32) + 3] = Math.round(160 * Math.max(0, 1 - r) ** 2.7);
        }
    const t = new T.DataTexture(pixels, 32, 32);
    t.magFilter = T.LinearFilter;
    t.minFilter = T.LinearFilter;
    t.needsUpdate = true;
    return t;
}
const contactMap = gradient();
const skip = () => {};
export function KitContacts({ registry, objects }: { registry: Map<string, T.Group>; objects: StageObject[] }) {
    const enabled = useStore((s) => s.renderMode === 'beauty');
    const mesh = useRef<T.InstancedMesh>(null);
    const shapes = useMemo(
        () => objects.map((o) => ({ object: o, marks: marks(o) })).filter((s) => s.marks.length),
        [objects]
    );
    const temp = useMemo(() => new T.Matrix4(), []);
    const count = shapes.reduce((n, s) => n + s.marks.length, 0);
    useFrame(() => {
        const node = mesh.current;
        if (!node) return;
        let index = 0;
        for (const { object, marks } of shapes) {
            const root = registry.get(object.id);
            if (!root) continue;
            if (object.deckMount && Math.abs(object.instances[0].pos[1]) > 0.03) continue;
            let visible = true;
            for (let p: T.Object3D | null = root; p; p = p.parent)
                if (!p.visible) {
                    visible = false;
                    break;
                }
            if (!visible) continue;
            root.updateWorldMatrix(true, false);
            for (const local of marks) {
                node.setMatrixAt(index++, temp.multiplyMatrices(root.matrixWorld, local));
            }
        }
        node.count = index;
        if (index) node.instanceMatrix.needsUpdate = true;
    }, -1.5);
    if (!enabled || !count) return null;
    return (
        <instancedMesh
            ref={mesh}
            args={[undefined, undefined, count]}
            frustumCulled={false}
            raycast={skip}
            renderOrder={1}
        >
            <planeGeometry />
            <meshBasicMaterial
                map={contactMap}
                transparent
                depthWrite={false}
                polygonOffset
                polygonOffsetFactor={-1}
            />
        </instancedMesh>
    );
}
