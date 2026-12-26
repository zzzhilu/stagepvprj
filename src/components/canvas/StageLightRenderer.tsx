'use client';

import { useStore, StageLight } from '@/store/useStore';
import { useRef, useEffect, useMemo, useState } from 'react';
import { TransformControls } from '@react-three/drei';
import { lightPosition, followLight } from '@/lib/stage-links';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

// Initialize RectAreaLight uniforms once
let rectAreaInitialized = false;
function ensureRectAreaInit() {
    if (!rectAreaInitialized) {
        RectAreaLightUniformsLib.init();
        rectAreaInitialized = true;
    }
}

// --- Volumetric SpotLight Cone ---
// Adapted from threex.volumetricspotlight by Jerome Etienne.
// Uses a real 3D CylinderGeometry (tapered) with a shader that makes surfaces
// facing the camera bright and edges transparent (normal-based angle intensity).
// This creates a convincing volumetric light cone from all viewing angles.

const VOL_VERTEX = `
    varying vec3 vNormal;
    varying vec3 vWorldPosition;

    void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const VOL_FRAGMENT = `
    varying vec3 vNormal;
    varying vec3 vWorldPosition;

    uniform vec3 lightColor;
    uniform vec3 spotPosition;
    uniform float attenuation;
    uniform float anglePower;

    void main() {
        // Distance attenuation: fade out further from the light source
        float intensity = distance(vWorldPosition, spotPosition) / attenuation;
        intensity = 1.0 - clamp(intensity, 0.0, 1.0);

        // Angle-based intensity using surface normal
        // Surfaces facing the camera are bright, edges facing away are transparent
        float angleIntensity = pow(abs(normalize(vNormal).z), anglePower);
        intensity *= angleIntensity;

        gl_FragColor = vec4(lightColor, intensity);
    }
