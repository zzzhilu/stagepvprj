import { useStore } from '@/store/useStore';
import { useEffect, useRef } from 'react';
import Hls from 'hls.js';
import { useFrame, useThree } from '@react-three/fiber';
import { connectVideo, currentVideoTexture } from '@/lib/stage-video';
import { isAppleWebKit, isMobileDevice } from '@/lib/device';
import { disposeMovieAudio } from '@/lib/recording-audio';

// Global video element that can be accessed by both the renderer and controls
export let globalVideoElement: HTMLVideoElement | null = null;

let owner: { video: HTMLVideoElement; id: string; url: string } | null = null;
const firstSeek = new WeakMap<HTMLVideoElement, number>();
export function pendingVideoTime(video: HTMLVideoElement) { return firstSeek.get(video); }
export function seekTimelineVideo(video: HTMLVideoElement, time: number) {
    if (!Number.isFinite(time) || video.readyState < 1) return;
    // An iPhone may only have the movie header. Repeated seeks before the
    // first decoded frame can leave WebKit in 'seeking' indefinitely.
    if (video.readyState < 2 && isMobileDevice() && isAppleWebKit(navigator.userAgent) &&
        !video.played.length && !video.buffered.length && !video.seeking) {
        firstSeek.set(video, time);
    } else if (video.currentTime !== time) {
        video.currentTime = time;
    }
}
export function getTimelineVideo(id: string, url: string) {
    return owner && owner.id === id && owner.url === url && owner.video === globalVideoElement ? owner.video : null;
}

function playCurrent(video: HTMLVideoElement) {
    const allowed = () => {
        const state = useStore.getState();
        return state.videoPlaying && !state.isRecordingMode && !state.cameraStreamActive && owner?.video === video &&
            owner.id === state.activeContentId && globalVideoElement === video;
    };
    if (!allowed() || !video.paused) return;
    video.play()?.catch(error => {
        if (!allowed() || error.name === 'AbortError' || !video.paused) return;
        if (video.muted) {
            console.warn('Playback blocked:', error);
            useStore.getState().setVideoPlaying(false);
            return;
        }
        video.muted = true;
        video.play()?.catch(err => {
            if (allowed() && err.name !== 'AbortError' && video.paused) {
                console.warn('Muted playback blocked:', err);
                useStore.getState().setVideoPlaying(false);
            }
        });
    });
}

// Keep play() in the user's gesture on WebKit. Pause before the next
// slider event on every browser, so a pending effect can't advance a seek.
export function setPlaybackFromControl(playing: boolean) {
    useStore.getState().setVideoPlaying(playing);
    const state = useStore.getState();
    if (!owner || owner.id !== state.activeContentId || state.cameraStreamActive ||
        owner.video !== globalVideoElement || state.videoPlaying !== playing) return;
    if (!playing) owner.video.pause();
    else if (owner.video.src && isAppleWebKit(navigator.userAgent)) playCurrent(owner.video);
}

// Check if URL is HLS stream
function isHlsUrl(url: string): boolean {
    return url.includes('.m3u8') || url.includes('m3u8');
}

