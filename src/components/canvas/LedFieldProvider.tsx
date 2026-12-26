import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as T from 'three';
import { LedField } from '@/lib/led-field';
import { useStore } from '@/store/useStore';

const Field = createContext<LedField | null>(null);

export function useLedField() { return useContext(Field); }

export function LedFieldProvider({ children }: { children: ReactNode }) {
    const field = useMemo(() => new LedField(), []);
    const intensity = useStore((s) => s.ledSpillIntensity);
    const invalidate = useThree((s) => s.invalidate);
    useEffect(() => {
        invalidate();
    }, [invalidate, intensity]);
    useEffect(() => () => field.dispose(), [field]);
    useFrame(({ gl }) => field.update(gl, intensity), -1);
    return <Field.Provider value={field}>{children}</Field.Provider>;
}

export function useLedSource(
    map: T.Texture | null,
    ref: React.RefObject<T.Group | null>,
    geometries: T.BufferGeometry[],
    transforms?: { matrix: T.Matrix4 }[] | null,
) {
    const field = useContext(Field);
    const invalidate = useThree((s) => s.invalidate);
    useEffect(() => {
        if (!field || !map || !ref.current) return;
        const bounds = new T.Box3();
        geometries.forEach((geo, i) => {
            if (!geo.boundingBox) geo.computeBoundingBox();
            const b = geo.boundingBox!.clone();
            if (transforms?.[i]) b.applyMatrix4(transforms[i].matrix);
            bounds.union(b);
        });
        const source = { group: ref.current, map, bounds };
        field.sources.add(source);
        invalidate();
        return () => {
            field.sources.delete(source);
            invalidate();
        };
    }, [map, field, ref, geometries, transforms, invalidate]);
}

export function useLedReceiver(on: boolean, material: T.Material | T.Material[] | null, response = 1) {
    const field = useContext(Field);
    const invalidate = useThree((s) => s.invalidate);
    useEffect(() => {
        if (!field || !on || !material || response <= 0) return;
        const release = (Array.isArray(material) ? material : [material])
            .filter((m) => (m as T.MeshStandardMaterial).isMeshStandardMaterial)
            .map((m) => field.bind(m, response));
        invalidate();
        return () => {
            release.forEach((fn) => fn());
            invalidate();
        };
    }, [field, on, material, response, invalidate]);
}
