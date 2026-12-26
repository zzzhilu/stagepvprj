import { driveStreamUrl } from './gdrive-direct';

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Origin, Range, Accept-Ranges, Content-Type',
    'Cache-Control': 'no-store',
};

export function driveOptions() {
    return new Response(null, { status: 204, headers: cors });
}

// 307 preserves the request method. Do not fetch, prebuffer or proxy a
// video from the application host even when the Worker is unavailable.
export function driveRedirect(fileId: string | null) {
    if (!fileId || !/^[A-Za-z0-9_-]+$/.test(fileId)) {
        return Response.json({ error: 'Invalid Drive file ID' }, { status: 400, headers: cors });
    }
    const url = driveStreamUrl(fileId);
    if (!url) return Response.json({ error: 'Drive stream is not configured' }, { status: 503, headers: cors });
    return new Response(null, { status: 307, headers: { ...cors, Location: url } });
}
