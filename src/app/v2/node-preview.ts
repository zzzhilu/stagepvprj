import * as T from 'three/webgpu';
import {
    abs,
    attribute,
    min,
    cameraPosition,
    positionLocal,
    reflect,
    int,
    float,
    max,
    mix,
    normalWorld,
    output as linearOutput,
    positionWorld,
    sin,
    step,
    smoothstep,
    texture,
    uniform,
    uv,
    vec2,
    vec3,
    workingToColorSpace,
} from 'three/tsl';
import { finishAtlas, skinLayer } from '@/lib/procedural/finishes';
import { DEFAULT_SPILL } from '@/lib/stage-lighting';

export async function nodePreview(mobile: boolean, webkit: boolean, useGL: boolean, signal: AbortSignal) {
    const renderer = new T.WebGPURenderer({ antialias: !mobile, forceWebGL: useGL });
    await renderer.init();
    if (signal.aborted) {
        renderer.dispose();
        return;
    }
    const gpu = 'isWebGPUBackend' in renderer.backend;
    if (webkit && !gpu && !useGL) {
        // An advertised WebGPU adapter can be denied. Let the page retry
        // with the native WebGL renderer before attaching the scene.
        renderer.dispose();
        throw new Error('Retry with the native WebGL renderer');
    }
    const canvas = renderer.domElement;
    // WebGL 2 doesn't require renderable RGBA16F. The default output pass
    // otherwise leaves an incomplete framebuffer on restricted devices.
    const gl = gpu ? null : canvas.getContext('webgl2');
    const directSRGB =
        gl && !gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float');
    if (directSRGB) renderer.outputColorSpace = T.LinearSRGBColorSpace;
    const clock = uniform(0),
        power = uniform(DEFAULT_SPILL),
        screenOn = uniform(1),
        propPower = uniform(1);
    const center = uniform(new T.Vector3()),
        width = uniform(18);
    const placeholder = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    placeholder.needsUpdate = true;
    placeholder.colorSpace = T.SRGBColorSpace;
    const sample = texture(placeholder as T.Texture);
    const custom = uniform(0);
    function readSignal(coords: T.Node) {
        const pixel = sample.sample(coords);
        return pixel.rgb.mul(pixel.a);
    }

    // Reduce the whole media height once per new source frame. One filtered
    // lookup now drives a surface pixel, even for high-resolution video.
    // Square-root encoding keeps near-black variation on RGBA8-only devices.
    const zones = new T.RenderTarget(16, 1, { depthBuffer: false, stencilBuffer: false });
    const reduce = new T.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, toneMapped: false });
    let sum: T.Node = vec3(0);
    for (let i = 0; i < 16; i++) {
        const offset = (i % 2 ? 1 : -1) / 64;
        sum = sum.add(readSignal(vec2(uv().x.add(offset), (i + 0.5) / 16)));
    }
    reduce.colorNode = sum.div(16).sqrt();
    const reduceQuad = new T.QuadMesh(reduce);

    // The LED wall and spill share the same inputs in WGSL and GLSL.
    function pattern(p: ReturnType<typeof uv> | ReturnType<typeof vec2> | ReturnType<typeof vec2>['xy']) {
        const x = p.x,
            y = p.y;
        const wave = sin(x.mul(7).add(clock))
            .mul(0.18)
            .add(sin(x.mul(13).sub(clock)).mul(0.06))
            .add(0.48);
        const d = abs(y.sub(wave));
        const gradient = mix(
            vec3(0.015, 0.18, 1),
            vec3(1, 0.045, 0.19),
            smoothstep(0.18, 0.82, x.add(sin(clock).mul(0.2))),
        );
        const stripes = sin(d.mul(110).sub(clock.mul(4)))
            .mul(0.5)
            .add(0.5)
            .pow(6);
        return gradient
            .mul(
                float(0.035)
                    .add(float(0.045).div(d.add(0.045)))
                    .add(stripes.mul(0.32)),
            )
            .add(vec3(1, 0.65, 0.4).mul(float(1).sub(smoothstep(0.0, 0.028, d))));
    }
    const screenMat = new T.MeshBasicNodeMaterial({ side: T.DoubleSide });

    screenMat.colorNode = mix(pattern(uv()), readSignal(uv()), custom).mul(screenOn);
    const caseCenter = uniform(new T.Vector3());
    const endProp = surface(0x555866, true);
    const body = new T.MeshStandardNodeMaterial({ color: 0x16181c, roughness: 0.72 });
    function surface(color: number, isProp = false, hasDeck = false, inRound = false) {
        const mat = new T.MeshStandardNodeMaterial({ color, roughness: 0.78, side: T.DoubleSide });
        const coords = attribute('finishUV', 'vec3');
        const pbr = texture(finishAtlas(), coords.xy).depth(coords.z.add(0.5).floor().toInt());
        if (!isProp) {
            mat.colorNode = attribute('finishTint', 'vec4').rgb.mul(pbr.r);
            mat.roughnessNode = pbr.g;
            mat.metalnessNode = pbr.b;
        } else {
            // Touring flight case: edge extrusions, lid, corners and recessed hardware.
            const face = abs(uv().sub(0.5));
            const rim = smoothstep(0.469, 0.478, max(face.x, face.y));
            const corner = smoothstep(0.424, 0.431, min(face.x, face.y));
            const lid = float(1).sub(smoothstep(0.023, 0.031, abs(positionLocal.y.sub(0.34))));
            const latch = float(1).sub(
                smoothstep(
                    0.034,
                    0.041,
                    max(abs(face.x.sub(0.31)), abs(positionLocal.y.sub(0.34)).mul(0.32)),
                ),
            );
            const handle = max(face.x.mul(0.63), abs(positionLocal.y.add(0.04)));
            const bezel = float(1).sub(smoothstep(0.106, 0.116, handle));
            const recess = float(1).sub(smoothstep(0.087, 0.096, handle));
            const grip = float(1).sub(
                smoothstep(0.013, 0.021, max(face.x.mul(0.14), abs(positionLocal.y.add(0.04)))),
            );
            const hardware = max(max(rim, corner), max(max(lid, latch), bezel.sub(recess).add(grip)));
            const grain = texture(finishAtlas(), uv().mul(3)).depth(int(skinLayer('shell'))).r;
            mat.colorNode = mix(
                vec3(0.027, 0.031, 0.042)
                    .mul(grain)
                    .mul(float(1).sub(recess.mul(0.85))),
                vec3(0.32, 0.35, 0.4)
                    .mul(grain)
                    .mul(float(1).add(corner.mul(0.55)).add(latch.mul(0.4))),
                hardware,
            );
            mat.roughnessNode = mix(0.84, 0.36, hardware);
            mat.metalnessNode = hardware.mul(0.55);
        }
        // A dim, cool reflection of the service lights on the metal only.
        // Its narrow horizontal band moves over the bars as the eye moves.
        const eye = positionWorld.sub(cameraPosition).normalize();
        const reflectedY = reflect(eye, normalWorld).y;
        const grazing = float(1).sub(abs(eye.dot(normalWorld)));
        const strip = float(1).sub(smoothstep(0.025, 0.25, abs(reflectedY.sub(0.26))));
        const metal = smoothstep(0.26, 0.66, mat.metalnessNode!);
        const ambientSpecular = vec3(0.021, 0.028, 0.038)
            .mul(metal)
            .mul(float(1).sub(mat.roughnessNode!))
            .mul(grazing.mul(0.45).add(strip.mul(1.55)).add(0.21));

        // In the round, blend adjacent faces across the corner. A hard
        // dominant-axis choice leaves coloured diagonal seams on the deck.
        // The reflected image still intersects one physical face at a time.
        const world = center.sub(positionWorld);
        const sx = step(world.x, 0).mul(2).sub(1);
        const sz = step(world.z, 0).mul(2).sub(1);
        const side = step(abs(world.z), abs(world.x));
        const nx = side.mul(sx);
        const nz = float(1).sub(side).mul(sz);
        const fold = (x: T.Node, z: T.Node) =>
            vec3(
                world.x.mul(z).sub(world.z.mul(x)),
                world.y,
                world.x.mul(x).add(world.z.mul(z)).add(width.mul(0.5)),
            );
        const diff = inRound ? fold(nx, nz) : world;
        function spill(delta: T.Node, x: T.Node, z: T.Node) {
            const local = delta.x.negate().div(width).add(0.5).clamp(0.06, 0.94);
            const ray = vec3(delta.x.add(local.sub(0.5).mul(width)), delta.y, delta.z);
            const falloff = float(1).div(ray.dot(ray).div(width.mul(width).mul(0.24)).add(1));
            const direction = ray.normalize();
            const worldRay = inRound
                ? vec3(
                      direction.x.mul(z).add(direction.z.mul(x)),
                      direction.y,
                      direction.z.mul(z).sub(direction.x.mul(x)),
                  )
                : direction;
            const incidence = max(0, normalWorld.dot(worldRay)).mul(0.88).add(0.12);
            const zone = texture(zones.texture, vec2(local, 0.5)).rgb;
            const soft = mix(
                vec3(0.015, 0.18, 1),
                vec3(1, 0.045, 0.19),
                smoothstep(0.18, 0.82, local.add(sin(clock).mul(0.2))),
            );
            const tint = mix(soft.mul(0.32), zone.mul(zone), custom);
            const forward = smoothstep(-0.1, 0.18, direction.z.negate()).mul(0.98).add(0.02);
            return tint.mul(falloff).mul(incidence).mul(forward);
        }
        const band = max(0.001, min(width.mul(0.55), max(abs(world.x), abs(world.z))));
        const blend = smoothstep(band.negate(), band, abs(world.x).sub(abs(world.z)));
        const light = inRound
            ? mix(spill(fold(float(0), sz), float(0), sz), spill(fold(sx, float(0)), sx, float(0)), blend)
            : spill(world, float(0), float(1));
        const output = power.mul(screenOn);
        mat.emissiveNode = light
            .mul(output)
            .mul(smoothstep(0.3, 1, power).mul(0.55).add(0.45))
            .mul(isProp ? propPower.mul(metal.mul(0.75).add(0.2)) : pbr.a.mul(pbr.r.mul(0.8).add(0.35)))
            .add(ambientSpecular);
        if (!isProp)
            mat.emissiveNode = mat.emissiveNode.add(
                vec3(0.078, 0.05, 0.026).mul(attribute('finishTint', 'vec4').a),
            );
        if (hasDeck) {
            // Intersect the reflected eye ray with the actual LED plane. Only the
            // deck batch samples this approximation, with no second scene pass.
            const eye = positionWorld.sub(cameraPosition);
            const eyeRay = inRound
                ? vec3(eye.x.mul(nz).sub(eye.z.mul(nx)), eye.y, eye.x.mul(nx).add(eye.z.mul(nz)))
                : eye;
            const slope = vec3(eyeRay.x, eyeRay.y.negate(), eyeRay.z);
            const hit = slope.mul(diff.z.div(min(-0.01, slope.z))).sub(diff);
            const screenUV = hit.xy.div(vec2(width, width.mul(0.43))).add(0.5);
            const edge = abs(screenUV.sub(0.5));
            const coverage = float(1).sub(smoothstep(0.455, 0.55, max(edge.x, edge.y)));
            const front = smoothstep(0.1, 1, eyeRay.z.negate()).mul(smoothstep(0, 0.1, diff.z.negate()));
            const mask = coverage
                .mul(front)
                .mul(smoothstep(0.9, 0.98, normalWorld.y))
                .mul(pbr.a);
            const coord = screenUV.clamp(0, 1);
            const reflected = mix(pattern(coord), readSignal(coord), custom);
            const glint = reflected.mul(mask).mul(float(1).sub(pbr.g)).mul(pbr.r).mul(0.36).mul(output);
            const q = abs(positionWorld.xz.sub(caseCenter.xz)).sub(vec2(0.9, 0.75));
            const distance = max(q, vec2(0)).length();
            const contact = smoothstep(0.0, 0.65, distance).mul(0.7).add(0.3);
            mat.colorNode = mat.colorNode!.mul(contact);
            mat.emissiveNode = mat.emissiveNode.add(glint).mul(contact);
        }
        return mat;
    }

    const base = surface(0xffffff),
        deck = surface(0xffffff, false, true);
    // WebGL's TSL builder inserts the video sRGB conversion when compiling
    // the material. Keep separate shader keys for video and image uploads.
    // WebGPU uses native sRGB textures for both and can reuse the pipeline.
    // Keep the original single-wall shader for all existing venues.
    const round = {
        base: surface(0xffffff, false, false, true),
        deck: surface(0xffffff, false, true, true),
        prop: surface(0x555866, true, false, true),
    };
    if (directSRGB) {
        // Encode the opaque stage at the end of each surface shader. A
        // linear 8-bit intermediate would erase the faint metal highlights.
        // Keep the 16-zone lighting data in its original linear space.
        for (const mat of [screenMat, body, endProp, base, deck, ...Object.values(round)]) {
            mat.outputNode = workingToColorSpace(linearOutput, T.SRGBColorSpace);
        }
    }
    const sourceMaterials = [screenMat, reduce, deck, round.deck];
    let usingVideo = false;
    if (!gpu) {
        for (const mat of sourceMaterials) {
            const key = mat.customProgramCacheKey.bind(mat);
            mat.customProgramCacheKey = () => key() + (usingVideo ? '|video' : '|still');
        }
    }
    function setSource(tex: T.Texture) {
        sample.value = tex;
        custom.value = +(tex !== placeholder);
        const video = tex instanceof T.VideoTexture;
        if (!gpu && usingVideo !== video) {
            usingVideo = video;
            for (const mat of sourceMaterials) mat.needsUpdate = true;
        }
    }
    return {
        renderer,
        gpu,
        clock,
        power,
        screenOn,
        propPower,
        center,
        width,
        caseCenter,
        custom,
        placeholder,
        screenMat,
        base,
        deck,
        round,
        endProp,
        body,
        setSource,
        reduceSignal() {
            const target = renderer.getRenderTarget();
            try {
                renderer.setRenderTarget(zones);
                reduceQuad.render(renderer);
            } finally {
                renderer.setRenderTarget(target);
            }
        },
        dispose() {
            zones.dispose();
            reduce.dispose();
            renderer.dispose();
        },
    };
}
