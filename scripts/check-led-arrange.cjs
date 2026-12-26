// Offline geometry only. No DOM, project files, storage or 3D renderer.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./offline-store.cjs');
const { dragLed, arrangeLed } = require('../src/lib/led-arrange.ts');

const tile = (objectId, x, y, w, h) => ({ objectId, x, y, w, h, enabled: true });
const layout = (rects, canvasWidth = 900, canvasHeight = 600) => ({ rects, canvasWidth, canvasHeight });
const box = ({x, y, w, h}) => [x, y, w, h];
function boxes(result) {
    assert.equal(result.error, undefined);
    return result.rects.map(box);
}
function rejected(board, result) {
    assert.ok(result.error);
    assert.equal(result.rects, board.rects);
    assert.deepEqual(result.guides, []);
}
const a = tile('a', 20, 30, 100, 50);
const b = tile('b', 350, 140, 100, 80);
const pair = layout([a, b]);
const single = layout([tile('x', 100, 100, 120, 60)]);
const free = { snap: false };

test('a group moves by a single integral delta, constrains as a unit, and never mutates input', () => {
    const board = layout(Object.freeze([
        Object.freeze({ ...a, enabled: false, extra: 'kept' }), Object.freeze(b), Object.freeze(tile('c', 600, 90, 70, 22)),
    ]));
    const ids = ['b', 'a'];
    assert.equal(dragLed(board, ids, 'move', 0, 0).rects, board.rects);
    const move = dragLed(board, ids, 'move', 4.8, -2.3, free);
    assert.deepEqual(boxes(move), [[25, 28, 100, 50], [355, 138, 100, 80], [600, 90, 70, 22]]);
    assert.equal(move.rects[0].enabled, false);
    assert.equal(move.rects[0].extra, 'kept');
    assert.equal(move.rects[2], board.rects[2]);
    assert.deepEqual(boxes(dragLed(pair, ids, 'move', -400, 1000)), [[0, 410, 100, 50], [330, 520, 100, 80]]);
    assert.deepEqual(boxes(dragLed(pair, ids, 'move', -400, 1000, {allowOverflow: true})),
        [[-380, 1030, 100, 50], [-50, 1140, 100, 80]]);
});

test('snapping distinguishes custom guides, canvas, neighbours, centres and grid, with a bypass', () => {
    const move = (dx, dy, opts) => dragLed(pair, ['a'], 'move', dx, dy, opts);
    const neighbour = move(227, 107);
    assert.deepEqual(boxes(neighbour)[0], [250, 140, 100, 50]);
    assert.deepEqual(neighbour.guides, [
        {axis: 'x', value: 350, source: 'slice'}, {axis: 'y', value: 140, source: 'slice'},
    ]);
    assert.deepEqual(move(778, 0).guides, [{axis: 'x', value: 900, source: 'canvas'}]);
    assert.deepEqual(move(378, 0).guides, [{axis: 'x', value: 450, source: 'canvas'}]);
    assert.deepEqual(move(327, 0, {guides: { x: [350] }}).guides, [{axis: 'x', value: 350, source: 'guide'}]);
    assert.deepEqual(move(0, 123).guides, [{axis: 'y', value: 180, source: 'slice'}]);
    assert.deepEqual(move(75, 21, {grid: 50}).guides, [
        {axis: 'x', value: 100, source: 'grid'}, {axis: 'y', value: 50, source: 'grid'},
    ]);
    assert.deepEqual(move(75, 21, {grid: 50, tolerance: .2}).guides, []);
    assert.deepEqual(move(75, 21, {tolerance: NaN}).guides, []);
    assert.deepEqual(boxes(move(227, 107, {grid: 50, guides: {x: [247]}, snap: false}))[0], [247, 137, 100, 50]);
    assert.deepEqual(move(227, 107, {tolerance: 2}).guides, []);
    // A horizontal nudge can't move a nearly-aligned vertical edge.
    assert.equal(move(227, 0, {guides: {y: [32]}}).rects[0].y, a.y);
});

