import { isAppleWebKit } from './device';

export type RecordingFormat = { mime: string; ext: 'mp4' | 'webm' };

export function recordingFormat(audio = true,
    ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): RecordingFormat | null {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function' ||
        typeof HTMLCanvasElement === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
    // Some Safari encoders advertise AVC Main L4 but return zero bytes from
    // a WebGL stream with that constraint. Let Safari choose the MP4 profile.
    if (isAppleWebKit(ua) && MediaRecorder.isTypeSupported('video/mp4')) {
        return { mime: 'video/mp4', ext: 'mp4' };
    }
    const formats = [
        ...['avc1.4D4028', 'avc1.42E028', 'avc1'].map(v =>
            'video/mp4;codecs=' + v + (audio ? ',mp4a.40.2' : '')),
        'video/mp4',
        ...['vp9', 'vp8'].map(v => 'video/webm;codecs=' + v + (audio ? ',opus' : '')),
        'video/webm',
    ];
    const mime = formats.find(s => MediaRecorder.isTypeSupported(s));
    return mime ? { mime, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' } : null;
}

export function recordingName(name: string, ext: string, now = new Date()) {
    const base = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 96) || '舞台';
    const date = new Date(now.getTime() - now.getTimezoneOffset()*60000).toISOString().slice(0,19).replace(/:/g,'-');
    return 'StagePV_' + base + '_' + date + '.' + ext;
}

type SavePicker = (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;
export function filePicker() {
    return (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
}

export interface RecordedFile {
    name: string;
    size: number;
    seconds: number;
    hasAudio: boolean;
    early: boolean;
    slowDrawing?: boolean;
    blob?: Blob;
}

export async function recordingSink(name: string, format: RecordingFormat, direct: boolean) {
    // The picker runs inside the initiating click. No Drive or server upload.
    const handle = direct ? await filePicker()?.call(window, {
        suggestedName: name, types: [{ description: 'StagePV', accept: {
            [format.mime.split(';')[0]]: ['.' + format.ext],
        } }],
    }) : undefined;
    if (direct && !handle) throw new Error('這個瀏覽器不能直接寫入檔案，請改用自動下載。');
    const writer = await handle?.createWritable();
    const parts: Blob[] = [];
    let pending: Promise<void> = Promise.resolve(), size = 0, buffered = 0, failure = false;
    return {
        push(blob: Blob, fail: () => void) {
            if (failure || !blob.size) return;
            size += blob.size;
            if (!writer) { parts.push(blob); return; }
            buffered += blob.size;
            if (buffered > 128 * 1024 * 1024) { failure = true; fail(); return; }
            pending = pending.then(async () => {
                if (!failure) await writer.write(blob);
                buffered -= blob.size;
            }).catch(() => { failure = true; fail(); });
        },
        async commit(mime: string) {
            await pending;
            if (failure) throw new Error('未能寫入錄影，請檢查磁碟空間再試一次。');
            if (!size) throw new Error('瀏覽器沒有輸出錄影資料。請改用 720p 或其他桌面瀏覽器再試。');
            const ext = mime.split(';')[0] === 'video/mp4' ? 'mp4' : 'webm';
            if (writer) {
                if (ext !== format.ext) throw new Error('瀏覽器切換了封裝格式，請改用自動下載。');
                await writer.close();
                return { name: handle!.name, size };
            }
            return { name: name.replace(/\.(mp4|webm)$/i, '.' + ext), size, blob: new Blob(parts, { type: mime }) };
        },
        async abort() {
            failure = true;
            await pending;
            if (writer) await writer.abort().catch(() => {});
            parts.length = 0;
        },
    };
}

export function downloadRecording(file: RecordedFile) {
    if (!file.blob) return;
    const url = URL.createObjectURL(file.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Safari may consume an object URL asynchronously after dispatching the click.
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}
