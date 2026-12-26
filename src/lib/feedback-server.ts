import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import {
    FEEDBACK_GUIDE_LIMIT, FEEDBACK_NAME_LIMIT, FEEDBACK_TEXT_LIMIT, FEEDBACK_TIME_LIMIT_MS,
    type FeedbackCommand, type FeedbackGuide, type FeedbackNote, type FeedbackResult,
    type FeedbackSettings, type FeedbackSettingsCommand,
} from './feedback';
import { parseFeedbackInk } from './feedback-ink';

export class FeedbackError extends Error {
    constructor(public status: number, message: string, public code?: 'FEEDBACK_DISABLED') { super(message); }
}

const unavailable = () => new FeedbackError(503, '無法讀取原有留言，已保留原資料。請聯絡專案管理者。');
const conflict = () => new FeedbackError(409, '這則內容已變更，請重新整理留言板後確認。');
const full = () => new FeedbackError(413, '這支影片的留言板空間不足，請聯絡作者整理留言。');
const invalid = () => new FeedbackError(400, '留言資料格式不正確。');
const restricted = () => new FeedbackError(403, '你沒有修改這則內容的權限。');

export function validDriveId(value: unknown): value is string {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value) && !/^__.*__$/.test(value);
}

function validNoteId(id: unknown): id is string {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(id);
}

function clean(value: unknown, max: number, label: string): string {
    if (typeof value !== 'string') throw invalid();
    if (value.length > max) throw new FeedbackError(400, label + '最多 ' + max + ' 字。');
    // Preserve emoji joiners and newlines, but reject an invisible-only entry.
    const text = value.replace(/\r\n?/g, '\n').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,
        c => c === '\n' || c === '\t' ? c : '').trim();
    if (text && !/[^\s\p{Default_Ignorable_Code_Point}]/u.test(text)) throw invalid();
    return text;
}

function timestamp(value: unknown): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw invalid();
    return value;
}

export function parseSettingsCommand(value: unknown): FeedbackSettingsCommand {
    if (!value || typeof value !== 'object') throw invalid();
    const { action, projectId, enabled, revision } = value as Record<string, unknown>;
    if (!validDriveId(projectId)) throw invalid();
    if (action === 'read') return { action, projectId };
    if (action !== 'toggle' || typeof enabled !== 'boolean') throw invalid();
    return { action, projectId, enabled, revision: timestamp(revision) };
}

type Scope = Pick<FeedbackCommand, 'projectId' | 'driveFileId'>;
type NewNote = Pick<FeedbackNote, 'id' | 'name' | 'text' | 'atMs' | 'ink' | 'parentId'>;
type Command = Scope & (
    | { action: 'read'; revision?: number }
    | ({ action: 'add' } & NewNote)
    | { action: 'guide'; updatedAt: number; text: string }
    | { action: 'edit'; id: string; updatedAt: number; text: string }
    | { action: 'resolve'; id: string; updatedAt: number; resolved: boolean }
    | { action: 'remove'; id: string; updatedAt: number }
);

// Accept only the fields of the requested action. Neither a display name nor
// a client-supplied role, timestamp, document path or URL conveys authority.
export function parseCommand(raw: unknown): Command {
    if (!raw || typeof raw !== 'object') throw invalid();
    const r = raw as Record<string, unknown>;
    const { projectId, driveFileId, action, id } = r;
    if (!validDriveId(projectId) || !validDriveId(driveFileId)) throw invalid();
    const scope = { projectId, driveFileId };
    if (action === 'read') return { ...scope, action, revision: r.revision === undefined ? undefined : timestamp(r.revision) };
    if (action === 'guide') {
        return { ...scope, action, updatedAt: timestamp(r.updatedAt), text: clean(r.text, FEEDBACK_GUIDE_LIMIT, '觀看說明') };
    }
    if (!validNoteId(id)) throw invalid();
    if (action === 'add') {
        const name = clean(r.name, FEEDBACK_NAME_LIMIT, '名字').replace(/\s+/gu, ' ');
        const text = clean(r.text === undefined ? '' : r.text, FEEDBACK_TEXT_LIMIT, '留言');
        const atMs = r.atMs == null ? null : timestamp(r.atMs);
        const parentId = r.parentId ?? null;
        if (!name) throw new FeedbackError(400, '請先填寫名字。');
        if (atMs !== null && atMs > FEEDBACK_TIME_LIMIT_MS) throw invalid();
        if (parentId !== null && (!validNoteId(parentId) || atMs !== null || r.ink != null)) throw invalid();
        const ink = r.ink == null ? null : parseFeedbackInk(r.ink);
        if (r.ink != null && (!ink || atMs === null)) {
            throw new FeedbackError(400, '請確認標記的時間與筆畫，或簡化後再送出。');
        }
        if (!text && !ink) throw new FeedbackError(400, '請輸入留言或畫上標記。');
        return { ...scope, action, id, name, text, atMs, parentId, ink };
    }
    const updatedAt = timestamp(r.updatedAt);
    if (action === 'remove') return { ...scope, action, id, updatedAt };
    if (action === 'edit') return { ...scope, action, id, updatedAt, text: clean(r.text, FEEDBACK_TEXT_LIMIT, '留言') };
    if (action === 'resolve' && typeof r.resolved === 'boolean') return { ...scope, action, id, updatedAt, resolved: r.resolved };
    throw invalid();
}

