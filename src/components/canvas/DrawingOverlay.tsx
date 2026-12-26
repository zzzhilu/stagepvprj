import { DoubleSide } from 'three';
import { useStore } from '@/store/useStore';
import { useStageImage } from '@/lib/stage-image';
import { registerPlan } from '@/lib/design/plan';

// A transient drafting aid. It has no picking surface, shadow, light emission,
// reflection or Cue entry. GLB floor_plan models keep their original UV path.
export function DrawingOverlay() {
    const reference = useStore(s => s.floorReference);
    const texture = useStageImage(reference?.url ?? null);
    if (!reference || !texture) return null;
    const { plan } = reference;
    const { center, yaw, width, depth } = registerPlan(plan);
    return (
        <group position={[center[0], plan.y + .008, center[1]]} rotation={[0,yaw,0]}>
            {/* Stage images use flipY=false. +90° maps the first row to -Z. */}
            <mesh name="StagePV / Floor reference" rotation={[Math.PI/2,0,0]} raycast={() => null} renderOrder={100}>
                <planeGeometry args={[width,depth]} />
                <meshBasicMaterial map={texture} toneMapped={false} transparent opacity={plan.opacity}
                    side={DoubleSide} depthTest={!reference.through} depthWrite={false} polygonOffset polygonOffsetFactor={-1} />
            </mesh>
        </group>
    );
}
