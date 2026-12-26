import { useMemo, useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import * as T from 'three';
import { useStore, type StageObject } from '@/store/useStore';
import { kitId } from '@/lib/stage-kit';
import { kitGeometry, retainGeometry } from '@/lib/procedural/band';
import { TRUSS } from '@/lib/design/truss';
import { trussGeometry } from '@/lib/procedural/truss';
import { applyMaterialOverrides, createMaterial, MATERIAL_LIBRARY } from '@/lib/materials';
import { attachProbe } from '@/lib/probe-material';
import { setPlanarReflection } from '@/lib/planar-reflection';
import { useLedReceiver } from './LedFieldProvider';

export function KitRenderer({ object, envMap }: { object: StageObject; envMap?: T.Texture | null }) {
    const mode = useStore((s) => s.renderMode);
    const perfect = useStore((s) => s.perfectRenderEnabled);
    const invalidate = useThree((s) => s.invalidate);
    const id = kitId(object.model_path) ?? 'stand';
    const truss = object.model_path === TRUSS;
    const [l, h, d] = object.instances[0]?.scale ?? [1, 1, 1];
    const geometry = useMemo(() => truss ? trussGeometry(l, h, d) : kitGeometry(id), [truss, l, h, d, id]);
    const material = useMemo(() => {
        if (mode === 'wireframe') return new T.MeshBasicMaterial({ wireframe: true, color: 0x00ffff });
        if (mode === 'clay') return new T.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.8 });
        const mat = createMaterial(object.material_id);
        mat.side = truss ? T.DoubleSide : T.FrontSide;
        mat.shadowSide = T.BackSide;
        mat.vertexColors = !truss;
        return mat;
    }, [mode, object.material_id, truss]);
    useEffect(() => retainGeometry(geometry), [geometry]);
    useEffect(() => () => material.dispose(), [material]);
    useLedReceiver(mode === 'beauty' && !!object.receiveLed, material, object.ledResponse);
    useEffect(() => {
        if (!(material instanceof T.MeshStandardMaterial) || mode !== 'beauty') return;
        const def = MATERIAL_LIBRARY[object.material_id];
        // Matte grey is the original palette. Other finishes tint the baked colours.
        applyMaterialOverrides(
            material,
            !truss && object.material_id === 'matteGray' ? { ...def, color: '#ffffff' } : def,
            object.materialOverrides
        );
        setPlanarReflection(material, perfect && !!object.planarReflector);
        invalidate();
        if (perfect && envMap)
            return attachProbe(material, envMap, object.materialOverrides?.envMapIntensity ?? 0.8);
    }, [
        object.material_id,
        truss,
        object.materialOverrides,
        material,
        perfect,
        envMap,
        mode,
        object.planarReflector,
        invalidate,
    ]);
    return (
        <mesh
            geometry={geometry}
            dispose={null}
            material={material}
            castShadow={perfect}
            receiveShadow={perfect}
        />
    );
}
