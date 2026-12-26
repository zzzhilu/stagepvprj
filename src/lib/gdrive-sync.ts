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
            // New files must have the same ID in two independent viewers
            // for live follow, even before the editor saves the new list.
            // Preserve existing IDs and distinguish moves between folders.
            id: sameFolder ? old.id : 'drive:' + folderId + ':' + file.id,
            driveFileId: file.id, filename: file.name, thumbnail_url: file.thumbnail_url, size: file.size,
            uploadedAt: old?.uploadedAt ?? (Date.parse(file.createdTime || '') || Date.now()),
            folderId, cueId,
        };
    });
    const unchanged = current.length === videos.length && current.every((v,i) => v === videos[i]);
    return { videos, all: unchanged ? previous : [...rest, ...videos] };
}

// A successful HTTP response can still be a short listing. Only an explicit
// edit can discard existing file IDs and their saved Cue / UV assignments.
export function confirmDriveRemoval(count: number) {
    return window.confirm('Drive 這次少了 ' + count + ' 個檔案。可能是權限或同步不完整。\n' +
        '確定要從專案移除這些項目和它們的 Cue、時間軸及 UV 設定嗎？取消會保留原清單。');
}

// All three sync entry points use the same ordering, ID and timeline rules.
export async function syncGDriveFolder(projectId: string, folderId: string,
    options?: { manual?: boolean; signal?: AbortSignal; confirmRemoval?: (count: number) => boolean }) {
    const session = stageSessionId(), ticket = ++latest;
    const source = useStore.getState().gdriveFolders[projectId];
    const url = '/api/drive/sync?folderId=' + encodeURIComponent(folderId) + (options?.manual ? '&t=' + Date.now() : '');
    const res = await fetch(url, { signal: options?.signal });
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.videos)) throw new Error(data.error || '同步失敗，保留原播放清單');
    const state = useStore.getState();
    if (ticket !== latest || session !== stageSessionId() || options?.signal?.aborted ||
        state.gdriveFolders[projectId] !== source) return null;
    if (data.incompleteSearch || data.nextPageToken || (data.folder?.id && data.folder.id !== folderId)) {
        throw new Error('Drive 回傳的清單不完整，保留原播放清單');
    }
    const { videos, all } = mergeFolder(folderId, data.videos, state.gdriveVideos, state.cues);
    const nextIds = new Set(videos.map(v => v.driveFileId));
    const missing = state.gdriveVideos.filter(v => v.folderId === folderId && !nextIds.has(v.driveFileId));
    if (missing.length) {
        if (!options?.manual || !options.confirmRemoval) throw new Error('Drive 回傳的檔案減少，先保留上次清單');
        if (!options.confirmRemoval(missing.length)) return null;
    }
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
