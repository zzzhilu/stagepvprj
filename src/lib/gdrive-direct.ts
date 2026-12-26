// Drive media is always read by the viewer from the existing Worker. The
// application server handles folder metadata and redirects old bookmarks only.
const WORKER_URL = process.env.NEXT_PUBLIC_GDRIVE_WORKER_URL;

export function driveStreamUrl(fileId: string, endpoint = WORKER_URL) {
    if (!fileId || !/^[A-Za-z0-9_-]+$/.test(fileId) || !endpoint) return null;
    try {
        const base = new URL(endpoint);
        if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
            base.hostname.endsWith('.vercel.app') || base.hostname === 'stagepv.toolbox.zzzhi.art' ||
            (typeof location !== 'undefined' && base.origin === location.origin)) return null;
        base.pathname = base.pathname.replace(/\/+$/, '') + '/stream/' + fileId;
        return base.href;
    } catch {
        return null;
    }
}

export async function resolveGDriveUrl(driveFileId: string): Promise<string> {
    const url = driveStreamUrl(driveFileId);
    if (!url) throw new Error('Drive 串流服務未設定或檔案編號無效，請聯絡專案管理者。');
    return url;
}

// Normalize only known old Drive URLs. A saved project and links in other
// storage providers stay intact. The old GET route also redirects older apps.
export function restoreDriveSource(path: string, endpoint = WORKER_URL) {
    if (!path || !path.includes('/api/drive/')) return path;
    try {
        const url = new URL(path, 'https://stagepv.toolbox.zzzhi.art');
        if (url.host !== 'stagepv.toolbox.zzzhi.art' && url.host !== 'stagepv1.vercel.app' &&
            (typeof location === 'undefined' || url.origin !== location.origin)) return path;
        const id = url.pathname.match(/^\/api\/drive\/stream\/([\w-]+)\/?$/)?.[1] ||
            (url.pathname === '/api/drive/proxy' && url.searchParams.get('fileId'));
        return id ? driveStreamUrl(id, endpoint) ?? path : path;
    } catch {
        return path;
    }
}

export function clearGDriveUrlCache(): void {
    // Kept for older callers. Worker URLs need no local token cache.
}
