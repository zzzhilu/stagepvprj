import { StageObject, useStore } from '@/store/useStore';
import * as THREE from 'three';
import { useMemo, useEffect, forwardRef } from 'react';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attachProbe } from '@/lib/probe-material';
import { useFrame, type ThreeEvent } from '@react-three/fiber';


// ═══════════════════════════════════════════════════════════════
// Projection Screen Renderer (投影紗)
// - PlaneGeometry with pivot at bottom edge (for roll-up/down via scaleY)
// - Transparent frosted material with animated vertical noise
// - Custom shader using onBeforeCompile for performance
// ═══════════════════════════════════════════════════════════════

const vertexShaderPreamble = /* glsl */ `
    uniform float uTime;
    uniform float uNoiseStrength;
    uniform float uCurvature;
    varying vec2 vScreenUv;
`;

const vertexShaderMain = /* glsl */ `
    vScreenUv = uv;

    // Horizontal wave displacement (strong)
    float wave1 = sin(position.x * 3.0 + uTime * 1.0) * 0.008;
    float wave2 = sin(position.x * 7.0 - uTime * 1.5) * 0.004;
    float wave3 = sin(position.x * 12.0 + uTime * 0.8) * 0.003;
    vec3 displacedPos = position;
    displacedPos.z += (wave1 + wave2 + wave3) * uNoiseStrength;

    // Arc curvature: parabolic bend along X axis
    // position.x is in [-0.5, 0.5] for unit plane
    // Parabola: z += curvature * (x^2 - 0.25) so center stays at z=0, edges bend
    float nx = position.x; // already -0.5..0.5
    displacedPos.z += uCurvature * (nx * nx - 0.25) * 4.0;
`;

// ── Fragment Shader Injection ──
// Adds frosted noise pattern and subtle vertical grain
const fragmentShaderPreamble = /* glsl */ `
    uniform float uTime;
    varying vec2 vScreenUv;

    // Simple hash for noise
    float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    // Smooth noise
    float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);

        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));

        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    // Fractal noise
    float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p *= 2.0;
            a *= 0.5;
        }
        return v;
    }
`;

const fragmentShaderMain = /* glsl */ `
    // Slow-moving horizontal grain (projection screen texture)
    vec2 noiseCoord = vScreenUv * vec2(40.0, 2.0) + vec2(uTime * 0.15, 0.0);
    float grain = fbm(noiseCoord) * 0.25;

    // Horizontal scan lines (subtle vertical stripes)
    float scanLine = sin(vScreenUv.x * 200.0 + uTime * 0.5) * 0.015 + 0.985;

    // Apply frosted noise to diffuse color
    gl_FragColor.rgb = gl_FragColor.rgb * scanLine + grain * 0.5;
`;


/**
 * Creates the frosted transparent material for the projection screen.
 * Uses MeshPhysicalMaterial with onBeforeCompile for animated shader effects.
 */
function createProjectionScreenMaterial() {
    const clock = new THREE.Uniform(0);
    const curve = new THREE.Uniform(0);
    const material = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xdde4ec),       // Slightly cool white
        roughness: 0.85,                         // Strong frosted surface
        metalness: 0.0,
        transparent: true,
        opacity: 0.35,                           // Base transparency
        transmission: 0.4,                       // Light passes through
        thickness: 0.05,                         // Very thin
        ior: 1.1,                                // Subtle refraction
        side: THREE.FrontSide,                   // Geometry includes the back surface.
        depthWrite: false,                       // Proper transparency blending
        envMapIntensity: 0.3,
    });

    // Inject custom uniforms & shader chunks
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = clock;
        shader.uniforms.uNoiseStrength = { value: 1.0 };
        shader.uniforms.uCurvature = curve;

        // Vertex shader
        shader.vertexShader = vertexShaderPreamble + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>\n${vertexShaderMain}\ntransformed = displacedPos;`
        );

        // Fragment shader
        shader.fragmentShader = fragmentShaderPreamble + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <dithering_fragment>',
            `${fragmentShaderMain}\n#include <dithering_fragment>`
        );

    };

    return Object.assign(material, {
        updateScreen(time: number, curvature: number) {
            clock.value = time;
            curve.value = curvature;
        },
    });
}

// A frosted scrim should remain visible from backstage. Two sets of outward
// faces in one mesh avoid WebKit's double-sided transmission feedback pass.
function screenGeometry() {
    const front = new THREE.PlaneGeometry(1, 1, 32, 24);
    const back = front.clone().rotateY(Math.PI);
    const mesh = mergeGeometries([front, back]);
    front.dispose();
    back.dispose();
    return mesh;
}

/**
 * Renders a projection screen (model_path === '__projection_screen__').
 * Scale = [width, height, 1] — thickness is ignored, it's a flat plane.
 * Pivot is at the TOP edge so scaleY unfolds downward (like a real projector screen).
 */
export const ProjectionScreenRenderer = forwardRef<THREE.Group, {
    object: StageObject;
    onClick?: (e: ThreeEvent<MouseEvent>) => void;
    envMap?: THREE.CubeTexture | THREE.Texture | null;
}>(({ object, onClick, envMap }, forwardedRef) => {
    const renderMode = useStore((state) => state.renderMode);
    const perfectRenderEnabled = useStore((state) => state.perfectRenderEnabled);

    // ═══ Base Material — projection screen shader or fallback ═══
    const material = useMemo(() => {
        switch (renderMode) {
            case 'wireframe':
                return new THREE.MeshBasicMaterial({
                    color: '#88ccff',
                    wireframe: true,
                    side: THREE.DoubleSide,
                });
            case 'clay':
                return new THREE.MeshStandardMaterial({
                    color: '#ddeeff',
                    roughness: 0.9,
                    metalness: 0.0,
                    transparent: true,
                    opacity: 0.4,
                    side: THREE.DoubleSide,
                });
            case 'beauty':
            default:
                return createProjectionScreenMaterial();
        }
    }, [renderMode]);

    const screen = useMemo(() => screenGeometry(), []);
    useEffect(() => () => screen.dispose(), [screen]);
    useEffect(() => () => material.dispose(), [material]);

    useFrame((state) => {
        // Shader time + curvature update
        if ('updateScreen' in material && typeof material.updateScreen === 'function') material.updateScreen(state.clock.elapsedTime, object.curvature ?? 0);
    });

    // Apply envMap
    useEffect(() => {
        if (!material || !envMap || !perfectRenderEnabled) return;
        if (renderMode !== 'beauty') return;

        return attachProbe(material, envMap, .3);
    }, [material, envMap, perfectRenderEnabled, renderMode]);

    return (
        <group ref={forwardedRef} onClick={onClick}>
            {/* A unit plane hangs from its top edge. The shared pose supplies scale. */}
            <mesh position={[0, -0.5, 0]} castShadow={perfectRenderEnabled} receiveShadow={perfectRenderEnabled}>
                <primitive object={screen} attach="geometry" />
                <primitive object={material} attach="material" />
            </mesh>
        </group>
    );
});

ProjectionScreenRenderer.displayName = 'ProjectionScreenRenderer';
