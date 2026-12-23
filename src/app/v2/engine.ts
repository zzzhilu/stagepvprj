import * as T from 'three/webgpu';
import {
    abs,
    attribute,
    min,
    cameraPosition,
    positionLocal,
    int,
    float,
    max,
    mix,
    normalWorld,
    positionWorld,
    sin,
    smoothstep,
    texture,
    uniform,
    uv,
    vec2,
    vec3,
} from 'three/tsl';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildVenue, disposeVenue, venueChair } from '@/lib/procedural/build';
import { defaultFinish, finishAtlas, skinLayer, type Finish } from '@/lib/procedural/finishes';
import { PROCEDURAL_VENUES } from '@/lib/procedural';
import { isMobileDevice } from '@/lib/device';

export async function start(host: HTMLElement, signal: AbortSignal, forceWebGL = false) {
    const mobile = isMobileDevice();
    const renderer = new T.WebGPURenderer({ antialias: !mobile, forceWebGL });
    await renderer.init();
    if (signal.aborted) {
        renderer.dispose();
        return;
    }
    const canvas = renderer.domElement;
    host.appendChild(canvas);
    const scene = new T.Scene();
    scene.background = new T.Color(0x090b12);
    const camera = new T.PerspectiveCamera(48, 1, 0.08, 180);
    const controls = new OrbitControls(camera, canvas);
    controls.minDistance = 1;
    controls.maxDistance = 70;
    controls.maxPolarAngle = Math.PI * 0.51;
    const house = new T.HemisphereLight(0xe3ebff, 0x958797, 1.2);
    scene.add(house);
    const key = new T.DirectionalLight(0xe0ebff, 1.8);
    key.position.set(-3, 9, 3);
    scene.add(key);
    const clock = uniform(0),
        power = uniform(1),
        propPower = uniform(1);
    const center = uniform(new T.Vector3()),
        width = uniform(18);
    const placeholder = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    placeholder.needsUpdate = true;
    placeholder.colorSpace = T.SRGBColorSpace;
    const sample = texture(placeholder as T.Texture);
    const custom = uniform(0);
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

    screenMat.colorNode = mix(pattern(uv()), sample.sample(uv()).rgb, custom);
    const screen = new T.Mesh(new T.PlaneGeometry(), screenMat);
    const caseCenter = uniform(new T.Vector3());
    const prop = new T.Mesh(new T.BoxGeometry(1.8, 1.3, 1.5), surface(0x555866, true));

    scene.add(screen, prop);
    const room = new T.Group();
    scene.add(room);
    let cleanup = () => {};
    let playing = true,
        frame = 0,
        last = 0;
    let media: HTMLVideoElement | undefined;
    let release = () => {};
    let generation = 0;
    let videoFrame = 0;
    function onVideoFrame() {
        if (!media || signal.aborted) return;
        request();
        videoFrame = media.requestVideoFrameCallback(onVideoFrame);
    }
    function surface(color: number, isProp = false, hasDeck = false) {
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
        const diff = center.sub(positionWorld);
        const local = diff.x.negate().div(width).add(0.5).clamp(0.06, 0.94);
        const ray = vec3(diff.x.add(local.sub(0.5).mul(width)), diff.y, diff.z);
        const falloff = float(1).div(ray.dot(ray).div(width.mul(width).mul(0.24)).add(1));
        const incidence = max(0, normalWorld.dot(ray.normalize())).mul(0.88).add(0.12);
        const px = vec2(local, 0.5);
        const film = sample
            .sample(vec2(local, 0.25))
            .rgb.add(sample.sample(px).rgb)
            .add(sample.sample(vec2(local, 0.75)).rgb)
            .div(3);
        const soft = mix(
            vec3(0.015, 0.18, 1),
            vec3(1, 0.045, 0.19),
            smoothstep(0.18, 0.82, local.add(sin(clock).mul(0.2))),
        );
        const tint = mix(soft.mul(0.32), film, custom);
        mat.emissiveNode = tint
            .mul(falloff)
            .mul(incidence)
            .mul(power)
            .mul(isProp ? propPower : float(1))
            .mul(isProp ? float(0.75) : pbr.a.mul(pbr.r.mul(0.8).add(0.35)));
        if (hasDeck) {
            // Intersect the reflected eye ray with the actual LED plane. Only the
            // deck batch samples this approximation, with no second scene pass.
            const eyeRay = positionWorld.sub(cameraPosition);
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
            const reflected = mix(pattern(coord), sample.sample(coord).rgb, custom);
            const glint = reflected.mul(mask).mul(float(1).sub(pbr.g)).mul(pbr.r).mul(0.36).mul(power);
            const q = abs(positionWorld.xz.sub(caseCenter.xz)).sub(vec2(0.9, 0.75));
            const distance = max(q, vec2(0)).length();
            const contact = smoothstep(0.0, 0.65, distance).mul(0.7).add(0.3);
            mat.colorNode = mat.colorNode!.mul(contact);
            mat.emissiveNode = mat.emissiveNode.add(glint).mul(contact);
        }
        return mat;
    }

    const banks: T.InstancedMesh[] = [];
    let view = 0,
        large = true,
        tmc = false;
    function setView(id: number) {
        view = id;
        const span = width.value,
            z = center.value.z;
        const distance = span * 1.32;
        const back = tmc ? 35 : large ? 34 : 16;
        const eye = Math.min(back, z + distance);
        if (id === 0) camera.position.set(0, large ? 5 : 2.95, eye);
        if (id === 1) camera.position.set(-span * 0.64, large ? 6.5 : 3.8, z + span * 1.18);
        if (id === 2) camera.position.set(0, large ? 3.1 : 2.6, z + span * 0.27);
        controls.target.set(0, id === 2 ? 3 : center.value.y, id === 2 ? 18 : z + 1);
        if (id === 3) {
            camera.position.set(1.9, 2.8, tmc ? -7 : 1.2);
            controls.target.set(0, tmc ? 1.25 : 1, tmc ? -10 : -2.6);
        }
        controls.update();
        request();
    }
    const base = surface(0xffffff),
        deck = surface(0xffffff, false, true);
    let finish: Finish = 'graphite';
    function venue(id: string, selection: Finish = defaultFinish(id), keepCamera = false) {
        finish = selection;
        cleanup();
        const def = PROCEDURAL_VENUES.find((v) => v.id === id)!;
        tmc = id === 'tmc';
        large = id !== 'tour-club';
        width.value = tmc ? 24 : large ? 19 : 9.6;
        const floor = tmc ? 1.25 : 1;
        center.value.set(0, floor + width.value * 0.225, tmc ? -21 : -8.8);
        screen.position.copy(center.value);
        screen.scale.set(width.value, width.value * 0.43, 1);
        prop.position.set(width.value * 0.23, floor + 0.65, tmc ? -10 : -2.2);
        caseCenter.value.copy(prop.position);
        const built = buildVenue(def.spec, finish);
        for (const g of built.groups)
            room.add(new T.Mesh(g.geometry, g.material === 'blackPlastic' ? deck : base));
        for (const s of built.seats) {
            const mesh = new T.InstancedMesh(venueChair(finish, true), base, s.matrices.length);
            s.matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
            mesh.computeBoundingBox();
            banks.push(mesh);
            room.add(mesh);
        }
        cleanup = () => {
            room.clear();
            banks.forEach((m) => m.dispose());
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
        for (const mesh of banks) {
            const limit = mesh.geometry === venueChair(finish, false) ? 16 : 13;
            mesh.geometry =
                mesh.boundingBox!.distanceToPoint(camera.position) > limit
                    ? venueChair(finish, true)
                    : venueChair(finish, false);
        }
        renderer.render(scene, camera);
        if (playing && (!custom.value || (media && typeof media.requestVideoFrameCallback !== 'function')))
            request();
    }
    function request() {
        if (!frame && !signal.aborted) frame = requestAnimationFrame(draw);
    }
    function resize() {
        const w = host.clientWidth,
            h = host.clientHeight;
        if (!w || !h) return;
        camera.aspect = w / h;
        // Keep a minimum horizontal field of view when rotating into portrait.
        camera.fov = T.MathUtils.radToDeg(2 * Math.atan(Math.max(0.445, 0.6 / camera.aspect)));
        camera.updateProjectionMatrix();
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
    controls.addEventListener('change', request);
    document.addEventListener('visibilitychange', visibility);
    resize();
    signal.addEventListener(
        'abort',
        () => {
            generation++;
            cancelAnimationFrame(frame);
            observer.disconnect();
            document.removeEventListener('visibilitychange', visibility);
            controls.dispose();
            cleanup();
            release();
            screen.geometry.dispose();
            screenMat.dispose();
            prop.geometry.dispose();
            prop.material.dispose();
            base.dispose();
            deck.dispose();
            placeholder.dispose();
            renderer.dispose();
            canvas.remove();
        },
        { once: true },
    );
    return {
        backend: 'isWebGPUBackend' in renderer.backend ? 'WebGPU' : 'WebGL 2',
        venue,
        setView,
        workLight(on: boolean) {
            house.intensity = on ? 2.55 : 1.2;
            key.intensity = on ? 3.2 : 1.8;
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
            playing = on;
            if (on) await media?.play();
            else media?.pause();
            request();
        },
        async file(file?: File) {
            const token = ++generation;
            if (!file) {
                release();
                release = () => {};
                media = undefined;
                sample.value = placeholder;
                custom.value = 0;
                request();
                return;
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
                if (file.type.startsWith('video/')) {
                    video = document.createElement('video');
                    video.muted = true;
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
                    return;
                }
                tex.colorSpace = T.SRGBColorSpace;
                release();
                release = free;
                media = video;
                sample.value = tex;
                custom.value = 1;
                if (media && typeof media.requestVideoFrameCallback === 'function') onVideoFrame();
                request();
            } catch (error) {
                free();
                throw error;
            }
        },
    };
}
