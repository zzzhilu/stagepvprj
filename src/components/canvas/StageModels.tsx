import * as T from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { TransformControls } from '@react-three/drei';
import { createElement, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore, type NullNode } from '@/store/useStore';
import { controlsFor, createRigPose, readRigPose, nullWorldMatrix, type Vec3 } from '@/lib/rig-utils';
import { renderTree, instanceBase, gizmoBase, rigSets, ModelMotion, type Placement } from '@/lib/stage-motion';
import { deckTop } from '@/lib/stage-kit';
import { animatedByTimeline } from '@/lib/stage-timeline';
import { isRecalledPose } from '@/lib/stage-cue';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { renderModel } from '@/lib/render-model';
import type { pickRenderer } from './pick-renderer';
import { KitContacts } from './KitContacts';

type Selection = { id: string; kind: 'object' | 'null'; group: T.Group };
type ModelProps = ReturnType<typeof renderTree> & {
    registry: Map<string, T.Group>;
    envMap: T.CubeTexture | null;
    setTarget: (target: Selection | null) => void;
    gizmoEnabled: boolean;
    admin: boolean;
    plotting?: boolean;
    rendererFor: typeof pickRenderer;
};

// Use the authored (neutral) pose for alignment even when a Cue is in flight.
// A cached instanced bound covers every seat, including temporarily culled rows.
function measureModel(root: T.Group, world: T.Matrix4) {
    const result = new T.Box3();
    const tmp = new T.Box3();
    function expand(node: T.Object3D, parent: T.Matrix4) {
        if (node.userData.isDeckMount) return;
        if (node.matrixAutoUpdate) node.updateMatrix();
        const transform = new T.Matrix4().multiplyMatrices(parent, node.matrix);
        if (node instanceof T.Mesh) {
            const source = node instanceof T.InstancedMesh ? node : node.geometry;
            if (!source.boundingBox) source.computeBoundingBox();
            if (source.boundingBox) result.union(tmp.copy(source.boundingBox).applyMatrix4(transform));
        }
        for (const child of node.children) expand(child, transform);
    }
    for (const child of root.children) expand(child, world);
    return result;
}

function Model({ item, index, ...context }: ModelProps & { item: Placement; index: number }) {
    const { registry, envMap, setTarget, gizmoEnabled, admin, mounted, hidden, plotting } = context;
    const { object } = item;
    const delivered = useMemo(() => renderModel(object), [object]);
    const children = index === 0 && mounted.get(object.id);
    const group = useRef<T.Group>(null);
    const rigs = useStore(s => s.rigs);
    const nulls = useStore(s => s.nulls);
    const selected = useStore(s => s.selectedObjectId === object.id) && index === 0 && admin && gizmoEnabled;
    const base = useMemo(() => instanceBase(item, index), [item, index]);
    const sets = useMemo(() => rigSets(rigs, item, index), [item, index, rigs]);
    const [motion] = useState(() => new ModelMotion());
    const invalidate = useThree(s => s.invalidate);
    useLayoutEffect(() => {
        const node = group.current;
        if (!node || index !== 0) return;
        registry.set(object.id, node);
        return () => {
            if (registry.get(object.id) === node) registry.delete(object.id);
        };
    }, [object.id, index, registry]);
    useLayoutEffect(() => {
        if (!selected || !group.current) return;
        setTarget({ id: object.id, kind: 'object', group: group.current });
        return () => setTarget(null);
    }, [selected, setTarget, object.id]);

    useLayoutEffect(() => {
        invalidate();
    }, [base, sets, invalidate]);
    useFrame(({ invalidate }, dt) => {
        const g = group.current;
        if (!g) return;
        const s = useStore.getState();
        const snap = selected || animatedByTimeline(object) || (!!plotting && !isRecalledPose(object.instances[index]));
        if (motion.update(g, base, sets, s.rigValues, dt, snap)) invalidate();
    }, -2);

    useEffect(() => {
        if (index !== 0 || !group.current) return;
        const world = nullWorldMatrix(item.pivot, nulls);
        const pose = item.full ? instanceBase(item.full, index) : base;
        const local = new T.Matrix4().compose(new T.Vector3(...pose.pos),
            new T.Quaternion().setFromEuler(new T.Euler(...pose.rot)), new T.Vector3(...pose.scale));
        const box = measureModel(group.current, world.multiply(local));
        if (box.isEmpty()) return;
        const min = box.min.toArray() as Vec3, max = box.max.toArray() as Vec3;
        if (![...min, ...max].every(Number.isFinite)) return;
        // The imported model's origin may be well outside its feet. Store
        // the untransformed extents for placement under a live Null or lift.
        const imported = !object.model_path.startsWith('__') && object.instances.length===1;
        const boxLocal = imported && plotting
            ? measureModel(group.current,new T.Matrix4()) : null;
        const localBounds = boxLocal && !boxLocal.isEmpty()
            ? {min:boxLocal.min.toArray() as Vec3,max:boxLocal.max.toArray() as Vec3}:undefined;
        useStore.getState().setObjectBounds(object.id,min,max,localBounds);
    }, [index, item.pivot, item.full, base, nulls, object.id, object.model_path, object.meshIndices, object.meshNames,
        object.applyNodeTransform, object.venueOverhead, object.venuePA, object.instances.length,
        object.venueLayout, object.venueFloor, object.venueStage, plotting]);

    return (
        <group ref={group} userData={{ stageObjectId: object.id, stageIndex: index, isStageSurface: true, isStageLED: object.material_id === 'emissive' || object.material_id === 'emissiveMesh' }} onClick={(event: ThreeEvent<MouseEvent>) => {
            const state = useStore.getState();
            if (!admin || state.measureMode || state.paperFigureMode || !(gizmoEnabled || item.pivot)) return;
            event.stopPropagation();
            useStore.getState().setSelectedObject(object.id);
        }}>
            {!hidden.has(object.id) && <ErrorBoundary key={object.model_path} fallback={<mesh><boxGeometry /><meshStandardMaterial color="red" wireframe /></mesh>}>
                {delivered === object ? createElement(context.rendererFor(object.model_path), { object, envMap }) :
                    <ErrorBoundary key={delivered.model_path}
                        fallback={createElement(context.rendererFor(object.model_path), { object, envMap })}>
                        {createElement(context.rendererFor(delivered.model_path), { object: delivered, envMap })}
                    </ErrorBoundary>}
            </ErrorBoundary>}
            {children && <group userData={{ isDeckMount: true }}
                position={[0, deckTop(object,base.scale) / (base.scale[1] || 1), 0]}
                scale={base.scale.map(k => 1 / (k || 1)) as Vec3}>
                {models(children, context)}
            </group>}
        </group>
    );
}

