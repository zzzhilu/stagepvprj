// node --test scripts/check-feedback.cjs
// Exercise the real Next handler and board reducer against in-memory fixtures.
// Never initialize a project, use actual credentials, or make network requests.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
require('./offline-store.cjs');

global.fetch = () => { throw Error('Unexpected network request'); };
process.env.ADMIN_PASSWORD = randomUUID();
process.env.AUTH_SECRET = randomBytes(32).toString('base64');
process.env.STAGEPV_FEEDBACK_SECRET = randomBytes(32).toString('base64');

const projects = new Map();
const docs = new Map();
const lookups = [];
const reads = [];
let writes = 0;
let nextContention;
let deniedBoard;
const snapshot = ref => {
    reads.push(ref);
    if (ref === deniedBoard) throw Object.assign(Error('private path ' + ref), { code: 'permission-denied' });
    return { exists: () => docs.has(ref), data: () => structuredClone(docs.get(ref)) };
};
function fixture(id, exports) {
    const filename = require.resolve(id);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
fixture('../src/lib/firebase.ts', { db: 'local-test' });
fixture('firebase/firestore', {
    doc(db, collection, id) {
        assert.equal(db, 'local-test');
        assert.ok(['projects', 'stage_feedback', 'stage_feedback_settings'].includes(collection));
        if (collection !== 'projects') assert.match(id, /^[a-f0-9]{64}$/);
        return collection + '/' + id;
    },
    getDocFromServer: async ref => snapshot(ref),
    runTransaction: async (_, callback) => {
        // A Firestore transaction can re-run after a conflicting commit.
        while (true) {
            const changes = new Map();
            const result = await callback({
                get: async ref => snapshot(ref),
                set: (ref, value) => {
                    assert.match(ref, /^stage_feedback(?:_settings)?\//);
                    changes.set(ref, value);
                },
            });
            if (nextContention) {
                const other = nextContention;
                nextContention = undefined;
                await other();
                continue;
            }
            for (const [ref, data] of changes) { docs.set(ref, data); ++writes; }
            return result;
        }
    },
});
fixture('../src/lib/drive.ts', {
    getDriveClient: () => ({ files: { get: async params => {
        lookups.push(params);
        return { data: { id: params.fileId, trashed: false, parents: ['bound'], mimeType: 'video/mp4' } };
    } } }),
});

const { POST } = require('../src/app/api/feedback/route.ts');
const { POST: settingsPost } = require('../src/app/api/feedback/settings/route.ts');
const auth = require('../src/lib/admin-auth-server.ts');
const { applyFeedback, parseCommand, feedbackContext, feedbackSettingsId, sealFeedbackSettings } =
    require('../src/lib/feedback-server.ts');
const origin = 'https://example.invalid';
const creator = randomUUID();
const guest = randomUUID();
const another = randomUUID();
const ink = {
    camera: { position: [0, 2, 6], quaternion: [0, 0, 0, 1], aspect: 16/9, fov: 50 },
    strokes: [{ tool: 'arrow', points: [350, 210, 2100, 2200], color: '#FFD166' }],
};
const settingsRef = id => 'stage_feedback_settings/' + feedbackSettingsId(id);
function project(folder = 'bound', enabled = true) {
    const projectId = randomUUID();
    const items = {
        gdriveFolders: { [projectId]: folder },
        gdriveVideos: ['a', 'b'].map(file => ({ id: randomUUID(), driveFileId: file, filename: '片.mp4', folderId: folder })),
        cues: [{ id: 'initial' }], name: '示範案',
    };
    projects.set(projectId, structuredClone(items));
    docs.set('projects/' + projectId, items);
    if (enabled) docs.set(settingsRef(projectId), sealFeedbackSettings(projectId, true, 1));
    return { projectId, driveFileId: 'a' };
}
async function call(body, actor = guest, status = 200, overrides = {}, handler = POST) {
    const headers = {
        Origin: origin, 'Content-Type': 'application/json;charset=UTF-8', 'sec-fetch-site': 'same-origin',
        ...(actor && handler === POST && { 'x-feedback-actor': actor }),
        ...(actor === creator && { 'x-admin-token': auth.makeAdminToken() }),
        ...overrides,
    };
    const request = new Request(origin + '/api/feedback' + (handler === POST ? '' : '/settings'), {
        method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const response = await handler(request);
    assert.equal(response.status, status);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const data = await response.json();
    if (status !== 200) assert.equal(typeof data.error, 'string');
    return data;
}
const settings = (p, actor, status, command = {}, headers) =>
    call({ projectId: p.projectId, action: 'read', ...command }, actor, status, headers, settingsPost);
const toggle = (enabled, revision) => ({ action: 'toggle', enabled, revision });
const read = p => ({ ...p, action: 'read' });
const add = (p, text, extra) => ({ ...p, action: 'add', name: '小林', id: randomUUID(), text, ...extra });
const scoped = (p, note) => ({ ...p, id: note.id, updatedAt: note.updatedAt });

test('empty reads do not write; notes and drawings belong to the exact project and file', async () => {
    const p = project(), empty = await call(read(p), null);
    assert.deepEqual(empty, { revision: 0, canAuthor: false, guide: null, notes: [] });
    assert.equal(writes, 0);
    const item = add(p, '', { atMs: 0, ink, author: true, resolved: true, owner: 'other' });
    const first = await call(item);
    assert.equal(first.notes[0].mine, true);
    assert.equal(first.notes[0].author, false);
    assert.equal(first.notes[0].resolved, false);
    assert.equal(first.notes[0].atMs, 0);
    assert.deepEqual(first.notes[0].ink, ink);
    assert.equal(first.notes[0].owner, undefined);
    const count = writes;
    assert.deepEqual(await call(item), first);
    await call(item, another, 409);
    await call({ ...item, text: 'different' }, guest, 409);
    assert.equal(writes, count);
    assert.deepEqual(await call({ ...read(p), revision: first.revision }),
        { revision: first.revision, canAuthor: false, unchanged: true });
    assert.equal((await call(read(p), another)).notes[0].mine, false);
    assert.equal((await call(read({ ...p, driveFileId: 'b' }))).notes.length, 0);
    assert.equal((await call(read(project()))).notes.length, 0);
    assert.deepEqual(docs.get('projects/' + p.projectId), projects.get(p.projectId));
    const raw = docs.get('stage_feedback/' + feedbackContext(p, guest, false).id);
    assert.deepEqual(Object.keys(raw).sort(), ['payload', 'version']);
    for (const value of [p.projectId, guest, '小林', '#FFD166']) assert.ok(!JSON.stringify(raw).includes(value));
});

test('a guest can edit only their own comment; admin can moderate but cannot reword it', async () => {
    const p = project();
    const original = (await call(add(p, '  改這裡  '))).notes[0];
    assert.equal(original.text, '改這裡');
    assert.equal(original.atMs, null);
    const edit = { ...scoped(p, original), action: 'edit', text: '  右側\n  LED ' };
    await call(edit, another, 403);
    await call(edit, creator, 403);
    const changed = (await call(edit)).notes[0];
    assert.equal(changed.text, '右側\n  LED');
    await call({ ...edit, text: 'stale' }, guest, 409);
    await call({ ...edit, action: 'remove' }, guest, 409);
    const remove = { ...scoped(p, changed), action: 'remove' };
    await call(remove, another, 403);
    assert.equal((await call(remove, creator)).notes.length, 0);
});

test('authors use server-validated admin tokens, never a name or a gear password', async () => {
    const p = project(), guide = { ...p, action: 'guide', text: '從左側看進場', updatedAt: 0 };
    await call(guide, guest, 403, { 'x-admin-token': randomUUID() });
    await call({ ...guide, author: true, clientEditMode: true }, guest, 403);
    const board = await call(guide, creator);
    assert.equal(board.canAuthor, true);
    assert.equal((await call(read(p))).guide.text, guide.text);
    await call({ ...guide, text: '' }, creator, 409);
    assert.equal((await call({ ...guide, updatedAt: board.guide.updatedAt, text: '' }, creator)).guide, null);
    const note = (await call(add(p, '請看右上角', { atMs: 3200 }), creator)).notes[0];
    assert.equal(note.author, true);
    const view = await call(read(p), creator, 200, { 'x-admin-token': 'expired' });
    assert.equal(view.canAuthor, false);
    assert.equal(view.notes[0].mine, false);
    await call({ ...scoped(p, note), action: 'remove' }, creator, 403, { 'x-admin-token': 'expired' });
    const resolve = { ...scoped(p, note), action: 'resolve', resolved: true };
    await call(resolve, guest, 403);
    const solved = (await call(resolve, creator)).notes[0];
    assert.equal(solved.resolved, true);
    assert.equal((await call({ ...resolve, updatedAt: solved.updatedAt, resolved: false }, creator)).notes[0].resolved, false);
});

test('parallel posts survive retries and removing the root leaves other reviewers’ responses', async () => {
    const p = project(), root = add(p, '調亮', { atMs: 1100 }), later = add(p, '前景');
    nextContention = () => call(later, another);
    const board = await call(root);
    assert.equal(board.revision, 2);
    assert.deepEqual(board.notes.map(n => n.text), ['前景', '調亮']);
    const reply = add(p, '收到', { parentId: root.id });
    const replies = await call(reply, another);
    assert.deepEqual(await call(reply, another), replies);
    await call(add(p, '巢狀', { parentId: reply.id }), guest, 409);
    await call(add(p, '跳轉', { parentId: reply.id, atMs: 5 }), guest, 400);
    await call({ ...scoped(p, replies.notes[2]), action: 'resolve', resolved: true }, creator, 400);
    const removed = await call({ ...scoped(p, board.notes[1]), action: 'remove' });
    assert.equal(removed.notes[1].removed, true);
    assert.equal(removed.notes[1].name, '');
    assert.equal(removed.notes[1].text, '');
    assert.equal(removed.notes[1].ink, null);
    assert.equal(removed.notes[2].text, '收到');
    await call(add(p, '新回覆', { parentId: root.id }), guest, 409);
    const end = await call({ ...scoped(p, replies.notes[2]), action: 'remove' }, another);
    assert.equal(end.notes.length, 1);
    await call(root, guest, 409);
});

test('freshly synced files use only parent metadata, never media; unbound files stay inaccessible', async () => {
    const p = project(), fresh = { ...p, driveFileId: randomUUID() };
    const before = lookups.length;
    await call(read(fresh));
    await call(add(fresh, '排練'));
    assert.deepEqual(lookups.slice(before), [
        { fileId: fresh.driveFileId, fields: 'id,parents,trashed,mimeType', supportsAllDrives: true },
    ]);
    await call(read({ ...project('other'), driveFileId: fresh.driveFileId }), guest, 404);
    await call(read({ ...project(''), driveFileId: fresh.driveFileId }), guest, 404);
    await call(read({ ...p, projectId: 'missing' }), guest, 403);
    docs.get('projects/' + p.projectId).gdriveVideos[0].filename = 'art.png';
    await call(read(p), guest, 404);
    assert.equal(lookups.length, before + 2);
});

test('origin, content type, bounded JSON, ownership, text and drawing gates', async () => {
    const p = project(), item = add(p, 'ok');
    const count = writes;
    await call(item, guest, 403, { Origin: 'https://other.invalid' });
    await call(item, guest, 403, { 'sec-fetch-site': 'cross-site' });
    await call(item, guest, 415, { 'Content-Type': 'text/plain' });
    await call('bad', guest, 400);
    await call('x'.repeat(42 * 1024), guest, 413);
    await call(item, 'too-short', 400);
    await call(item, null, 400);
    for (const patch of [
        { name: '\n\t  ' }, { name: '\u200b\u200d' }, { text: '' }, { id: '/' }, { projectId: '../another' },
        { driveFileId: '__hidden__' }, { text: 'x'.repeat(1001) }, { name: 'x'.repeat(33) },
        { atMs: -1 }, { atMs: 3.5 }, { atMs: 86_400_001 }, { ink }, { atMs: 42, ink: { ...ink, url: 'not allowed' } },
    ]) await call({ ...item, ...patch }, guest, 400);
    assert.equal(writes, count);
});

test('no silent reset on a damaged document, changed secret or cross-project copy', async () => {
    const p = project(), q = project(), command = parseCommand(add(p, '黑場'));
    const ctx = feedbackContext(p, guest, false);
    const { write } = applyFeedback(undefined, command, ctx);
    const other = feedbackContext(q, guest, false);
    assert.throws(() => applyFeedback(write, parseCommand(read(q)), other), { status: 503 });
    assert.throws(() => applyFeedback({ ...write, payload: write.payload.slice(1) }, command, ctx), { status: 503 });
    const firstSecret = process.env.STAGEPV_FEEDBACK_SECRET;
    try {
        process.env.STAGEPV_FEEDBACK_SECRET = randomUUID();
        assert.throws(() => applyFeedback(write, command, feedbackContext(p, guest, false)), { status: 503 });
        process.env.STAGEPV_FEEDBACK_SECRET = '短';
        await call(read(p), guest, 503);
        process.env.STAGEPV_FEEDBACK_SECRET = ' '.repeat(32);
        await call(read(p), guest, 503);
        process.env.STAGEPV_FEEDBACK_SECRET = '亮'.repeat(11);
        await call(read(project()));
    } finally { process.env.STAGEPV_FEEDBACK_SECRET = firstSecret; }
});

test('a database rules denial is not a guest login failure and leaks no database path', async () => {
    const p = project();
    deniedBoard = 'stage_feedback/' + feedbackContext(p, guest, false).id;
    const error = await call(read(p), guest, 503);
    assert.match(error.error, /管理者/);
    assert.doesNotMatch(error.error, /private path|stage_feedback/);
});

test('rate limit and idempotency share the transaction; a different name does not bypass the budget', () => {
    const p = project(), ctx = feedbackContext(p, guest, false);
    let current, last;
    for (let i = 0; i < 16; i++) {
        last = parseCommand(add(p, 'ok', { name: String(i) }));
        current = applyFeedback(current, last, ctx, 1_000 + i).write;
    }
    assert.equal(applyFeedback(current, last, ctx, 2_000).write, undefined);
    assert.throws(() => applyFeedback(current, parseCommand(add(p, 'too soon')), ctx, 2_000), { status: 429 });
    assert.ok(applyFeedback(current, parseCommand(add(p, 'ok')), ctx, 62_000).write);
});

test('a shared cap bounds guest traffic without blocking author moderation', () => {
    const p = project();
    let state;
    for (let i = 0; i < 96; i++) {
        const ctx = feedbackContext(p, randomUUID(), false);
        state = applyFeedback(state, parseCommand(add(p, 'ok')), ctx, 1000 + i).write;
    }
    const limited = feedbackContext(p, guest, false);
    assert.throws(() => applyFeedback(state, parseCommand(add(p, 'ok')), limited, 2000), { status: 429 });
    const admin = feedbackContext(p, creator, true);
    const first = applyFeedback(state, parseCommand(read(p)), admin).result.notes[0];
    const remove = parseCommand({ ...scoped(p, first), action: 'remove' });
    assert.equal(applyFeedback(state, remove, admin, 2000).result.notes.length, 95);
});

test('large drawings leave space to moderate; a rejected write leaves previous data intact', () => {
    const p = project(), admin = feedbackContext(p, creator, true);
    const largeInk = { ...ink, strokes: [{ ...ink.strokes[0], tool: 'pen', points: Array(3800).fill(10000) }] };
    let state, count = 0;
    assert.throws(() => {
        for (; count < 50; count++) {
            const note = parseCommand(add(p, '圖', { atMs: 20, ink: largeInk }));
            state = applyFeedback(state, note, admin).write;
            assert.ok(Buffer.byteLength(JSON.stringify(state)) < 1024 * 1024);
        }
    }, { status: 413 });
    const before = applyFeedback(state, parseCommand(read(p)), admin).result;
    assert.equal(before.notes.length, count);
    const remove = parseCommand({ ...scoped(p, before.notes[0]), action: 'remove' });
    assert.equal(applyFeedback(state, remove, admin).result.notes.length, count - 1);
});

test('new and old projects default closed without inspecting videos, boards or project fields', async () => {
    const p = project('bound', false);
    const unknown = { projectId: randomUUID() };
    const before = { reads: reads.length, lookups: lookups.length, writes };
    Object.assign(docs.get('projects/' + p.projectId), { feedbackEnabled: true, enabled: true });
    const closed = { enabled: false, revision: 0, canAuthor: false };
    assert.deepEqual(await settings(p), closed);
    assert.deepEqual(await settings(unknown), closed);
    assert.deepEqual(await settings(p, creator), { ...closed, canAuthor: true });
    assert.deepEqual(await settings(p, guest, 200, { canAuthor: true, enabled: true }), closed);
    const fresh = { ...p, driveFileId: randomUUID() };
    for (const command of [
        read(fresh), add(fresh, '隱藏'), { ...p, action: 'guide', text: '說明', updatedAt: 0 },
        { ...p, action: 'edit', id: randomUUID(), text: '修訂', updatedAt: 1 },
        { ...p, action: 'remove', id: randomUUID(), updatedAt: 1 },
        { ...p, action: 'resolve', id: randomUUID(), updatedAt: 1, resolved: true },
    ]) {
        assert.equal((await call(command, guest, 403)).code, 'FEEDBACK_DISABLED');
        assert.equal((await call(command, creator, 403)).code, 'FEEDBACK_DISABLED');
    }
    assert.equal(writes, before.writes);
    assert.equal(lookups.length, before.lookups);
    assert.ok(reads.slice(before.reads).every(ref => ref.startsWith('stage_feedback_settings/')));
});

test('only signed-in admin can toggle one existing project with an up-to-date revision', async () => {
    const p = project('bound', false), q = project('bound', false);
    const before = writes;
    await settings({ projectId: '' }, guest, 400);
    await settings(p, guest, 403, { ...toggle(true, 0), canAuthor: true, clientEditMode: true });
    await settings(p, creator, 403, toggle(true, 0), { 'x-admin-token': 'expired' });
    await settings(p, creator, 403, toggle(true, 0), { Origin: 'https://other.invalid' });
    await settings(p, creator, 400, toggle('true', 0));
    await settings(p, creator, 400, toggle(true));
    await settings({ projectId: randomUUID() }, creator, 404, toggle(true, 0));
    assert.equal(writes, before);
    assert.deepEqual(await settings(p, creator, 200, toggle(true, 0)), { enabled: true, revision: 1, canAuthor: true });
    await settings(p, creator, 409, toggle(false, 0));
    await settings(p, creator, 200, toggle(true, 1));
    assert.equal(writes, before + 1);
    assert.deepEqual(await settings(p, guest), { enabled: true, revision: 1, canAuthor: false });
    assert.equal((await settings(q)).enabled, false);
    assert.deepEqual(docs.get('projects/' + p.projectId), projects.get(p.projectId));
    const raw = docs.get(settingsRef(p.projectId));
    assert.deepEqual(Object.keys(raw).sort(), ['payload', 'version']);
    docs.set(settingsRef(q.projectId), raw);
    await settings(q, guest, 503);
    await settings(q, creator, 503, toggle(true, 0));
    await call(read(q), guest, 503);
    docs.set(settingsRef(q.projectId), { enabled: true, revision: 1 });
    await call(add(q, '偽造'), guest, 503);
    assert.equal(writes, before + 1);
});

test('disabling preserves all feedback and cancels racing read and write transactions', async () => {
    const p = project();
    await call({ ...p, action: 'guide', text: '從正面觀看', updatedAt: 0 }, creator);
    const board = await call(add(p, '原始留言', { atMs: 2000, ink }));
    const key = 'stage_feedback/' + feedbackContext(p, guest, false).id;
    const ciphertext = structuredClone(docs.get(key));
    nextContention = () => settings(p, creator, 200, toggle(false, 1));
    assert.equal((await call(add(p, '停用後禁止寫入'), guest, 403)).code, 'FEEDBACK_DISABLED');
    assert.deepEqual(await settings(p, creator), { enabled: false, revision: 2, canAuthor: true });
    assert.deepEqual(await settings(p, guest), await settings({ projectId: randomUUID() }, guest));
    assert.equal((await call(read(p), guest, 403)).code, 'FEEDBACK_DISABLED');
    await settings(p, creator, 200, toggle(true, 2));
    nextContention = () => settings(p, creator, 200, toggle(false, 3));
    assert.equal((await call(read(p), guest, 403)).code, 'FEEDBACK_DISABLED');
    await settings(p, creator, 200, toggle(true, 4));
    assert.deepEqual(await call(read(p)), board);
    assert.deepEqual(docs.get(key), ciphertext);
    assert.deepEqual(docs.get('projects/' + p.projectId), projects.get(p.projectId));
});
