// Offline tests. No user data, browser, renderer, media or network access.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PerspectiveCamera, Vector3 } = require('three');
require('./offline-store.cjs');
const {
    parseFeedbackInk, fitInkFrame, INK_COLORS, INK_TOOLS, MAX_INK_POINTS, MAX_INK_STROKES, MAX_INK_BYTES,
} = require('../src/lib/feedback-ink.ts');
const { registerInkCamera, borrowInkCamera } = require('../src/lib/feedback-camera.ts');

const camera = {position: [0, 5, 20], quaternion: [0, 0, 0, 1], fov: 50, aspect: 16 / 9};
const pen = {tool: 'pen', color: INK_COLORS[0], points: [0, 10000, 5000, 0]};

test('the wire format is closed, flat and detached from the submitted values', () => {
    const raw = {camera, strokes: INK_TOOLS.map((tool, i) => ({...pen, tool, color: INK_COLORS[i]}))};
    const ink = parseFeedbackInk(raw);
    assert.deepEqual(raw, ink);
    assert.notEqual(raw.strokes[0].points, ink.strokes[0].points);
    assert.notEqual(raw.camera.quaternion, ink.camera.quaternion);
    assert.ok(parseFeedbackInk({camera, strokes: [{...pen, points: [25, 30]}]}));
    for (const extra of [
        {position: [0, 0, Infinity]}, {position: [0, 0, 1e8]}, {position: [0, 0]},
        {quaternion: [0, 0, 0, 0]}, {quaternion: [0, 1, .1, 0]}, {fov: NaN}, {fov: 180},
        {aspect: 0}, {aspect: 11}, {url: 'x'},
    ]) assert.equal(parseFeedbackInk({...raw, camera: {...camera, ...extra}}), null);
    for (const extra of [
        {tool: 'foreignObject'}, {color: 'url(#a)'}, {onload: 'x'}, {points: [1, 1.5]}, {points: [5, -1]},
        {points: [10001, 1]}, {points: []}, {points: [0]}, {points: [[1, 1], [2, 3]]},
        {points: ['1', 5]}, {points: [1, 2], tool: 'arrow'}, {points: [1, 2, 3, 4, 5, 6], tool: 'box'},
        {points: [1, 2, 1, 2], tool: 'arrow'}, {points: [1, 2, 1, 4], tool: 'oval'}, {points: [1, 2, 3, 2], tool: 'box'},
    ]) assert.equal(parseFeedbackInk({camera, strokes: [{...pen, ...extra}]}), null);
    for (const invalid of [null, 'x', {}, {...raw, image: 'data:'}, {camera, strokes: []}])
        assert.equal(parseFeedbackInk(invalid), null);
});

test('bounds apply independently to strokes, total points and serialized bytes', () => {
    const strokes = Array(MAX_INK_STROKES).fill(pen);
    assert.ok(parseFeedbackInk({camera, strokes}));
    assert.equal(parseFeedbackInk({camera, strokes: [...strokes, pen]}), null);
    assert.ok(parseFeedbackInk({camera, strokes: [{...pen, points: Array(2 * MAX_INK_POINTS).fill(0)}]}));
    assert.equal(parseFeedbackInk({camera, strokes: [{...pen, points: Array(2 * MAX_INK_POINTS + 2).fill(0)}]}), null);
    const full = {camera, strokes: strokes.map(s => ({...s, points: Array(38).fill(10000)}))};
    assert.ok(full.strokes.length * 19 < MAX_INK_POINTS);
    assert.ok(Buffer.byteLength(JSON.stringify(full)) > MAX_INK_BYTES);
    assert.equal(parseFeedbackInk(full), null);
});

function near(a, b) { assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b); }

test('projected stage points remain on the annotation across phones, tablets, and desktops', () => {
    for (const aspect of [16/9, 393/852, 4/3, 21/9]) for (const fov of [28, 70, 120]) {
        const lens = {...camera, aspect, fov};
        const source = new PerspectiveCamera(fov, aspect, .1, 5000);
        source.position.set(1, 3, 17);
        source.lookAt(0, 0, 0);
        source.updateMatrixWorld();
        for (const [width, height] of [[393, 852], [852, 393], [1024, 768], [1440, 810]]) {
            const canvas = {left: 7, top: 11, width, height};
            const area = {left: 28, top: 67, width: width - 46, height: height - 142};
            const frame = fitInkFrame(lens, canvas, area);
            assert.ok(frame.left >= area.left - 1e-6 && frame.top >= area.top - 1e-6);
            assert.ok(frame.left + frame.width <= area.left + area.width + 1e-6);
            assert.ok(frame.top + frame.height <= area.top + area.height + 1e-6);
            near(frame.width / frame.height, aspect);
            const target = source.clone();
            target.aspect = width / height;
            target.fov = frame.fov;
            target.updateProjectionMatrix();
            target.updateMatrixWorld();
            for (const [x, y] of [[0, 0], [.4, -.7], [-1, 1], [1, -1]]) {
                const p = new Vector3(x, y, .98).unproject(source).project(target);
                near(canvas.left + (p.x + 1) * width / 2, frame.left + (x + 1) * frame.width / 2);
                near(canvas.top + (1 - p.y) * height / 2, frame.top + (1 - y) * frame.height / 2);
            }
        }
    }
    const hidden = {left: 0, top: 0, width: 0, height: 0};
    assert.equal(fitInkFrame(camera, hidden, hidden), null);
});

test('a camera loan is local, exclusive, and restores pose, zoom and controls after rotation', () => {
    const canvas = {}, other = {};
    const c = new PerspectiveCamera(51, 2, .1, 5000);
    c.position.set(1, 4, 11);
    c.lookAt(0, 1, 0);
    c.zoom = 1.2;
    const start = c.clone();
    const changes = [], orbit = {enabled: true};
    const port = {getCamera: () => c, getOrbit: () => orbit, suspend: active => changes.push(active), invalidate() {}};
    const remove = registerInkCamera(canvas, port);
    const lease = borrowInkCamera(canvas);
    assert.equal(borrowInkCamera(other), null);
    assert.equal(borrowInkCamera(canvas), null);
    assert.equal(orbit.enabled, false);
    near(lease.original.fov, start.getEffectiveFOV());
    lease.project(camera, 74);
    assert.deepEqual(c.position.toArray(), camera.position);
    assert.deepEqual(c.quaternion.toArray(), camera.quaternion);
    assert.equal(c.fov, 74);
    assert.equal(c.zoom, 1);
    c.aspect = .5;
    lease.close();
    lease.close();
    lease.project(camera, 88);
    assert.deepEqual(changes, [true, false]);
    assert.deepEqual(c.position.toArray(), start.position.toArray());
    assert.deepEqual(c.quaternion.toArray(), start.quaternion.toArray());
    assert.equal(c.zoom, start.zoom);
    assert.equal(c.fov, start.fov);
    assert.equal(c.aspect, .5);
    assert.equal(orbit.enabled, true);
    const stale = borrowInkCamera(canvas);
    remove();
    assert.equal(borrowInkCamera(canvas), null);
    c.position.set(7, 8, 9);
    stale.close();
    assert.deepEqual(c.position.toArray(), [7, 8, 9]);
});