function models(entries: Placement[], props: ModelProps) {
    return entries.flatMap(item => {
        const count = Math.max(1, item.object.instances.length);
        return Array.from({ length: count }, (_, index) =>
            <Model {...props} key={item.object.id + ':' + index} item={item} index={index} />);
    });
}

/**
 * Null 虛影標記:八面體線框 + 軸向輔助線。
 * Admin 模式恆顯示;gizmo 開啟時可點選(選取後出現 TransformControls)。
 */
function NullMarker({
    node,
    isSelected,
    gizmoEnabled,
    setSelectedNull,
}: {
    node: NullNode;
    isSelected: boolean;
    gizmoEnabled: boolean;
    setSelectedNull: (id: string | null) => void;
}) {
    return (
        <group>
            <axesHelper args={[isSelected ? 1.5 : 0.8]} />
            {/* 可點擊的虛影本體 */}
            <mesh
                onClick={(e) => {
                    if (!gizmoEnabled) return;
                    e.stopPropagation();
                    setSelectedNull(isSelected ? null : node.id);
                }}
                onPointerOver={(e) => {
                    if (!gizmoEnabled) return;
                    e.stopPropagation();
                    document.body.style.cursor = 'pointer';
                }}
                onPointerOut={() => {
                    document.body.style.cursor = 'auto';
                }}
            >
                <octahedronGeometry args={[0.35, 0]} />
                <meshBasicMaterial
                    color={isSelected ? '#8b5cf6' : '#9ca3af'}
                    wireframe
                    transparent
                    opacity={isSelected ? 1 : 0.55}
                    depthTest={false}
                />
            </mesh>
            {/* 放大點擊判定範圍的隱形球 */}
            <mesh
                visible={false}
                onClick={(e) => {
                    if (!gizmoEnabled) return;
                    e.stopPropagation();
                    setSelectedNull(isSelected ? null : node.id);
                }}
            >
                <sphereGeometry args={[0.5, 8, 8]} />
            </mesh>
        </group>
    );
}