test('all eight handles preserve the opposite edge and enforce positive sizes', () => {
    const expected = {
        n: [100, 115, 120, 45], ne: [100, 115, 130, 45], e: [100, 100, 130, 60], se: [100, 100, 130, 75],
        s: [100, 100, 120, 75], sw: [110, 100, 110, 75], w: [110, 100, 110, 60], nw: [110, 115, 110, 45],
    };
    for (const [handle, want] of Object.entries(expected)) {
        assert.deepEqual(boxes(dragLed(single, ['x'], handle, 10, 15, free))[0], want, handle);
    }
    assert.deepEqual(boxes(dragLed(single, ['x'], 'nw', 1000, 1000, free))[0], [219, 159, 1, 1]);
    assert.deepEqual(boxes(dragLed(single, ['x'], 'nw', -1000, -1000, free))[0], [0, 0, 220, 160]);
    assert.deepEqual(boxes(dragLed(single, ['x'], 'n', 30, 0))[0], [100, 100, 120, 60]);
    const snapped = dragLed(pair, ['a'], 'se', 228, 58);
    assert.deepEqual(boxes(snapped)[0], [20, 30, 330, 110]);
    assert.deepEqual(snapped.guides.map(g => g.value), [350, 140]);
});

test('aspect lock anchors corners or centres and resolves competing snaps without stretching', () => {
    const lock = {snap: false, lockAspect: true};
    assert.deepEqual(boxes(dragLed(single, ['x'], 'nw', -60, -7, lock))[0], [40, 70, 180, 90]);
    assert.deepEqual(boxes(dragLed(single, ['x'], 'e', 30, -3, lock))[0], [100, 93, 150, 75]);
    assert.deepEqual(boxes(dragLed(single, ['x'], 'n', 0, -10, lock))[0], [90, 90, 140, 70]);
    const small = layout(single.rects, 300, 200);
    assert.deepEqual(boxes(dragLed(small, ['x'], 'se', 600, 100, lock))[0], [100, 100, 200, 100]);
    const hit = dragLed(single, ['x'], 'se', 63, 30, {lockAspect: true, guides: {x: [280], y: [196]}});
    assert.deepEqual(boxes(hit)[0], [100, 100, 180, 90]);
    assert.deepEqual(hit.guides, [{axis: 'x', value: 280, source: 'guide'}]);
});

test('shared boundaries stay joined during group resize, with or without aspect lock', () => {
    const board = layout([tile('a', 50, 10, 17, 39), tile('b', 67, 10, 27, 39), tile('c', 94, 10, 63, 39)], 211, 88);
    for (const lockAspect of [true, false]) for (const handle of ['nw','ne','se','sw','n','s','e','w']) {
        for (let d = -239; d <= 239; d += 11) {
            const result = dragLed(board, ['c', 'b', 'a'], handle, d, -d / 2, {lockAspect, grid: 13});
            const rects = boxes(result);
            for (const [x, y, w, h] of rects) {
                assert.ok([x, y, w, h].every(Number.isInteger));
                assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 211 && y + h <= 88);
            }
            assert.equal(rects[0][0] + rects[0][2], rects[1][0]);
            assert.equal(rects[1][0] + rects[1][2], rects[2][0]);
        }
    }
});

test('single alignment uses the canvas, multi-selection uses the union', () => {
    for (const [action, want] of Object.entries({
        left: [0, 30], right: [800, 30], top: [20, 0], bottom: [20, 550], centerX: [400, 30], centerY: [20, 275],
    })) assert.deepEqual(boxes(arrangeLed(pair, ['a'], action))[0].slice(0, 2), want);
    assert.deepEqual(boxes(arrangeLed(pair, ['a','b'], 'bottom')), [[20, 170, 100, 50], [350, 140, 100, 80]]);
    assert.deepEqual(boxes(arrangeLed(pair, ['a','b'], 'centerX')), [[185, 30, 100, 50], [185, 140, 100, 80]]);
});

