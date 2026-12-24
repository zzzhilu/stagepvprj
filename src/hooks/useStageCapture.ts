'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { stageSessionId } from '@/lib/stage-project';

function release(stream: MediaStream) {
    for (const track of stream.getTracks()) track.stop();
}

// Media requests belong to the current page and must start in a user gesture.
// Opening the menu or selecting a screen never activates the physical camera.
export function useStageCapture() {
    const active = useStore(s => s.cameraStreamActive);
    const [open, setOpen] = useState(false);
    const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState('');
    const request = useRef(0);
    const owned = useRef<MediaStream | null>(null);

    const close = useCallback(() => {
        ++request.current;
        setOpen(false);
        setPending(false);
    }, []);
    function stop() {
        close();
        const stream = owned.current;
        if (!stream) return;
        owned.current = null;
        release(stream);
        if (useStore.getState().cameraInput === stream) useStore.getState().setCameraStreamActive(false);
    }
    useEffect(() => () => {
        ++request.current;
        const stream = owned.current;
        owned.current = null;
        if (stream) {
            release(stream);
            if (useStore.getState().cameraInput === stream) useStore.getState().setCameraStreamActive(false);
        }
    }, []);
    useEffect(() => {
        if (!active && owned.current) {
            release(owned.current);
            owned.current = null;
        }
    }, [active]);

    async function list(grant: boolean) {
        const id = ++request.current;
        setPending(grant);
        setMessage('');
        try {
            const api = navigator.mediaDevices;
            if (!api?.enumerateDevices || !api.getUserMedia) {
                setMessage('目前瀏覽器或連線無法使用攝影機');
                return;
            }
            if (grant) release(await api.getUserMedia({ video: true, audio: false }));
            if (request.current !== id) return;
            const available = await api.enumerateDevices();
            if (request.current !== id) return;
            const cameras = available.filter(d => d.kind === 'videoinput' && !!d.deviceId);
            setDevices(cameras);
            if (grant && !cameras.length) setMessage('未偵測到可用的攝影機');
        } catch {
            if (request.current === id) setMessage('無法列出攝影機，請檢查裝置權限');
        } finally {
            if (request.current === id) setPending(false);
        }
    }
    function toggle() {
        if (active) return stop();
        if (open) return close();
        setDevices([]);
        setOpen(true);
        void list(false);
    }

    async function select(deviceId?: string) {
        const id = ++request.current;
        const session = stageSessionId();
        const screen = deviceId === undefined;
        setPending(true);
        setMessage('');
        try {
            const options = { width: { ideal: 3840 }, height: { ideal: 2160 } };
            const stream = screen
                ? await navigator.mediaDevices.getDisplayMedia({ video: { ...options, frameRate: { ideal: 30 } }, audio: false })
                : await navigator.mediaDevices.getUserMedia({ video: { ...options, deviceId: { exact: deviceId } }, audio: false });
            if (request.current !== id || session !== stageSessionId()) {
                release(stream);
                return;
            }
            const track = stream.getVideoTracks()[0];
            if (!track || track.readyState === 'ended') {
                release(stream);
                setMessage('訊號已結束，請重新選擇');
                return;
            }
            owned.current = stream;
            track.addEventListener('ended', () => {
                if (owned.current === stream) stop();
            }, { once: true });
            useStore.setState({
                cameraInput: stream, cameraStreamActive: true, cameraStreamError: null,
                cameraStreamDeviceId: deviceId ?? '__screen__', cameraStreamMode: screen ? 'screen' : 'webcam',
            });
            close();
        } catch {
            if (request.current === id) setMessage(screen ? '未分享螢幕，舞台維持原訊號' : '攝影機啟動失敗，請檢查裝置權限');
        } finally {
            if (request.current === id) setPending(false);
        }
    }

    return { active, open, devices, pending, message, toggle, close, stop, list, select };
}
