import * as T from 'three/webgpu';
import {
    abs,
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
import { buildVenue, disposeVenue, getDistantChair, getChairGeometry } from '@/lib/procedural/build';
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
    scene.add(new T.HemisphereLight(0xd6e3ff, 0x847692, 1.35));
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
    function pattern(p: ReturnType<typeof uv> | ReturnType<typeof vec2>) {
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
    function surface(color: number, isProp = false) {
        const mat = new T.MeshStandardNodeMaterial({ color, roughness: 0.78, side: T.DoubleSide });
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
            .mul(0.85);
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
        controls.update();
        request();
    }
    function venue(id: string) {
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
        const built = buildVenue(def.spec);
        const base = surface(0x303441),
            stage = surface(0x161822),
            metal = surface(0x626a7a);
        const chair = surface(0x242534);
        for (const g of built.groups)
            room.add(
                new T.Mesh(
                    g.geometry,
                    g.material === 'blackPlastic' ? stage : g.material === 'matteMetal' ? metal : base,
                ),
            );
        for (const s of built.seats) {
            const mesh = new T.InstancedMesh(getDistantChair(), chair, s.matrices.length);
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
            [base, stage, metal, chair].forEach((m) => m.dispose());
        };
        setView(view);
        return { seats: built.seatCount, calls: room.children.length };
    }
    function draw(now: number) {
        frame = 0;
        if (signal.aborted || document.hidden) return;
        if (playing) clock.value += Math.min(0.05, (now - last) * 0.001);
        last = now;
        for (const mesh of banks) {
            const limit = mesh.geometry === getChairGeometry() ? 16 : 13;
            mesh.geometry =
                mesh.boundingBox!.distanceToPoint(camera.position) > limit
                    ? getDistantChair()
                    : getChairGeometry();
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
