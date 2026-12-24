import type { Material, MeshStandardMaterial, Texture } from 'three';

// Scene owns the cube target. A receiver must stop sampling it before the
// render target disappears, including when the last panel is removed.
export function attachProbe(material: Material, map: Texture, intensity: number) {
    const mat = material as MeshStandardMaterial;
    if (!mat.isMeshStandardMaterial) return;
    const previous = mat.envMap;
    const strength = mat.envMapIntensity;
    mat.envMap = map;
    mat.envMapIntensity = intensity;
    mat.needsUpdate = true;
    return () => {
        if (mat.envMap !== map) return;
        mat.envMap = previous;
        mat.envMapIntensity = strength;
        mat.needsUpdate = true;
    };
}
