import { useStore, type GDriveVideo, type StageCue } from '@/store/useStore';
import { matchCueForFilename } from '@/lib/cue-match';

import { stageSessionId } from './stage-project';

type FileInfo = { id: string; name: string; createdTime?: string; thumbnail_url?: string; size?: string };
let latest = 0;

export function mergeFolder(folderId: string, files: FileInfo[], previous: GDriveVideo[], cues: StageCue[]) {
    const rest = previous.filter(v => v.folderId !== folderId);
    const current = previous.filter(v => v.folderId === folderId);
    const byFile = new Map([...rest, ...current].map(v => [v.driveFileId, v]));
    const unique = new Map(files.map(file => [file.id, file]));
    const videos = Array.from(unique.values(), file => {
        if (!file.id || !file.name) throw new Error('影片資料不完整，保留原播放清單');
        const old = byFile.get(file.id);
        const cueId = old?.cueId || matchCueForFilename(file.name, cues);
        const sameFolder = old && old.folderId === folderId;
        if (sameFolder && old.filename === file.name && old.thumbnail_url === file.thumbnail_url &&
            old.size === file.size && old.cueId === cueId) return old;
        return {
            ...old,
            // Keep legacy links stable. A moved file may also still be listed in
            // a different folder, so never copy its internal ID into two rows.
            id: sameFolder ? old.id : Math.random().toString(36).substring(2, 11),
            driveFileId: file.id, filename: file.name, thumbnail_url: file.thumbnail_url, size: file.size,
            uploadedAt: old?.uploadedAt ?? (Date.parse(file.createdTime || '') || Date.now()),
            folderId, cueId,
        };
    });
    const unchanged = current.length === videos.length && current.every((v,i) => v === videos[i]);
    return { videos, all: unchanged ? previous : [...rest, ...videos] };
}

// All three sync entry points use the same ordering, ID and timeline rules.
export async function syncGDriveFolder(projectId: string, folderId: string,
    options?: { manual?: boolean; signal?: AbortSignal }) {
    const session = stageSessionId(), ticket = ++latest;
    const source = useStore.getState().gdriveFolders[projectId];
    const url = '/api/drive/sync?folderId=' + encodeURIComponent(folderId) + (options?.manual ? '&t=' + Date.now() : '');
    const res = await fetch(url, { signal: options?.signal });
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.videos)) throw new Error(data.error || '同步失敗，保留原播放清單');
    const state = useStore.getState();
    if (ticket !== latest || session !== stageSessionId() || options?.signal?.aborted ||
        state.gdriveFolders[projectId] !== source) return null;
    const { videos, all } = mergeFolder(folderId, data.videos, state.gdriveVideos, state.cues);
    const changed = all !== state.gdriveVideos;
    if (changed || source !== folderId) {
        useStore.setState({
            gdriveVideos: all,
            ...(source !== folderId ? { gdriveFolders: { ...state.gdriveFolders, [projectId]: folderId } } : {}),
        });
    }
    return { videos, all, changed, session };
}

/** 從整串 Google Drive 資料夾網址解析 folder ID(客戶直接貼整個連結即可) */
export function parseDriveFolderUrl(input: string): string | null {
    const s = input.trim();
    if (!s) return null;
    // https://drive.google.com/drive/folders/{ID} 或 /drive/u/0/folders/{ID}
    const m1 = s.match(/folders\/([a-zA-Z0-9_-]{10,})/);
    if (m1) return m1[1];
    // ...?id={ID}
    const m2 = s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    if (m2) return m2[1];
    // 純 ID(直接貼 ID 也接受)
    if (/^[a-zA-Z0-9_-]{10,}$/.test(s)) return s;
    return null;
}

/** 需加入為「檢視者」的服務帳號 */
export const GDRIVE_SERVICE_ACCOUNT = 'stagepv-drive@stagepv-5f335.iam.gserviceaccount.com';