test('equal spacing keeps outer edges and rounds cumulative gaps, including mixed sizes', () => {
    const board = layout([tile('a', 11, 13, 20, 30), tile('b', 80, 45, 30, 34), tile('c', 132, 220, 40, 40)]);
    const ids = ['c','b','a'];
    assert.deepEqual(boxes(arrangeLed(board, ids, 'distributeX'))[1], [67, 45, 30, 34]);
    assert.deepEqual(boxes(arrangeLed(board, ids, 'distributeY'))[1], [80, 115, 30, 34]);
    assert.deepEqual(boxes(arrangeLed(board, ids, 'row', {gap: 4})),
        [[89,13,20,30], [55,13,30,34], [11,13,40,40]]);
    assert.deepEqual(boxes(arrangeLed(board, ids, 'column', {gap: 4})),
        [[11,95,20,30], [11,57,30,34], [11,13,40,40]]);
    rejected(pair, arrangeLed(pair, ['a','b'], 'distributeX'));
});

test('wrap uses native sizes, leaves a gap, skips occupied regions and fails atomically when full', () => {
    const rows = [tile('a', 0, 0, 50, 10), tile('b', 0, 0, 50, 10), tile('c', 0, 0, 50, 10)];
    const ids = ['a','b','c'];
    const fixed = tile('fixed', 0, 0, 40, 20);
    const board = layout([...rows, fixed], 110, 70);
    assert.deepEqual(boxes(arrangeLed(board, ids, 'wrap', {gap: 5})),
        [[45,0,50,10], [45,15,50,10], [0,30,50,10], box(fixed)]);
    const blocked = layout([...rows, tile('fixed', 0, 0, 110, 10)], 110, 25);
    rejected(blocked, arrangeLed(blocked, ids, 'wrap', {gap: 5}));
    assert.deepEqual(boxes(arrangeLed(blocked, ids, 'wrap', {gap: 5, allowOverflow: true})).slice(0,3),
        [[0,15,50,10], [55,15,50,10], [0,30,50,10]]);
    rejected(board, arrangeLed(board, ids, 'row', {gap: 5}));
});

test('invalid or ambiguous selections leave the source array untouched', () => {
    const duplicate = layout([a, a]);
    rejected(duplicate, dragLed(duplicate, ['a'], 'move', 1, 0));
    rejected(pair, dragLed(pair, ['a'], 'move', Infinity, 0));
    rejected(pair, arrangeLed(pair, ['a','missing'], 'left'));
    rejected(pair, arrangeLed(pair, [], 'wrap'));
    rejected(pair, arrangeLed(pair, ['a'], 'row', {gap: -1}));
    rejected(pair, arrangeLed(pair, ['a'], 'column', {gap: .5}));
    rejected(pair, arrangeLed({...pair, canvasWidth: 0}, ['a'], 'left'));
    // A legacy crop outside the canvas may be intentional. An east drag
    // cannot silently change its Y or height to bring it back inside.
    const bleed = layout([tile('a', 20, -10, 40, 40)]);
    rejected(bleed, dragLed(bleed, ['a'], 'e', 12, 0, free));
    assert.deepEqual(boxes(dragLed(bleed, ['a'], 'e', 12, 0, {...free, allowOverflow: true})), [[20, -10, 52, 40]]);
});

test('tile covers odd canvases including a short last row and respects the selected subset',()=>{
    for (let n=1;n<=25;n++) {
        const items=Array.from({length:n},(_,i)=>tile('p'+i,0,0,100,80));
        const fixed=tile('fixed',0,0,8,8);
        const board=layout([...items,fixed],1871,601);
        const result=arrangeLed(board,items.map(r=>r.objectId),'tile');
        assert.equal(result.error,undefined);
        assert.equal(result.rects.at(-1),fixed);
        const rows=result.rects.slice(0,-1);
        assert.equal(rows.reduce((total,r)=>total+r.w*r.h,0),1871*601);
        for (const [i,r] of rows.entries()) {
            for (const v of rows.slice(i+1)) assert.ok(r.x+r.w<=v.x||v.x+v.w<=r.x||r.y+r.h<=v.y||v.y+v.h<=r.y);
        }
    }
    const tooSmall=layout([a,b],1,1);
    rejected(tooSmall,arrangeLed(tooSmall,['a','b'],'tile'));
    rejected(pair,arrangeLed(pair,['a','b'],'tile',{gap:1000}));
});
