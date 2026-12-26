import { cancelRigAnimation, useStore, type ContentTexture, type GDriveVideo, type R2Video } from '@/store/useStore';
import { resolveGDriveUrl } from './gdrive-direct';
import { firstTimeline } from './stage-timeline';
import { stageSessionId } from './stage-project';
import type { ProjectState } from './project-service';

export type StageMedia = R2Video | GDriveVideo;
type Options = { autoPlay?: boolean; keepLibrary?: boolean; cueId?: string | null; current?: () => boolean };
let request = 0;
export function cancelMediaRequest() { request++; }

// A playlist link asks for the first item in the bound folder. A plain link
// keeps the project's pinned cover. Explicit video/Cue links take precedence.
export function shareStart(data: ProjectState, projectId: string, playlist: boolean, videoId: string | null, cueId: string | null) {
    const locked = !!data.defaultContentId && data.contentTextures?.some(t => t.id === data.defaultContentId);
    const drive = data.gdriveVideos || [];
    const playFirst = !!(playlist && data.gdriveFolders?.[projectId] && !videoId && !cueId);
    let video: StageMedia | undefined;
    if (videoId) {
        video = data.r2Videos?.find(v => v.id === videoId && v.r2_url);
        if (!video) {
            const item = drive.find(v => v.id === videoId || v.driveFileId === videoId);
            if (item?.driveFileId && item.filename) video = item;
            else if (item && !item.driveFileId && 'name' in item && typeof item.name === 'string' &&
                item.name && /^[\w-]{18,}$/.test(item.id)) {
                // Early Drive records used the Drive file ID as their only ID.
                // Resolve only an explicitly requested link, never autoplay a
                // historic unbound row or change the stored record.
                video = { ...item, driveFileId: item.id, filename: item.name };
            }
        }
    } else if (!locked && !playFirst) {
        const r2 = data.r2Videos?.[0];
        const first = drive[0];
        if (r2?.r2_url) video = r2;
        else if (first?.driveFileId && first.filename) video = first;
    }
    return { video, playFirst };
}

// Some old projects still point at removed R2 files. Check just the selected
// object, never the whole library. An unsupported HEAD or a slow CDN is not
// evidence that a file is gone — let the browser load it normally.
export async function missingR2Source(url: string, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted || !/^https:\/\//i.test(url)) return false;
    const check = new AbortController();
    const cancel = () => check.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, 2000);
    try {
        const response = await fetch(url, {
            method: 'HEAD', signal: check.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
        });
        return response.status === 404 || response.status === 410;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}

export function mediaTexture(video: StageMedia, url: string, original?: ContentTexture): ContentTexture {
    const path = [video.filename, url.split(/[?#]/,1)[0]];
    const gif = path.some(s => /\.gif$/i.test(s));
    const image = path.some(s => /\.(png|jpe?g|webp|bmp|svg)$/i.test(s));
    return {
        ...original,
        id: video.id,
        name: video.filename,
        file_path: url,
        type: gif ? 'gif' : image ? 'image' : 'r2_video',
        timelineCues: firstTimeline(video.timelineCues, original?.timelineCues),
    };
}

export function hasMediaTimeline(texture: ContentTexture | undefined) {
    if (!texture || (texture.type !== 'video' && texture.type !== 'r2_video')) return false;
    const { cues, r2Videos, gdriveVideos } = useStore.getState();
    const markers = firstTimeline(texture.timelineCues,
        r2Videos.find(v => v.id === texture.id)?.timelineCues,
        gdriveVideos.find(v => v.id === texture.id)?.timelineCues);
    return !!markers?.some(m => Number.isFinite(m.time) && cues.some(c => c.id === m.cueId));
}

// One ordering rule for the playlist, shared link, live follow and the editor.
// Never queue a delayed Cue that could land after the next video was selected.
function activate(video: StageMedia, url: string, options: Options) {
    const state = useStore.getState();
    const original = state.contentTextures.find(t => t.id === video.id);
    const texture = mediaTexture(video, url, original);
    const isImage = texture.type === 'image' || texture.type === 'gif';
    const contentTextures = !options.keepLibrary ? [texture] : original
        ? state.contentTextures.map(t => t === original ? texture : t)
        : [...state.contentTextures, texture];
    cancelRigAnimation();
    useStore.setState({
        contentTextures, activeContentId: video.id,
        ...(!isImage ? { videoPlaying: options.autoPlay !== false } : {}),
    });
    const cueId = options.cueId || (!hasMediaTimeline(texture) && video.cueId);
    if (cueId) useStore.getState().applyCue(cueId);
    return { isImage };
}

export function playR2Video(video: R2Video, options: Options = {}) {
    cancelMediaRequest();
    return activate(video, video.r2_url, options);
}

export async function playGDriveVideo(video: GDriveVideo, options: Options = {}) {
    const id = ++request;
    const session = stageSessionId();
    const current = useStore.getState().activeContentId;
    let url: string;
    try {
        url = await resolveGDriveUrl(video.driveFileId);
    } catch {
        url = '/api/drive/stream/' + encodeURIComponent(video.driveFileId);
    }
    if (id !== request || session !== stageSessionId() || current !== useStore.getState().activeContentId ||
        options.current?.() === false) return null;
    return activate(video, url, options);
}
