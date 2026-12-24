import { useThree } from '@react-three/fiber';
import { useStore } from '@/store/useStore';
import { useEffect, type RefObject } from 'react';
import type { OrbitControls } from 'three-stdlib';
import { PerspectiveCamera, Vector3 } from 'three';

export function CameraCapture({ controlsRef }: { controlsRef: RefObject<OrbitControls | null> }) {
    const camera = useThree(state => state.camera);
    const pending = useStore(s => s.capturePending);
    useEffect(() => {
        if (!pending) return;
        const state = useStore.getState();
        if (!state.capturePending) return;
        const position = camera.getWorldPosition(new Vector3());
        // Walking disables orbit controls. Preserve where the
        // viewer was looking instead of pointing a saved shot at the origin.
        const target = !state.walkMode && controlsRef.current ? controlsRef.current.target :
            camera.getWorldDirection(new Vector3()).multiplyScalar(3).add(position);
        state.confirmCapture({
            position: position.toArray(),
            target: target.toArray(),
            fov: camera instanceof PerspectiveCamera ? camera.fov : state.fov,
        });
    }, [pending, camera, controlsRef]);

    return null;
}
