import type { ThreeEvent } from '@react-three/fiber';
import { attachProbe } from '@/lib/probe-material';
import { useLedReceiver } from './LedFieldProvider';
import { StageObject, useStore } from '@/store/useStore';
import * as THREE from 'three';
import { createMaterial, createPerfectMaterial } from '@/lib/materials';
import { useMemo, useEffect, forwardRef } from 'react';
/**
 * Renders a box primitive (model_path === '__box__').
 * Scale = [width, height, depth] in metres.
 */
export const BoxPrimitiveRenderer = forwardRef<THREE.Group, {
    object: StageObject;
    onClick?: (e: ThreeEvent<MouseEvent>) => void;
    envMap?: THREE.CubeTexture | THREE.Texture | null;
}>(({ object, onClick, envMap }, forwardedRef) => {
    const renderMode = useStore((state) => state.renderMode);
    const perfectRenderEnabled = useStore((state) => state.perfectRenderEnabled);

    // Material
    const material = useMemo(() => {
        switch (renderMode) {
            case 'wireframe':
                return new THREE.MeshBasicMaterial({
                    color: '#00ffff',
                    wireframe: true,
                    side: THREE.DoubleSide,
                });
            case 'clay':
                return new THREE.MeshStandardMaterial({
                    color: '#cccccc',
                    roughness: 0.8,
                    metalness: 0.0,
                    side: THREE.DoubleSide,
                });
            case 'beauty':
            default:
                return perfectRenderEnabled
                    ? createPerfectMaterial(object.material_id)
                    : createMaterial(object.material_id);
        }
    }, [renderMode, object.material_id, perfectRenderEnabled]);
    useLedReceiver(!!object.receiveLed && renderMode === 'beauty', material, object.ledResponse);
    useEffect(() => () => material.dispose(), [material]);

    // Apply envMap for reflections
    useEffect(() => {
        if (!material || !envMap || !perfectRenderEnabled) return;
        if (renderMode !== 'beauty') return;

        return attachProbe(material, envMap, 1.5);
    }, [material, envMap, perfectRenderEnabled, renderMode]);

    return (
        <group ref={forwardedRef} onClick={onClick}>
            <mesh
                castShadow={perfectRenderEnabled}
                receiveShadow={perfectRenderEnabled}
            >
                {/* Unit box — actual size comes from group scale */}
                <boxGeometry args={[1, 1, 1]} />
                <primitive object={material} attach="material" />
            </mesh>
        </group>
    );
});

BoxPrimitiveRenderer.displayName = 'BoxPrimitiveRenderer';
