import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildVenue, disposeVenue } from '@/lib/procedural/build';
import { SeatBank } from '@/lib/procedural/seat-bank';
import { defaultFinish, type Finish } from '@/lib/procedural/finishes';
import { PROCEDURAL_VENUES } from '@/lib/procedural';
import { ARENA, DOME, concertPlan, concertViews, type ConcertView } from '@/lib/procedural/venues/layouts';
import type { VenueLayout } from '@/lib/procedural/types';
import { isAppleWebKit, isMobileDevice } from '@/lib/device';
import { syncWebKitFrame } from '@/lib/webkit-frame';
import { TMC_DECK, TMC_GRID_BOTTOM } from '@/lib/procedural/venues/tmc-rig';
import { CONCERT_LIGHTS, WORK_LIGHTS } from '@/lib/stage-lighting';

export async function start(host: HTMLElement, signal: AbortSignal, forceWebGL = false) {
    const mobile = isMobileDevice();
    const webkit = isAppleWebKit(navigator.userAgent);
    const useGL = forceWebGL || (webkit && !navigator.gpu);
    // Import just one renderer on Apple WebGL. Keep scene, camera, input and
    // playback shared between the backends.
    const create =
        webkit && useGL
            ? (await import('./gl-compat')).glPreview
            : (await import('./node-preview')).nodePreview;
    if (signal.aborted) return;
    const stage = await create(mobile, webkit, useGL, signal);
    if (!stage) return;
    if (signal.aborted) {
        stage.dispose();
        return;
    }
    const {
        renderer,
        gpu,
        reduceSignal,
        setSource: updateSource,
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
    } = stage;
    const canvas = renderer.domElement;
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
    const screen = new T.Mesh(new T.PlaneGeometry(), screenMat);
    const prop = new T.Mesh<T.BoxGeometry, T.Material>(new T.BoxGeometry(1.8, 1.3, 1.5), endProp);
    scene.add(screen, prop);
    const chassis = new T.Mesh(new T.BoxGeometry(), body);
    let zonesDirty = true;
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
    function setSource(tex: T.Texture) {
        updateSource(tex);
        zonesDirty = true;
    }
    function venue(
        id: string,
        finish: Finish = defaultFinish(id),
        keepCamera = false,
        venueLayout?: VenueLayout,
    ) {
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
            reduceSignal();
            zonesDirty = false;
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
        // WebGLRenderer rounds its viewport on resize but floors the drawing
        // buffer. Match the viewport restored after the LED sampling pass.
        if ('isWebGLRenderer' in renderer) renderer.setRenderTarget(null);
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
            placeholder.dispose();
            stage.dispose();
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