function Pivot({ node, context }: { node: NullNode; context: ModelProps }) {
    const { tree, setTarget, gizmoEnabled, admin } = context;
    const selected = useStore(s => s.selectedNullId === node.id);
    const setSelectedNull = useStore(s => s.setSelectedNull);
    const rigs = useStore(s => s.rigs);
    const controls = controlsFor(rigs, 'null', node.id);
    const invalidate = useThree(s => s.invalidate);
    const regular = useRef<T.Group>(null), mirrored = useRef<T.Group>(null);
    const [delta] = useState(createRigPose);
    const ref = useCallback((g: T.Group | null) => {
        if (selected && admin && gizmoEnabled) setTarget(g ? { id: node.id, kind: 'null', group: g } : null);
    }, [selected, setTarget, node.id, admin, gizmoEnabled]);
    const branch = tree.get(node.id);
    useLayoutEffect(() => { invalidate(); }, [controls, invalidate]);
    useFrame(() => {
        const g = regular.current;
        if (!g) return;
        const { pos, rot, visible } = readRigPose(controls, useStore.getState().rigValues, delta);
        g.position.fromArray(pos);
        g.rotation.set(...rot);
        g.visible = visible;
        const mirror = mirrored.current;
        if (mirror) {
            mirror.position.set(-pos[0], -pos[1], -pos[2]);
            mirror.rotation.set(-rot[0], -rot[1], -rot[2]);
            mirror.visible = visible;
        }
    }, -2);

    return (
        <group ref={ref} position={node.pos} rotation={node.rot}>
            {admin && <NullMarker node={node} isSelected={selected} gizmoEnabled={gizmoEnabled}
                setSelectedNull={setSelectedNull} />}
            <group ref={regular}>
                {branch?.children.map(child => <Pivot key={child.id} node={child} context={context} />)}
                {branch && models(branch.regular, context)}
            </group>
            {!!branch?.mirrored.length && <group ref={mirrored}>{models(branch.mirrored, context)}</group>}
        </group>
    );
}

// TransformControls live at the scene root. Their target is the committed
// group, including when a model loads late or is remounted by lite mode.
export const StageModels = memo(function StageModels({ envMap, models: registry, plotting, rendererFor }: {
    envMap: T.CubeTexture | null; models: Map<string, T.Group>; plotting?: boolean; rendererFor: typeof pickRenderer;
}) {
    const objects = useStore(s => s.stageObjects);
    const nulls = useStore(s => s.nulls);
    const lite = useStore(s => s.liteMode);
    const keep = useStore(s => s.liteModeKeepIds);
    const admin = useStore(s => s.mode === 'admin') && !plotting;
    const gizmoEnabled = useStore(s => s.gizmoEnabled);
    const transform = useStore(s => s.transformMode);
    const graph = useMemo(() => renderTree(objects, nulls, lite, keep), [objects, nulls, lite, keep]);
    const { tree } = graph;
    const root = tree.get(null)!;
    const [target, setTarget] = useState<Selection | null>(null);
    const context = { ...graph, registry, envMap, setTarget, gizmoEnabled, admin, plotting, rendererFor };
    const pivot = target?.kind === 'null';
    const mode = pivot && transform === 'scale' ? 'translate' : transform;
    function commit() {
        if (!target) return;
        const { id, group } = target;
        const st = useStore.getState();
        if (pivot && st.selectedNullId === id) {
            const { position: p, rotation: r } = group;
            st.updateNull(id, mode === 'translate' ? { pos: [p.x, p.y, p.z] } : { rot: [r.x, r.y, r.z] });
        } else if (!pivot && st.selectedObjectId === id) {
            for (const b of tree.values()) {
                const item = graph.local.get(id) ?? b.regular.find(p => p.object.id === id) ?? b.mirrored.find(p => p.object.id === id);
                if (!item?.object.instances[0]) continue;
                const base = gizmoBase(item.object.instances[0], instanceBase(item, 0), rigSets(st.rigs, item, 0),
                    st.rigValues, group, mode);
                st.updateObjectTransform(id, base.pos, base.rot, base.scale);
                break;
            }
        }
    }
    return (
        <>
            {root.children.map(node => <Pivot key={node.id} node={node} context={context} />)}
            {models(root.regular, context)}
            {objects.some(o=>o.model_path.startsWith('__kit__:')) && <KitContacts objects={objects} registry={registry}/>}
            {admin && gizmoEnabled && target && <TransformControls object={target.group} mode={mode}
                translationSnap={pivot ? null : graph.local.has(target.id) || objects.some(o => o.id === target.id && o.model_path.startsWith('__kit__:')) ? 0.05 : 1} rotationSnap={Math.PI / 180} scaleSnap={0.1}
                onObjectChange={commit} />}
        </>
    );
});