type StoredNote = Omit<FeedbackNote, 'mine'> & { owner: string };
type Board = {
    revision: number;
    lastChange: number;
    guide: FeedbackGuide | null;
    notes: StoredNote[];
    deleted: string[];
    writes: [number, string][];
};

function encryptionContext(id: string, domain: string) {
    // Keep this server-only key stable across deployments. Changing it requires
    // re-encrypting previously saved boards before switching the environment.
    const secret = process.env.STAGEPV_FEEDBACK_SECRET ?? process.env.AUTH_SECRET;
    if (!secret || Buffer.byteLength(secret.trim(), 'utf8') < 32) {
        throw new FeedbackError(503, '留言板尚未設定完成，影片可照常播放。');
    }
    const aad = Buffer.from(domain + '/' + id);
    const key = Buffer.from(hkdfSync('sha256', secret, '', aad, 32));
    return { id, key, aad };
}
type EncryptionContext = ReturnType<typeof encryptionContext>;

export function feedbackContext(scope: Scope, token: string | null, canAuthor: boolean) {
    if (token !== null && !/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw invalid();
    const scopeId = JSON.stringify([scope.projectId, scope.driveFileId]);
    const id = createHash('sha256').update(scopeId).digest('hex');
    const owner = token ? createHash('sha256').update(id).update(token).digest('hex') : '';
    return { ...encryptionContext(id, 'stagepv-feedback-v1'), owner, canAuthor };
}
type Context = ReturnType<typeof feedbackContext>;

// The existing Firebase client is used on the server too. Keep the contents
// opaque at rest and bind them to this project AND Drive file. A corrupt
// document, old key or cross-film copy must never become a new empty board.
function decrypt(data: unknown, ctx: EncryptionContext): unknown {
    try {
        const d = data as { version: unknown; payload: unknown };
        if (d.version !== 1 || typeof d.payload !== 'string') throw unavailable();
        const bytes = Buffer.from(d.payload, 'base64');
        if (bytes.length <= 28 || bytes.toString('base64') !== d.payload) throw unavailable();
        const decipher = createDecipheriv('aes-256-gcm', ctx.key, bytes.subarray(0, 12));
        decipher.setAAD(ctx.aad);
        decipher.setAuthTag(bytes.subarray(12, 28));
        const clear = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
        return JSON.parse(clear.toString('utf8'));
    } catch {
        throw unavailable();
    }
}

function encrypt(json: string, ctx: EncryptionContext) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', ctx.key, iv);
    cipher.setAAD(ctx.aad);
    const bytes = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    return { version: 1, payload: Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64') };
}

// The project itself is edited by the client, so it cannot grant access.
// No setting document means closed, including for all existing projects.
export function feedbackSettingsId(projectId: string) {
    return createHash('sha256').update(projectId).digest('hex');
}

function settingsContext(projectId: string) {
    return encryptionContext(feedbackSettingsId(projectId), 'stagepv-feedback-settings-v1');
}

export function readFeedbackSettings(data: unknown, projectId: string, canAuthor: boolean): FeedbackSettings {
    if (data === undefined) return { enabled: false, revision: 0, canAuthor };
    const value = decrypt(data, settingsContext(projectId)) as Partial<FeedbackSettings>;
    if (typeof value?.enabled !== 'boolean' || typeof value.revision !== 'number' ||
        !Number.isSafeInteger(value.revision) || value.revision < 1) throw unavailable();
    return { enabled: value.enabled, revision: value.revision, canAuthor };
}

export function sealFeedbackSettings(projectId: string, enabled: boolean, revision: number) {
    return encrypt(JSON.stringify({ enabled, revision }), settingsContext(projectId));
}

function openBoard(data: unknown, ctx: Context): Board {
    if (data === undefined) return { revision: 0, lastChange: 0, notes: [], guide: null, deleted: [], writes: [] };
    const b = decrypt(data, ctx) as Board;
    if (!Number.isSafeInteger(b?.revision) || !Number.isSafeInteger(b.lastChange) || !Array.isArray(b.notes) ||
        !Array.isArray(b.deleted) || !Array.isArray(b.writes)) throw unavailable();
    return b;
}

function sealBoard(board: Board, ctx: Context, adding: boolean) {
    const json = JSON.stringify(board);
    // Leave room for Base64 expansion, Firestore metadata and moderation.
    if (Buffer.byteLength(json) > (adding ? 655 : 700) * 1024) throw full();
    return encrypt(json, ctx);
}

function owns(n: StoredNote, ctx: Context) {
    return !n.removed && !!ctx.owner && n.owner === ctx.owner && (!n.author || ctx.canAuthor);
}

function updateBoard(b: Board, c: Exclude<Command, { action: 'read' }>, ctx: Context, now: number) {
    if (c.action === 'guide') {
        if (!ctx.canAuthor) throw restricted();
        if ((b.guide?.updatedAt ?? 0) !== c.updatedAt) throw conflict();
        if ((b.guide?.text ?? '') === c.text) return false;
        b.guide = c.text ? { text: c.text, updatedAt: now } : null;
        return true;
    }
    const existing = b.notes.find(n => n.id === c.id);
    if (c.action === 'add') {
        if (!ctx.owner) throw invalid();
        if (existing) {
            // The browser may retry an acknowledged write after losing its HTTP response.
            if (owns(existing, ctx) && existing.parentId === c.parentId && existing.name === c.name &&
                existing.text === c.text && existing.atMs === c.atMs && JSON.stringify(existing.ink) === JSON.stringify(c.ink)) {
                return false;
            }
            throw conflict();
        }
        if (b.deleted.includes(c.id)) throw conflict();
        if (c.parentId && !b.notes.some(n => n.id === c.parentId && !n.parentId && !n.removed)) throw conflict();
        if (b.notes.length >= 1000) throw full();
        b.notes.push({
            id: c.id, name: c.name, text: c.text, atMs: c.atMs, ink: c.ink, parentId: c.parentId,
            createdAt: now, updatedAt: now, author: ctx.canAuthor, owner: ctx.owner, resolved: false,
        });
        return true;
    }
    if (!existing || existing.removed || existing.updatedAt !== c.updatedAt) throw conflict();
    if (c.action === 'resolve') {
        if (!ctx.canAuthor) throw restricted();
        if (existing.parentId) throw invalid();
        if (c.resolved === existing.resolved) return false;
        existing.resolved = c.resolved;
    } else if (c.action === 'edit') {
        if (!owns(existing, ctx)) throw restricted();
        if (!c.text && !existing.ink) throw new FeedbackError(400, '留言內容不能空白。');
        if (existing.text === c.text) return false;
        existing.text = c.text;
    } else {
        if (!owns(existing, ctx) && !ctx.canAuthor) throw restricted();
        // Preserve other people's replies but forget the original content.
        Object.assign(existing, { removed: true, owner: '', name: '', text: '', author: false, ink: null });
        const parentIds = new Set(b.notes.filter(n => !n.removed).map(n => n.parentId));
        b.notes = b.notes.filter(n => {
            if (!n.removed || parentIds.has(n.id)) return true;
            b.deleted.push(n.id);
            return false;
        });
        b.deleted = b.deleted.slice(-256);
    }
    existing.updatedAt = now;
    return true;
}

// Pure apart from random IV generation. Each Firestore retry re-evaluates
// revisions, actor permissions and the shared rolling budget on the latest data.
export function applyFeedback(data: unknown, command: Command, ctx: Context, time = Date.now()): {
    result: FeedbackResult;
    write?: ReturnType<typeof sealBoard>;
} {
    const b = openBoard(data, ctx);
    let write;
    if (command.action === 'read') {
        if (command.revision === b.revision) {
            return { result: { unchanged: true, revision: b.revision, canAuthor: ctx.canAuthor } };
        }
    } else {
        const now = Math.max(time, b.lastChange + 1);
        if (updateBoard(b, command, ctx, now)) {
            b.writes = b.writes.filter(([at]) => now - at < 60_000);
            if (!ctx.canAuthor) {
                if (b.writes.length >= 96 || b.writes.filter(([, owner]) => owner === ctx.owner).length >= 16) {
                    throw new FeedbackError(429, '留言太密集，請稍後再試。');
                }
                b.writes.push([now, ctx.owner]);
            }
            b.lastChange = now;
            b.revision++;
            write = sealBoard(b, ctx, command.action === 'add');
        }
    }
    const notes = b.notes.map(n => {
        const { owner, ...visible } = n;
        return { ...visible, mine: !!owner && owns(n, ctx) };
    });
    return { result: { revision: b.revision, canAuthor: ctx.canAuthor, guide: b.guide, notes }, write };
}