`;

function VolumetricCone({ color, angle, distance, intensity }: {
    color: string;
    angle: number;
    distance: number;
    intensity: number;
}) {
    const meshRef = useRef<THREE.Mesh>(null);
    const materialRef = useRef<THREE.ShaderMaterial>(null);

    const coneLength = Math.min(distance * 0.5, 15);
    // Bottom radius based on angle and length
    const radiusBottom = Math.tan(angle) * coneLength;
    const radiusTop = 0.08; // small opening at light source

    // Create geometry: tapered cylinder extending along -Y from origin
    const geometry = useMemo(() => {
        const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, coneLength, 48, 1, true);
        // Translate so narrow end (light source) is at origin, cone extends -Y
        geo.translate(0, -coneLength / 2, 0);
        return geo;
    }, [radiusTop, radiusBottom, coneLength]);

    const shaderData = useMemo(() => ({
        uniforms: {
            lightColor: { value: new THREE.Color() },
            spotPosition: { value: new THREE.Vector3(0, 0, 0) },
            attenuation: { value: 1 },
            anglePower: { value: 3.0 },
        },
        vertexShader: VOL_VERTEX,
        fragmentShader: VOL_FRAGMENT,
    }), []);

    // Update uniforms reactively
    useEffect(() => {
        if (materialRef.current) {
            materialRef.current.uniforms.lightColor.value.set(color);
            // Tighter attenuation: smaller = faster falloff
            materialRef.current.uniforms.attenuation.value = Math.max(.01, coneLength * Math.min(1, 0.2 + intensity * 0.04));
            // Higher anglePower = tighter edges
            materialRef.current.uniforms.anglePower.value = Math.max(2.0, 5.0 - intensity * 0.2);
        }
    }, [color, intensity, coneLength]);

    // Keep spotPosition synced with world position each frame
    useFrame(() => {
        if (meshRef.current && materialRef.current) {
            meshRef.current.getWorldPosition(materialRef.current.uniforms.spotPosition.value);
        }
    });

    return (
        <mesh ref={meshRef} geometry={geometry}>
            <shaderMaterial
                ref={materialRef}
                args={[shaderData]}
                transparent
                depthWrite={false}
                side={THREE.DoubleSide}
            />
        </mesh>
    );
}

// --- Light Type Renderers ---

type LightProps = { light: StageLight; isSelected: boolean; onClick?: () => void };

function SpotLightHelper({ light, isSelected, onClick }: LightProps) {
    const spotLightRef = useRef<THREE.SpotLight>(null);
    const targetObjRef = useRef<THREE.Object3D>(null);

    // Update spotlight target
    useEffect(() => {
        if (spotLightRef.current && targetObjRef.current) {
            spotLightRef.current.target = targetObjRef.current;
        }
    }, []);

    return (
        <>
            {onClick && (
                <mesh onClick={(e) => { e.stopPropagation(); onClick(); }}>
                    <coneGeometry args={[0.25, 0.5, 8]} />
                    <meshBasicMaterial
                        color={light.color}
                        transparent
                        opacity={isSelected ? 0.9 : 0.5}
                        wireframe={!isSelected}
                    />
                </mesh>
            )}
            {/* Emissive bulb */}
            <mesh position={[0, 0.12, 0]}>
                <sphereGeometry args={[0.08, 8, 8]} />
                <meshBasicMaterial color={light.color} />
            </mesh>

            {/* Fake Tyndall volumetric cone */}
            {light.enabled && light.intensity > 0 && (
                <VolumetricCone
                    color={light.color}
                    angle={light.angle ?? 0.5}
                    distance={light.distance ?? 30}
                    intensity={light.intensity}
                />
            )}

            {/* Actual spotlight */}
            <spotLight
                ref={spotLightRef}
                position={[0, 0, 0]}
                angle={light.angle ?? 0.6}
                penumbra={light.penumbra ?? 0.8}
                intensity={light.intensity}
                distance={light.distance ?? 30}
                color={light.color}
                castShadow={light.castShadow}
                shadow-mapSize-width={light.castShadow ? 2048 : 512}
                shadow-mapSize-height={light.castShadow ? 2048 : 512}
                shadow-bias={-0.0001}
            />
            {/* Target object in local -Y direction (below this group = where light points) */}
            <object3D ref={targetObjRef} position={[0, -(light.distance ?? 30), 0]} />
        </>
    );
}

function PointLightHelper({ light, isSelected, onClick }: LightProps) {
    return (
        <>
            {onClick && <>
                {/* Visible sphere indicator */}
                <mesh onClick={(e) => { e.stopPropagation(); onClick(); }}>
                    <sphereGeometry args={[0.2, 12, 12]} />
                    <meshBasicMaterial
                        color={light.color}
                        transparent
                        opacity={isSelected ? 0.9 : 0.5}
                        wireframe={!isSelected}
                    />
                </mesh>
                {/* Glow ring */}
                <mesh>
                    <ringGeometry args={[0.25, 0.35, 16]} />
                    <meshBasicMaterial color={light.color} transparent opacity={0.3} side={THREE.DoubleSide} />
                </mesh>
            </>}
            <pointLight
                intensity={light.intensity}
                distance={light.distance ?? 20}
                color={light.color}
                castShadow={light.castShadow}
                shadow-mapSize-width={light.castShadow ? 1024 : 256}
                shadow-mapSize-height={light.castShadow ? 1024 : 256}
            />
        </>
    );
}

function RectAreaLightHelper({ light, isSelected, onClick }: LightProps) {
    const w = light.width ?? 2;
    const h = light.height ?? 2;

    useEffect(() => { ensureRectAreaInit(); }, []);

    return (
        <>
            {onClick && <>
                <mesh onClick={(e) => { e.stopPropagation(); onClick(); }}>
                    <planeGeometry args={[w, h]} />
                    <meshBasicMaterial color={light.color} transparent opacity={isSelected ? 0.6 : 0.3} side={THREE.DoubleSide} />
                </mesh>
                <lineSegments>
                    <edgesGeometry args={[new THREE.PlaneGeometry(w, h)]} />
                    <lineBasicMaterial color={light.color} transparent opacity={0.8} />
                </lineSegments>
            </>}
            <rectAreaLight width={w} height={h} intensity={light.intensity} color={light.color} />
        </>
    );
}

function StripLightHelper({ light, isSelected, onClick }: LightProps) {
    const w = light.width ?? 3;
    const h = 0.1;

    useEffect(() => { ensureRectAreaInit(); }, []);

    return (
        <>
            <mesh onClick={onClick ? (e) => { e.stopPropagation(); onClick(); } : undefined}>
                <boxGeometry args={[w, h, 0.05]} />
                <meshBasicMaterial color={light.color} transparent opacity={onClick && isSelected ? 0.8 : 0.4} />
            </mesh>

            <rectAreaLight width={w} height={h} intensity={light.intensity} color={light.color} />
        </>
    );
}

// --- Single light wrapper ---

type Targets = { models: Map<string, THREE.Group> };

function StageLightInstance({ light, models }: Targets & { light: StageLight }) {
    const [target, setTarget] = useState<THREE.Group | null>(null);
    const [origin] = useState(() => new THREE.Vector3());
    const admin = useStore(s => s.mode === 'admin' && s.gizmoEnabled && !s.isRecordingMode);
    const isSelected = useStore(s => s.selectedLightId === light.id);
    const mode = useStore(s => s.transformMode === 'rotate' ? 'rotate' : 'translate');
    const select = () => useStore.getState().setSelectedLight(light.id);

    // Read the rendered pose after the Null and object rigs, including eased
    // movement and mirrored parents. No frame-by-frame store updates.
    useFrame(() => {
        if (!target) return;
        const parent = light.parentId ? models.get(light.parentId) : undefined;
        followLight(target, light, parent, origin);
    }, -1.5);

    function commit() {
        if (!target) return;
        const r = target.rotation;
        useStore.getState().updateStageLight(light.id, mode === 'rotate'
            ? { rotation: [r.x, r.y, r.z] }
            : { position: lightPosition(target.position.toArray(), origin, -1) });
    }

    // Keep practical strip lights and beams, but never draw pick targets over a client camera.
    const props = { light, isSelected, onClick: admin ? select : undefined };
    return (
        <>
            <group ref={setTarget} position={light.position} rotation={light.rotation}>
                {light.type === 'spot' && <SpotLightHelper {...props} />}
                {light.type === 'point' && <PointLightHelper {...props} />}
                {light.type === 'rect' && <RectAreaLightHelper {...props} />}
                {light.type === 'strip' && <StripLightHelper {...props} />}
            </group>
            {admin && isSelected && target && <TransformControls object={target} mode={mode}
                translationSnap={0.5} rotationSnap={Math.PI / 36} onObjectChange={commit} />}
        </>
    );
}

export function StageLightRenderer({ models }: Targets) {
    const perfect = useStore(s => s.perfectRenderEnabled);
    const lights = useStore(s => s.stageLights);
    if (!perfect) return null;
    return lights.map(light => light.enabled ? <StageLightInstance key={light.id} models={models} light={light} /> : null);
}
