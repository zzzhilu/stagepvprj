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
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildVenue, disposeVenue } from '@/lib/procedural/build';
import { SeatBank } from '@/lib/procedural/seat-bank';
import { defaultFinish, finishAtlas, skinLayer, type Finish } from '@/lib/procedural/finishes';
import { PROCEDURAL_VENUES } from '@/lib/procedural';
import { ARENA, DOME, concertPlan, concertViews, type ConcertView } from '@/lib/procedural/venues/layouts';
import type { VenueLayout } from '@/lib/procedural/types';
import { isAppleWebKit, isMobileDevice } from '@/lib/device';
import { syncWebKitFrame } from '@/lib/webkit-frame';
import { TMC_DECK, TMC_GRID_BOTTOM } from '@/lib/procedural/venues/tmc-rig';
import { CONCERT_LIGHTS, DEFAULT_SPILL, WORK_LIGHTS } from '@/lib/stage-lighting';

export async function start(host: HTMLElement, signal: AbortSignal, forceWebGL = false) {
    const mobile = isMobileDevice();
    const webkit = isAppleWebKit(navigator.userAgent);
    const useGL = forceWebGL || (webkit && !navigator.gpu);
    const renderer = new T.WebGPURenderer({ antialias: !mobile, forceWebGL: useGL });
    if (webkit && useGL) {
        // Three's WebGPU renderer doesn't forward preserveDrawingBuffer to
        // the GL fallback. Configure that specific canvas before it is used.
        const gl = renderer.domElement.getContext('webgl2', {
            alpha: true, antialias: !mobile, depth: true, stencil: false, preserveDrawingBuffer: true,
        });
        if (!gl || gl.isContextLost()) throw new Error('WebGL 2 unavailable');
    }
    await renderer.init();
    if (signal.aborted) {
        renderer.dispose();
        return;
    }
    const gpu = 'isWebGPUBackend' in renderer.backend;
    if (webkit && !gpu && !useGL) {
        // The browser advertises WebGPU but denied the adapter. Let the
        // page retry in explicit WebGL mode before any scene is attached.
        renderer.dispose();
        throw new Error('Retry with a persistent WebGL buffer');
    }
    const canvas = renderer.domElement;
    // WebGL 2 doesn't require renderable RGBA16F. The default output pass
    // otherwise leaves an incomplete framebuffer on restricted devices.
    const gl = gpu ? null : canvas.getContext('webgl2');
    const directSRGB = gl && !gl.getExtension('EXT_color_buffer_float') &&
        !gl.getExtension('EXT_color_buffer_half_float');
    if (directSRGB) renderer.outputColorSpace = T.LinearSRGBColorSpace;
    host.appendChild(canvas);
    const scene = new T.Scene();
    scene.background = new T.Color(0x000000);
    const camera = new T.PerspectiveCamera(48, 1, 0.08, 180);
    const controls = new OrbitControls(camera, canvas);
    controls.minDistance = 1;
    controls.maxDistance = 70;
    const house = new T.HemisphereLight(0xe3ebff, 0x958797, CONCERT_LIGHTS.ambientIntensity);
    scene.add(house);
    const key = new T.DirectionalLight(0xe0ebff, CONCERT_LIGHTS.directionalIntensity);
    key.position.set(-3, 9, 3);
    scene.add(key);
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
    let zonesDirty = true;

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
    const screen = new T.Mesh(new T.PlaneGeometry(), screenMat);
    const caseCenter = uniform(new T.Vector3());
    const prop = new T.Mesh(new T.BoxGeometry(1.8, 1.3, 1.5), surface(0x555866, true));

    scene.add(screen, prop);
    const endProp = prop.material;
    const chassis = new T.Mesh(
        new T.BoxGeometry(),
        new T.MeshStandardNodeMaterial({ color: 0x16181c, roughness: 0.72 }),
    );
    scene.add(chassis);
    const faces = [screen, screen.clone(), screen.clone(), screen.clone()];
    for (const face of faces.slice(1)) {
        face.visible = false;
        scene.add(face);
    }
    const room = new T.Group();
    scene.add(room);
    let cleanup = () => {};
    let playing = true,
        settle = 0,
        frame = 0,
        last = 0;
    let media: HTMLVideoElement | undefined;
    let release = () => {};
    let generation = 0;
    let videoFrame = 0;
    function onVideoFrame() {
        if (!media || signal.aborted) return;
        zonesDirty = true;
        if (screenOn.value) schedule();
        videoFrame = media.requestVideoFrameCallback(onVideoFrame);
    }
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
                smoothstep(0.034, 0.041, max(abs(face.x.sub(0.31)), abs(positionLocal.y.sub(0.34)).mul(0.32))),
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

    const banks: SeatBank[] = [];
    let views: ConcertView[] | undefined;
    let view = 0,
        large = true,
        tmc = false;
    function setView(id: number) {
        if (!views && id > 4) id = 0;
        view = id;
        if (views) {
            const frame = views[id];
            controls.maxPolarAngle = id === 4 || id === 2 ? Math.PI - 0.025 : Math.PI * 0.51;
            camera.position.set(...frame.eye);
            controls.target.set(...frame.target);
            updateLens();
            controls.update();
            request();
            return;
        }
        // Only upward-looking presets need to orbit below the target.
        controls.maxPolarAngle = id === 4 || (id === 2 && tmc) ? Math.PI - 0.025 : Math.PI * 0.51;
        const span = width.value,
            z = center.value.z;
        const distance = span * (tmc ? 1.55 : 1.32);
        const back = tmc ? 35 : large ? 34 : 16;
        const eye = Math.min(back, z + distance);
        if (id === 0) camera.position.set(0, large ? 5 : 2.95, eye);
        if (id === 1) camera.position.set(-span * 0.64, large ? 6.5 : 3.8, z + span * 1.18);
        if (id === 2) camera.position.set(0, large ? 3.1 : 2.6, z + span * 0.27);
        controls.target.set(0, id === 2 ? (tmc ? 8 : 3) : center.value.y, id === 2 ? 18 : z + 1);
        if (tmc && id === 0) controls.target.y = 7.6;
        if (id === 3) {
            camera.position.set(1.9, 2.8, tmc ? -7 : 1.2);
            controls.target.set(0, tmc ? 1.25 : 1, tmc ? -10 : -2.6);
        }
        if (id === 4) {
            camera.position.set(0, tmc ? 2.2 : 1.8, tmc ? -3.8 : large ? 5 : 2.5);
            controls.target.set(0, tmc ? TMC_GRID_BOTTOM : large ? 13.9 : 6.9, tmc ? -15.5 : -4.5);
        }
        updateLens();
        controls.update();
        request();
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
        for (const mat of [screenMat, chassis.material, endProp, base, deck, ...Object.values(round)]) {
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
        zonesDirty = true;
    }
    function venue(id: string, finish: Finish = defaultFinish(id), keepCamera = false, venueLayout?: VenueLayout) {
        cleanup();
        const def = PROCEDURAL_VENUES.find((v) => v.id === id)!;
        tmc = id === 'tmc';
        large = id !== 'tour-club';
        const plan = concertPlan(id, venueLayout);
        views = plan ? concertViews(id, plan) : undefined;
        const inRound = plan?.id === 'center';
        const depth = plan?.stage[1] ?? 0;
        controls.maxDistance = id === DOME ? 290 : id === ARENA ? 145 : 70;
        camera.far = plan ? 550 : 180;
        width.value = plan ? plan.stage[0] * (inRound ? 0.56 : 0.92) : tmc ? 24 : large ? 19 : 9.6;
        const floor = plan?.stage[2] ?? (tmc ? TMC_DECK : 1);
        center.value.set(
            0,
            inRound ? (id === DOME ? 11.7 : 9.5) : floor + width.value * 0.225,
            plan ? (inRound ? -depth / 2 : 1.65 - depth) : tmc ? -21 : -8.8,
        );
        for (const [i, face] of faces.entries()) {
            face.visible = i === 0 || inRound;
            const angle = (i * Math.PI) / 2;
            const r = inRound ? width.value / 2 : 0;
            face.rotation.y = angle;
            face.position.copy(center.value);
            face.position.x += r * Math.sin(angle);
            face.position.z += r * Math.cos(angle);
            face.scale.set(width.value, width.value * 0.43, 1);
        }
        chassis.visible = !!plan;
        chassis.position.copy(center.value);
        if (!inRound) chassis.position.z -= 0.23;
        chassis.scale.set(width.value - 0.02, width.value * 0.43 + 0.12, inRound ? width.value - 0.02 : 0.43);
        prop.material = inRound ? round.prop : endProp;
        prop.position.set(
            width.value * 0.23,
            floor + 0.65,
            plan ? -depth * (inRound ? 0.115 : 0.26) : tmc ? -10 : -2.2,
        );
        caseCenter.value.copy(prop.position);
        const built = buildVenue(def.spec, finish, {
            venueOverhead: true,
            venuePA: true,
            venueLayout,
            finishUVOnly: true,
        });
        const materials = inRound ? round : { base, deck };
        for (const g of built.groups)
            room.add(new T.Mesh(g.geometry, g.material === 'blackPlastic' ? materials.deck : materials.base));
        for (const s of built.seats) {
            const bank = new SeatBank(s, finish, materials.base);
            banks.push(bank);
            room.add(...bank.meshes);
        }
        cleanup = () => {
            room.clear();
            banks.forEach((bank) => bank.dispose());
            banks.length = 0;
            disposeVenue(built);
        };
        if (!keepCamera) setView(view);
        else request();
        return { seats: built.seatCount, calls: room.children.length };
    }
    function draw(now: number) {
        frame = 0;
        if (signal.aborted || document.hidden) return;
        if (playing) clock.value += Math.min(0.05, (now - last) * 0.001);
        last = now;
        for (const bank of banks) {
            // InstanceNode propagates matrix changes on the following draw.
            // WebKit may also hold the last WebGL frame until the next submission.
            if (bank.update(camera) && !gpu) settle = 2;
        }
        const videoNeedsPolling = playing && media && typeof media.requestVideoFrameCallback !== 'function';
        if (screenOn.value && power.value > 0 && (zonesDirty || videoNeedsPolling)) {
            const target = renderer.getRenderTarget();
            try {
                renderer.setRenderTarget(zones);
                reduceQuad.render(renderer);
                zonesDirty = false;
            } finally {
                renderer.setRenderTarget(target);
            }
        }
        renderer.render(scene, camera);
        const continuous = playing && screenOn.value && (!custom.value || videoNeedsPolling);
        if (continuous || settle > 0) {
            if (settle > 0) settle--;
            schedule();
        }
    }
    function request() {
        settle = Math.max(settle, 1);
        schedule();
    }
    function schedule() {
        if (!frame && !signal.aborted) frame = requestAnimationFrame(draw);
    }
    function updateLens() {
        // Maintain horizontal framing in portrait, including the outer side grids.
        const frame = views?.[view];
        const horizontal = frame?.h ?? (view === 4 ? (tmc ? 0.8 : 1.2) : tmc && view === 0 ? 0.7 : 0.6);
        camera.fov = T.MathUtils.radToDeg(
            2 * Math.atan(Math.max(frame?.v ?? (view === 4 ? 0.5 : 0.445), horizontal / camera.aspect)),
        );
        camera.updateProjectionMatrix();
    }
    function resize() {
        const w = host.clientWidth,
            h = host.clientHeight;
        if (!w || !h) return;
        camera.aspect = w / h;
        updateLens();
        renderer.setPixelRatio(
            Math.min(devicePixelRatio, mobile ? 1.5 : 2, Math.sqrt((mobile ? 1800000 : 4100000) / (w * h))),
        );
        renderer.setSize(w, h);
        request();
    }
    function visibility() {
        if (document.hidden) media?.pause();
        else {
            if (playing) void media?.play().catch(() => {});
            request();
        }
    }
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    function onCameraChange() {
        if ((view === 4 || (view === 2 && (tmc || views))) && camera.position.y < 1.45) {
            camera.position.y = 1.45;
            camera.lookAt(controls.target);
        }
        request();
    }
    controls.addEventListener('change', onCameraChange);
    document.addEventListener('visibilitychange', visibility);
    resize();
    const stopSync = webkit && !gpu ? syncWebKitFrame(canvas, request) : undefined;
    signal.addEventListener(
        'abort',
        () => {
            generation++;
            cancelAnimationFrame(frame);
            stopSync?.();
            observer.disconnect();
            document.removeEventListener('visibilitychange', visibility);
            controls.removeEventListener('change', onCameraChange);
            controls.dispose();
            cleanup();
            release();
            chassis.geometry.dispose();
            chassis.material.dispose();
            screen.geometry.dispose();
            screenMat.dispose();
            prop.geometry.dispose();
            endProp.dispose();
            for (const mat of Object.values(round)) mat.dispose();
            base.dispose();
            deck.dispose();
            zones.dispose();
            reduce.dispose();
            placeholder.dispose();
            renderer.dispose();
            canvas.remove();
        },
        { once: true },
    );
    return {
        backend: gpu ? 'WebGPU' : 'WebGL 2',
        venue,
        setView,
        workLight(on: boolean) {
            const lights = on ? WORK_LIGHTS : CONCERT_LIGHTS;
            house.intensity = lights.ambientIntensity;
            key.intensity = lights.directionalIntensity;
            request();
        },
        blackout(on: boolean) {
            screenOn.value = +!on;
            request();
        },
        light(v: number) {
            power.value = v;
            request();
        },
        receiver(on: boolean) {
            propPower.value = +on;
            request();
        },
        async play(on: boolean) {
            if (on) await media?.play();
            else media?.pause();
            playing = on;
            request();
        },
        async file(file?: File) {
            const token = ++generation;
            if (!file) {
                release();
                release = () => {};
                media = undefined;
                setSource(placeholder);
                request();
                return true;
            }
            const url = URL.createObjectURL(file);
            let video: HTMLVideoElement | undefined, tex: T.Texture | undefined;
            const free = () => {
                tex?.dispose();
                if (video) {
                    if (video === media && videoFrame) {
                        video.cancelVideoFrameCallback(videoFrame);
                        videoFrame = 0;
                    }
                    video.pause();
                    video.removeAttribute('src');
                    video.load();
                }
                URL.revokeObjectURL(url);
            };
            try {
                if (
                    file.type.startsWith('video/') ||
                    (!file.type && /\.(mp4|m4v|mov|webm|ogv)$/i.test(file.name))
                ) {
                    video = document.createElement('video');
                    video.muted = true;
                    video.defaultMuted = true;
                    video.playsInline = true;
                    video.loop = true;
                    video.src = url;
                    await video.play();
                    if (!playing) video.pause();
                    tex = new T.VideoTexture(video);
                    // A paused first frame may never receive a video frame callback.
                    tex.needsUpdate = true;
                } else tex = await new T.TextureLoader().loadAsync(url);
                if (signal.aborted || token !== generation) {
                    free();
                    return false;
                }
                tex.colorSpace = T.SRGBColorSpace;
                release();
                release = free;
                media = video;
                setSource(tex);
                if (media && typeof media.requestVideoFrameCallback === 'function') onVideoFrame();
                request();
                return true;
            } catch (error) {
                free();
                if (signal.aborted || token !== generation) return false;
                throw error;
            }
        },
    };
}
