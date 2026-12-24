import { NextResponse } from 'next/server';
import { getDriveClient } from '@/lib/drive';

// 記憶體快取以防在分享頁面被頻繁重新載入造成 Google Drive API 率限制
const cache = new Map<string, { data: object; timestamp: number }>();
const CACHE_TTL = 30000; // 30 seconds

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const folderId = searchParams.get('folderId');

    if (!folderId || !/^[a-zA-Z0-9_-]+$/.test(folderId)) {
      return NextResponse.json({ error: 'folderId is required' }, { status: 400 });
    }

    // 檢查快取
    const cached = cache.get(folderId);
    if (!searchParams.has('t') && cached && Date.now() - cached.timestamp < CACHE_TTL) {
       return NextResponse.json(cached.data);
    }

    const drive = getDriveClient();
    
    // Get Folder details
    const folderRes = await drive.files.get({
        fileId: folderId,
        fields: 'id, name, createdTime',
        supportsAllDrives: true, // Workspace 共用雲端硬碟(Shared Drive)必要
    });
    
    const folder = {
        id: folderRes.data.id,
        name: folderRes.data.name,
        createdTime: folderRes.data.createdTime
    };

    // Get videos and images in the folder
    type DriveFile = { id?: string | null; name?: string | null; thumbnailLink?: string | null; createdTime?: string | null; size?: string | null };
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const res = await drive.files.list({
        pageToken,
        q: `'${folderId}' in parents and (mimeType contains 'video/' or mimeType contains 'image/') and trashed = false`,
        fields: 'nextPageToken,incompleteSearch,files(id, name, thumbnailLink, createdTime, size)',
        spaces: 'drive',
        pageSize: 100,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      // A partial response must never replace a complete list with saved Cues.
      if (res.data.incompleteSearch) throw new Error('Incomplete Drive listing');
      files.push(...(res.data.files || []));
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken);

    // Sort files naturally by name (e.g. 01, 02, 03... 10)
    files.sort((a, b) => {
        const nameA = a.name || '';
        const nameB = b.name || '';
        return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
    });
    
    const videos = files.map(file => ({
      id: file.id,
      name: file.name,
      thumbnail_url: file.thumbnailLink,
      createdTime: file.createdTime,
      size: file.size,
    }));

    const resultData = { folder, videos };
    cache.set(folderId, { data: resultData, timestamp: Date.now() });

    return NextResponse.json(resultData, {
      headers: {
        'Cache-Control': 'public, max-age=60, s-maxage=120, stale-while-revalidate=300',
      },
    });
  } catch (error) {
    console.error('Drive Sync Error:', error);
    const status = Number((error as { status?: number } | null)?.status);
    return NextResponse.json({ error: 'Failed to sync drive folder: ' + (error instanceof Error ? error.message : String(error)) },
      { status: Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500 });
  }
}