export function VideoManager() {
    const invalidate = useThree(s => s.invalidate);
    // Only the manager updates older browsers without requestVideoFrameCallback.
    useFrame(() => {
        const master = currentVideoTexture();
        if (master && !master.image.paused && !('requestVideoFrameCallback' in master.image)) master.update();
    }, -4);
    const contentTextures = useStore((state) => state.contentTextures);
    const activeContentId = useStore((state) => state.activeContentId);
    const videoPlaying = useStore((state) => state.videoPlaying);
    const videoVolume = useStore((state) => state.videoVolume);
    const setVideoDuration = useStore((state) => state.setVideoDuration);
    const setVideoCurrentTime = useStore((state) => state.setVideoCurrentTime);

    // Camera stream state [NEW]
    const cameraStreamActive = useStore((state) => state.cameraStreamActive);
    const capture = useStore(s => s.cameraInput);
    const setCameraStreamActive = useStore((state) => state.setCameraStreamActive);
    const setCameraStreamError = useStore((state) => state.setCameraStreamError);

    const videoRef = useRef<HTMLVideoElement | null>(null);
    const hlsRef = useRef<Hls | null>(null);
    // Find active video texture using activeContentId
    // Support both local 'video' and cloud 'r2_video' types
    const activeVideo = activeContentId
        ? contentTextures.find(t => t.id === activeContentId && (t.type === 'video' || t.type === 'r2_video'))
        : null;

    const contentId = activeVideo?.id;
    const videoUrl = activeVideo?.file_path;

    // Keep file ownership separate from the active LED input. Pausing the
    // existing element during a capture preserves its buffer, time and Cue.
    useEffect(() => {
        // Cleanup previous HLS instance
        if (hlsRef.current) {
            hlsRef.current.destroy();
            hlsRef.current = null;
        }

        if (!videoUrl || !contentId) return;

        // Create video element with iOS Safari compatibility
        const video = document.createElement('video');
        video.crossOrigin = 'anonymous';
        video.preload = 'auto';
        video.loop = true;
        video.muted = true; // Required for iOS Safari autoplay
        video.playsInline = true; // Required for iOS inline playback
        video.setAttribute('playsinline', ''); // Extra attribute for older iOS
        if (isAppleWebKit(navigator.userAgent)) {
            // The LED uses this same decoder. Keeping it in the document
            // avoids suspended frame delivery on detached iOS media elements.
            video.defaultMuted = true;
            video.setAttribute('aria-hidden', 'true');
            video.tabIndex = -1;
            video.style.cssText = 'position:fixed;top:0;left:0;width:2px;height:2px;pointer-events:none;z-index:-1';
            document.body.appendChild(video);
        }

        // Store reference
        videoRef.current = video;
        owner = { video, id: contentId, url: videoUrl };
        setVideoCurrentTime(0);
        setVideoDuration(0);
        const current = () => video === getTimelineVideo(contentId, videoUrl);
        let warming = false;
        const updateTime = () => {
            if (current() && !warming && !firstSeek.has(video)) setVideoCurrentTime(video.currentTime);
        };
        const firstFrame = () => {
            if (!current() || video.readyState < 2) return;
            const state = useStore.getState();
            const seek = firstSeek.get(video);
            firstSeek.delete(video);
            if (warming) {
                warming = false;
                if (!state.videoPlaying) {
                    video.pause();
                    video.muted = state.videoVolume === 0;
                }
                if (!state.videoPlaying && seek === undefined && video.currentTime !== 0) video.currentTime = 0;
            }
            if (seek !== undefined && video.currentTime !== seek) video.currentTime = seek;
        };
        const updateDuration = () => {
            if (!current()) return;
            setVideoDuration(Number.isFinite(video.duration) ? video.duration : 0);
            // iOS does not always honor preload=auto. Prime only the active,
            // paused, finite clip. The first frame stops the silent playback.
            if (video.readyState === 1 && video.paused && !useStore.getState().videoPlaying &&
                isMobileDevice() && isAppleWebKit(navigator.userAgent) && Number.isFinite(video.duration)) {
                warming = true;
                video.muted = true;
                void video.play().then(firstFrame, () => { warming = false; });
            }
            invalidate();
        };
        const refresh = () => {
            if (!current()) return;
            updateTime();
            invalidate();
        };
        video.addEventListener('timeupdate', updateTime);
        video.addEventListener('loadedmetadata', updateDuration);
        video.addEventListener('loadeddata', firstFrame);
        video.addEventListener('playing', firstFrame);
        video.addEventListener('loadeddata', refresh);
        video.addEventListener('seeked', refresh);
        const attemptPlay = () => playCurrent(video);

        // Check if HLS stream
        if (isHlsUrl(videoUrl)) {
            if (Hls.isSupported()) {
                // Use hls.js for browsers that don't natively support HLS
                const hls = new Hls({
                    enableWorker: true,
                    lowLatencyMode: false,
                });
                hlsRef.current = hls;

                hls.loadSource(videoUrl);
                hls.attachMedia(video);

                hls.on(Hls.Events.MANIFEST_PARSED, () => {
                    attemptPlay();
                });

                hls.on(Hls.Events.ERROR, (event, data) => {
                    if (!current()) return;
                    console.error('HLS Error:', data);
                    if (data.fatal) {
                        switch (data.type) {
                            case Hls.ErrorTypes.NETWORK_ERROR:
                                console.error('HLS network error, trying to recover...');
                                hls.startLoad();
                                break;
                            case Hls.ErrorTypes.MEDIA_ERROR:
                                console.error('HLS media error, trying to recover...');
                                hls.recoverMediaError();
                                break;
                            default:
                                hls.destroy();
                                break;
                        }
                    }
                });
            } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
                // Native HLS support (Safari)
                video.src = videoUrl;
                video.addEventListener('loadedmetadata', () => {
                    attemptPlay();
                });
            } else {
                console.error('HLS not supported in this browser');
            }
        } else {
            // Non-HLS video (MP4, etc.)
            // Drive readers may need a range request before the first frame.
            video.addEventListener('canplay', attemptPlay, { once: true });
            video.src = videoUrl;
        }

        return () => {
            if (hlsRef.current) {
                hlsRef.current.destroy();
                hlsRef.current = null;
            }
            if (videoRef.current === video) videoRef.current = null;
            if (globalVideoElement === video) globalVideoElement = null;
            if (owner?.video === video) owner = null;
            disposeMovieAudio(video);
            firstSeek.delete(video);
            video.removeEventListener('loadeddata', firstFrame);
            video.removeEventListener('playing', firstFrame);
            video.removeEventListener('loadeddata', refresh);
            video.removeEventListener('seeked', refresh);
            video.removeEventListener('canplay', attemptPlay);
            video.pause();
            video.removeAttribute('src');
            video.load();
            video.removeEventListener('timeupdate', updateTime);
            video.removeEventListener('loadedmetadata', updateDuration);
            video.remove();
        };
    }, [contentId, videoUrl, setVideoCurrentTime, setVideoDuration, invalidate]);

    useEffect(() => {
        const video = videoRef.current;
        if (!video || !contentId || !videoUrl) return;
        if (cameraStreamActive) {
            video.pause();
            return;
        }
        globalVideoElement = video;
        const disconnect = connectVideo(video, invalidate);
        setVideoCurrentTime(video.currentTime);
        if (Number.isFinite(video.duration)) setVideoDuration(video.duration);
        return () => {
            disconnect();
            if (globalVideoElement === video) globalVideoElement = null;
        };
    }, [contentId, videoUrl, cameraStreamActive, invalidate, setVideoCurrentTime, setVideoDuration]);

    useEffect(() => {
        if (!cameraStreamActive || !capture) return;
        const camera = document.createElement('video');
        camera.playsInline = true;
        camera.muted = true;
        camera.srcObject = capture;
        globalVideoElement = camera;
        const disconnect = connectVideo(camera, invalidate);
        camera.play()?.catch(() => {
            if (globalVideoElement !== camera || useStore.getState().cameraInput !== capture) return;
            setCameraStreamError('無法播放擷取畫面，已恢復原訊號');
            setCameraStreamActive(false);
        });
        return () => {
            disconnect();
            if (globalVideoElement === camera) globalVideoElement = null;
            camera.pause();
            camera.srcObject = null;
            camera.removeAttribute('src');
            camera.load();
            camera.remove();
        };
    }, [capture, cameraStreamActive, invalidate, setCameraStreamActive, setCameraStreamError]);

    // Handle play/pause (only for content videos, not camera)
    useEffect(() => {
        if (!videoRef.current || cameraStreamActive || useStore.getState().isRecordingMode) return;

        const video = videoRef.current;
        video.volume = videoVolume;
        video.muted = videoVolume === 0;
        if (videoPlaying) playCurrent(video);
        else video.pause();
    }, [videoPlaying, videoVolume, cameraStreamActive, contentId, videoUrl]);

    // Global interaction listener: unmute video if it was forcefully muted by browser policy
    useEffect(() => {
        const handleInteraction = (event: Event) => {
            if (event.target instanceof Element && event.target.closest('[data-feedback-ui]')) return;
            if (!useStore.getState().isRecordingMode && !cameraStreamActive && videoRef.current && videoRef.current.muted && videoVolume > 0 && videoPlaying) {
                videoRef.current.muted = false;
                videoRef.current.volume = videoVolume;
            }
        };

        window.addEventListener('pointerdown', handleInteraction, { capture: true });
        window.addEventListener('keydown', handleInteraction, { capture: true });

        return () => {
            window.removeEventListener('pointerdown', handleInteraction, { capture: true });
            window.removeEventListener('keydown', handleInteraction, { capture: true });
        };
    }, [videoVolume, videoPlaying, cameraStreamActive, activeVideo?.file_path]);

    return null; // This is a non-visual component
}
