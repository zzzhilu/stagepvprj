import { ADMIN_TOKEN_HEADER } from '@/lib/admin-client';
import { hasConfiguredAdmin, isValidAdminToken } from '@/lib/admin-auth-server';
import { FeedbackError } from '@/lib/feedback-server';

const maxRequestBytes = 40 * 1024;
const invalid = () => new FeedbackError(400, '無法讀取留言資料。');
const tooLarge = () => new FeedbackError(413, '留言太大，請減少筆畫或文字。');

function sameOrigin(request: Request) {
    const origin = request.headers.get('origin');
    const site = request.headers.get('sec-fetch-site');
    if (!origin || origin === 'null' || (site && site !== 'same-origin')) return false;
    const url = new URL(request.url);
    // Next.js may normalize a local server URL to localhost instead of 127.0.0.1.
    const host = request.headers.get('host') || url.host;
    return origin === url.protocol + '//' + host;
}

async function readJson(request: Request): Promise<unknown> {
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        throw new FeedbackError(415, '留言板只接受 JSON 資料。');
    }
    if (Number(request.headers.get('content-length')) > maxRequestBytes) throw tooLarge();
    if (!request.body) throw invalid();
    // Bound chunked requests too, before decoding or parsing arbitrary input.
    const reader = request.body.getReader();
    const bytes = Buffer.alloc(maxRequestBytes);
    let length = 0;
    try {
        while (true) {
            const part = await reader.read();
            if (part.done) break;
            if (length + part.value.length > maxRequestBytes) {
                void reader.cancel().catch(() => {});
                throw tooLarge();
            }
            bytes.set(part.value, length);
            length += part.value.length;
        }
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    } catch (error) {
        throw error instanceof FeedbackError ? error : invalid();
    } finally {
        reader.releaseLock();
    }
}

export async function feedbackRequest<T>(request: Request, handle: (data: unknown, canAuthor: boolean) => Promise<T>) {
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    try {
        if (!sameOrigin(request)) throw new FeedbackError(403, '請在 StagePV 頁面開啟留言板。');
        const canAuthor = hasConfiguredAdmin() && isValidAdminToken(request.headers.get(ADMIN_TOKEN_HEADER));
        return Response.json(await handle(await readJson(request), canAuthor), { headers });
    } catch (error) {
        if (error instanceof FeedbackError) {
            return Response.json({ error: error.message, code: error.code }, { status: error.status, headers });
        }
        // Database permissions are a project setup issue, not a guest login prompt.
        const denied = (error as { code?: string })?.code === 'permission-denied';
        return Response.json({ error: denied ?
            '留言服務尚未開通，請聯絡專案管理者。影片可照常播放。' :
            '留言服務暫時無法使用，請稍後再試。' }, { status: 503, headers });
    }
}
