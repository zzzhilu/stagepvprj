const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./offline-store.cjs');
global.window = global;
global.localStorage = {
    getItem() {
        return null;
    },
    setItem() {},
};
global.requestAnimationFrame = () => 1;
global.cancelAnimationFrame = () => {};
const T = require('three');
const { useStore, getProjectStateDefaults } = require('../src/store/useStore.ts');
const { MODELS, newKitObject, sections, withChair, kitId } = require('../src/lib/stage-kit.ts');
const { kitGeometry, retainGeometry } = require('../src/lib/procedural/band/index.ts');
const { plotSpace } = require('../src/lib/plot/space.ts');
const { libraryItem, place, writeBlocking } = require('../src/lib/plot/edit.ts');
const { plotExample } = require('../src/lib/plot/example.ts');
const {
    readArchive,
    exportArchive,
    mergeArchive,
    fitArchive,
    archiveTarget,
} = require('../src/lib/plot/archive.ts');
const { surfaces, landing, footprint, mainDeck } = require('../src/lib/plot/surfaces.ts');
const { nullLocalMatrix } = require('../src/lib/rig-utils.ts');
const { renderTree, instanceBase } = require('../src/lib/stage-motion.ts');
const { compileTimeline, sampleTimeline } = require('../src/lib/stage-timeline.ts');
const { restoreStageProject } = require('../src/lib/stage-project.ts');
const { clientExample } = require('../src/lib/client-example.ts');
const {
    openPlot,
    closePlot,
    stage,
    setPlot,
    usePlot,
    beginItem,
    edit,
    undo,
    select,
} = require('../src/components/plot/session.ts');
const reset = (data = {}) => {
    closePlot();
    useStore.setState({ ...getProjectStateDefaults(), mode: 'admin', ...data });
};
const eq = (a, b, epsilon = 1e-6) =>
    assert.ok(
        a.every((v, i) => Math.abs(v - b[i]) < epsilon),
        a + ' != ' + b
    );
const matrixEq = (a, b) => eq(nullLocalMatrix(a).elements, nullLocalMatrix(b).elements);
const data = () => ({
    stageObjects: stage().stageObjects,
    cues: stage().cues,
    nulls: stage().nulls,
    rigs: stage().rigs,
});
const mk = (what, id, x = 0, tracked = false) => newKitObject(what, id, [x, 0, -3], 0, tracked);
const pos = (id) => plotSpace(stage()).world(id);
const at = (id, key, xyz, owner, tracked = false) => {
    const tool = libraryItem(key, [3, 0.6, 2], tracked);
    const patch = place(stage(), tool, { ...tool.world, pos: xyz }, owner, true, id);
    assert.ok(patch);
    useStore.setState(patch);
};
const move = (id, p) =>
    stage().updateObjectInstances(id, [{ ...stage().stageObjects.find((o) => o.id === id).instances[0], ...p }]);

test('catalogue has a single indexed mesh per item, on the floor and shared by copies', () => {
    assert.deepEqual(sections.flatMap((s) => s.items).sort(), Object.keys(MODELS).sort());
    for (const id in MODELS) {
        const g = kitGeometry(id);
        assert.equal(g, kitGeometry(id));
        assert.equal(g.groups.length, 0);
        assert.ok(g.index.count / 3 < 5600);
        assert.ok(Math.abs(g.boundingBox.min.y) < 1e-4, id + ' floor ' + g.boundingBox.min.y);
        for (const a of Object.values(g.attributes)) assert.ok(a.array.every(Number.isFinite));
        assert.ok(g.index.array.every((v) => v < g.attributes.position.count));
    }
    const g = kitGeometry('singer');
    let n = 0;
    g.addEventListener('dispose', () => n++);
    const a = retainGeometry(g),
        b = retainGeometry(g);
    a();
    assert.equal(n, 0);
    b();
    assert.equal(n, 1);
});
test('all players share the grey mannequin and instruments keep their own materials', () => {
    const neutral = ['stand', 'turn', 'dancer', 'pianist', 'keyboardist'];
    const grey = new Map();
    for (const id of Object.keys(MODELS)) {
        const o = mk(id, id);
        if (o.type !== 'band') continue;
        const { position, color } = kitGeometry(id).attributes;
        const counts = new Map();
        for (let i = 0; i < position.count; i++) {
            const r = color.getX(i),
                g = color.getY(i),
                b = color.getZ(i);
            if (r === g && g === b) counts.set(r, (counts.get(r) ?? 0) + 1);
            else assert.ok(!neutral.includes(id), id + ' has a tinted body');
        }
        grey.set(id, counts);
    }
    const base = grey.get('stand');
    assert.equal(base.size, 4);
    for (const [id, palette] of grey) {
        for (const [tone, count] of base)
            assert.ok(palette.get(tone) >= count, id + ' is missing a grey body part');
    }
    for (const id of ['sax', 'violin', 'viola', 'cello', 'doubleBass', 'trumpet', 'flute', 'clarinet']) {
        const color = kitGeometry(id).attributes.color;
        assert.ok(
            [...grey.get(id).values()].reduce((a, b) => a + b, 0) < color.count,
            id + ' has no instrument finish'
        );
    }
});
test('chair, player and instrument stay together on a raised platform, with optional Cue movement', () => {
    const instruments = sections.find((s) => s.id === 'orchestra').items;
    assert.ok(instruments.includes('sax') && instruments.includes('violin'));
    assert.ok(withChair.has('violin') && !withChair.has('sax'));
    for (const id of ['musicStand', 'chair']) assert.equal(mk(id, id).type, 'prop');
    for (const key of instruments) {
        const o = mk(key, key);
        assert.equal(o.type, 'band');
        assert.ok(o.receiveLed && !o.cueTransform);
        const bounds = kitGeometry(key).boundingBox;
        if (withChair.has(key)) {
            assert.ok(bounds.max.y > 1.3 && bounds.max.y < 1.57, key + ' must be seated');
            assert.ok(bounds.min.z <= -0.24, key + ' is missing the chair back');
        } else assert.ok(bounds.max.y > 1.7, key + ' should stand');
    }
    reset(plotExample(false, 'orchestra'));
    const file = exportArchive(stage());
    const sample = readArchive(file);
    assert.equal(sample.stageObjects.length, 17);
    const roles = new Set(sample.stageObjects.map((o) => kitId(o.model_path)));
    assert.ok(instruments.every((key) => roles.has(key)));
    assert.deepEqual(
        stage().cues.map((c) => c.transforms.map((t) => t.id)),
        [['solo'], ['solo'], ['solo']]
    );
    const chairPos = pos('violin1').pos;
    eq(pos('flute').pos, [-3.06, 1.37, -6.06]);
    eq(pos('maestro').pos, [0, 1.15, -1.72]);
    stage().applyCue(stage().cues[1].id);
    eq(pos('solo').pos, [-1.92, 0.95, -1.15]);
    eq(pos('violin1').pos, chairPos);
    stage().applyCue(stage().cues[2].id);
    eq(pos('solo').pos, [-1.44, 0.95, -3.53]);
    assert.deepEqual(JSON.parse(exportArchive(stage())), JSON.parse(file));
    for (const venueId of ['tmc', 'taipei-arena', 'taipei-dome']) {
        const venue = clientExample(false, venueId, 'end').stageObjects[0];
        reset({ stageObjects: [venue] });
        const fitted = fitArchive(sample, archiveTarget(stage(), 'auto'));
        useStore.setState(mergeArchive(stage(), fitted.archive, false, fitted.support));
        const find = (id) => pos(stage().stageObjects.find((o) => kitId(o.model_path) === id).id).pos;
        const seat = find('violin');
        assert.ok(Math.abs(find('flute')[1] - seat[1] - 0.42) < 1e-6);
        const solo = find('sax');
        stage().applyCue(stage().cues[1].id);
        eq(find('violin'), seat);
        eq(find('sax'), [solo[0] - 0.48, solo[1], solo[2] + 2.38]);
    }
});
test('fixed positions skip new Cues, manual and video recall. Legacy tracks still move', () => {
    const old = mk('singer', 'legacy');
    delete old.cueTransform;
    reset({ stageObjects: [old, mk('drummer', 'fixed'), mk('dancer', 'solo', 2, true)] });
    stage().addCue('A');
    const a = stage().cues[0];
    assert.deepEqual(
        a.transforms.map((t) => t.id),
        ['legacy', 'solo']
    );
    for (const id of ['fixed', 'solo', 'legacy']) move(id, { pos: [10, 1, -4] });
    stage().addCue('B');
    const b = stage().cues[1];
    assert.notEqual(a.id, b.id);
    stage().applyCue(a.id);
    eq(pos('fixed').pos, [10, 1, -4]);
    eq(pos('legacy').pos, [0, 0, -3]);
    eq(pos('solo').pos, [2, 0, -3]);
    const program = compileTimeline(
        [
            { time: 0, cueId: a.id },
            { time: 1, cueId: b.id, duration: 2 },
        ],
        stage().cues
    );
    const mid = sampleTimeline(program, stage(), 2);
    eq(mid.stageObjects[2].instances[0].pos, [6, 0.5, -3.5]);
    assert.equal(mid.stageObjects[1], stage().stageObjects[1]);
    stage().updateObject('solo', { cueTransform: false });
    move('solo', { pos: [0.25, 0, -2] });
    stage().updateCue(b.id);
    stage().applyCue(b.id);
    eq(pos('solo').pos, [0.25, 0, -2]);
    assert.deepEqual(stage().cues[1].transforms.find((t) => t.id === 'solo').pos, [10, 1, -4]);
    assert.equal(sampleTimeline(program, stage(), 2).stageObjects[2], stage().stageObjects[2]);
    stage().updateObject('solo', { cueTransform: true });
    stage().applyCue(b.id);
    eq(pos('solo').pos, [10, 1, -4]);
    stage().updateObject('fixed', { cueTransform: true });
    assert.ok(stage().cues.every((c) => c.transforms.some((t) => t.id === 'fixed')));
});
test('partial update preserves unrelated objects, lights, rigs and muted tracks', () => {
    const cue = {
        id: 'a',
        lightStates: [{ id: 'abc' }],
        rigValues: { lift: 1 },
        transforms: [{ id: 'screen' }, { id: 'foo' }],
    };
    const changed = writeBlocking([mk('singer', 'bar', 2, true), mk('keys', 'foo')], cue);
    assert.equal(changed.lightStates, cue.lightStates);
    assert.equal(changed.rigValues, cue.rigValues);
    assert.equal(changed.transforms[0], cue.transforms[0]);
    assert.equal(changed.transforms[1], cue.transforms[1]);
    assert.equal(changed.transforms.at(-1).pos[0], 2);
});
test('stacked risers move, rotate and grow taller without stretching a mounted player', () => {
    reset();
    at('a', 'deck', [2, 1, 0]);
    at('b', 'deck', [2.2, 1.6, 0], 'a');
    at('p', 'drummer', [2.5, 2.2, 0], 'b');
    eq(pos('p').pos, [2.5, 2.2, 0]);
    move('a', { rot: [0, Math.PI / 2, 0], scale: [12, 1, 7] });
    eq(pos('p').pos, [2, 2.6, -0.5]);
    eq(pos('p').scale, [1, 1, 1]);
    const tree = renderTree(stage().stageObjects, [], true, ['p']);
    assert.deepEqual(Array.from(tree.hidden), ['a', 'b']);
    assert.equal(tree.mounted.get('a')[0].object.id, 'b');
    const player = tree.mounted.get('b')[0];
    eq(instanceBase(player, 0).pos, [0.3, 0, 0]);
    eq(instanceBase(player.full, 0).pos, [2, 2.6, -0.5]);
    const invalid = place(stage(), { object: stage().stageObjects[0], action: 'move' }, pos('a'), 'b', true);
    assert.equal(invalid, undefined);
    const before = pos('p');
    stage().removeObject('b');
    matrixEq(pos('p'), before);
    stage().removeObject('a');
    matrixEq(pos('p'), before);
});
test('rotated, mirrored Null and live object rig give reversible world coordinates', () => {
    const deck = { ...mk('deck', 'deck'), parentId: 'lift', rigMirror: true };
    const rig = (targetType, targetId, id, type, axis) => ({
        id,
        targetType,
        targetId,
        type,
        axis,
        min: -180,
        max: 180,
        defaultValue: 0,
    });
    reset({
        stageObjects: [deck],
        nulls: [{ id: 'lift', pos: [3, 0.23, 2], rot: [0, 0.13, 0], parentId: null }],
        rigs: [
            rig('null', 'lift', 'r', 'rotation', 'y'),
            rig('null', 'lift', 'y', 'translation', 'y'),
            rig('object', 'deck', 'x', 'translation', 'x'),
        ],
        rigValues: { r: 37, y: -2, x: 0.78 },
    });
    const deckWorld = pos('deck');
    const point = new T.Vector3(0.2, 0.3, 0.4).applyMatrix4(nullLocalMatrix(deckWorld)).toArray();
    at('p', 'bass', point, 'deck');
    eq(pos('p').pos, point);
    eq(stage().stageObjects[1].instances[0].pos, [0.2, 0, 0.4]);
    const pose = { pos: [3.4, 2, -4], rot: [0.05, 0.188, 0.37], scale: [1, 1, -1] };
    move('p', plotSpace(stage()).neutral('p', pose));
    matrixEq(pos('p'), pose);
    eq(pos('p').scale, pose.scale);
});
test('deck rebasing keeps old keys and project serialization intact', () => {
    reset({ stageObjects: [mk('deck', 'deck', 2, true), mk('guitar', 'g', 1, true)] });
    stage().addCue('start');
    move('deck', { pos: [4, 0.6, -5], rot: [0, 1, 0] });
    move('g', { pos: [4, 0.9, -5] });
    const tool = { action: 'move', object: stage().stageObjects[1] };
    useStore.setState(place(stage(), tool, pos('g'), 'deck', true));
    stage().addCue('end');
    const saved = JSON.parse(JSON.stringify(data()));
    assert.ok(saved.stageObjects[1].deckMount);
    reset(restoreStageProject(saved, 'client'));
    stage().applyCue(stage().cues[0].id);
    eq(pos('g').pos, [1, 0, -3]);
    stage().applyCue(stage().cues[1].id);
    eq(pos('g').pos, [4, 0.9, -5]);
    stage().linkObject('g', null);
    eq(pos('g').pos, [4, 0.9, -5]);
    stage().applyCue(stage().cues[0].id);
    eq(pos('g').pos, [1, 0, -3]);
});
test('hit nearest support, honour stage limits, exclude descendants, detect undersized deck', () => {
    reset({ stageObjects: [mk('deck', 'deck')] });
    const list = surfaces(stage(), plotSpace(stage()));
    const ray = new T.Ray(new T.Vector3(0.49, 12, -3.12), new T.Vector3(0, -1, 0));
    const obj = mk('amp', 'amp');
    const box = footprint(obj, obj.instances[0]);
    const hit = landing(ray, list, 'auto', 0.25, box);
    assert.equal(hit.surface.key, 'deck');
    eq(hit.point, [0.5, 0.3, -3]);
    assert.equal(landing(ray, list, 'floor', 0.25, box).point[1], 0);
    assert.equal(landing(ray, list, 'auto', 0.25, footprint(mk('kit', 'kit'), obj.instances[0])).overhang, true);
    ray.origin.x = 3;
    assert.equal(landing(ray, list, 'deck', 0, box), undefined);
    assert.equal(landing(ray, list, 'auto', 0.25, box).surface.key, 'floor');
    at('extra', 'deck', [0, 0.3, -3], 'deck');
    assert.equal(surfaces(stage(), plotSpace(stage()), 'deck').length, 1);
});
test('venue stage heights and hidden reference stage stay in sync with previews', () => {
    for (const [venue, h] of [
        ['tmc', 1.25],
        ['taipei-dome', 1.6],
        ['taipei-arena', 1.4],
        ['tour-hall', 1],
        ['tour-club', 1],
    ]) {
        const obj = clientExample(false, venue).stageObjects[0];
        obj.model_path = '__proc__:' + venue;
        reset({ stageObjects: [obj] });
        assert.equal(mainDeck(surfaces(stage(), plotSpace(stage()))).center[1], h);
        if (venue.startsWith('taipei')) {
            stage().updateObject(obj.id, { venueStage: false });
            assert.equal(surfaces(stage(), plotSpace(stage())).length, 1);
        }
    }
});
test('rotated deck compares the outline in deck axes and preserves turns past 90 degrees', () => {
    const yaw = (Math.PI * 2) / 3;
    const d = mk('deck', 'd');
    d.instances[0].rot[1] = yaw;
    reset({ stageObjects: [d] });
    const amp = mk('deck', 'candidate');
    amp.instances[0].rot[1] = yaw;
    const ray = new T.Ray(new T.Vector3(0, 6, -3), new T.Vector3(0, -1, 0));
    const hit = landing(ray, surfaces(stage(), plotSpace(stage())), 'd', 0, footprint(amp, amp.instances[0]));
    assert.ok(!hit.overhang);
    at('v', 'singer', [0, 0.3, -3], 'd');
    move('v', { rot: [0, Math.PI / 6, 0] });
    eq(pos('v').rot, [0, (Math.PI * 5) / 6, 0]);
    const pose = { ...pos('v'), rot: [0, (Math.PI * 11) / 12, 0] };
    eq(plotSpace(stage()).neutral('v', pose).rot, [0, Math.PI / 4, 0]);
});
test('local bounds for an imported prop keep its base on the floor under a raised Null', () => {
    const o = { ...mk('amp', 'model'), model_path: 'prop.glb', parentId: 'hoist' };
    reset({
        stageObjects: [o],
        nulls: [{ id: 'hoist', pos: [1, 7, -2], rot: [0, Math.PI / 2, 0], parentId: null }],
    });
    const bounds = {
        model: { min: [-2, 6, -2], max: [-1, 7, -1], local: { min: [-0.2, -0.5, -0.4], max: [0.2, 0.6, 0.4] } },
    };
    const box = footprint(o, pos('model'), bounds);
    eq(box.min.toArray(), [-0.4, -0.5, -0.2]);
    eq(box.max.toArray(), [0.4, 0.6, 0.2]);
});
test('edit session undo and redo are local to this project and never usable by client', () => {
    reset({ gizmoEnabled: true, liteMode: true });
    openPlot();
    beginItem('drummer');
    assert.equal(usePlot.getState().tool.object.cueTransform, false);
    edit(() => at('a', 'amp', [0, 0, -3]));
    assert.equal(stage().stageObjects.length, 1);
    undo();
    assert.equal(stage().stageObjects.length, 0);
    undo(true);
    assert.equal(stage().stageObjects.length, 1);
    select('a');
    setPlot({ repeat: true });
    closePlot();
    assert.ok(stage().gizmoEnabled && stage().liteMode);
    assert.equal(usePlot.getState().undo.length, 0);
    reset({ mode: 'client' });
    openPlot();
    assert.equal(usePlot.getState().active, false);
});
test('portable stage files rekey all objects, mounts, opted-in tracks and keep existing project edits', () => {
    reset(plotExample());
    const original = stage();
    const file = exportArchive(original);
    const sample = readArchive(file);
    assert.equal(sample.stageObjects.length, 16);
    assert.deepEqual(
        sample.cues.map((c) => c.transforms.length),
        [3, 3, 3]
    );
    const patch = mergeArchive(original, sample);
    assert.equal(patch.stageObjects.length, 32);
    assert.equal(patch.cues.length, 6);
    assert.equal(new Set(patch.stageObjects.map((o) => o.id)).size, 32);
    assert.equal(new Set(patch.cues.map((c) => c.id)).size, 6);
    assert.equal(patch.cues[0].transforms.length, 6);
    assert.equal(patch.cues[4].transforms.length, 3);
    assert.equal(patch.cues[4].transforms[0].id, patch.stageObjects[25].id);
    assert.equal(patch.stageObjects[18].parentId, patch.stageObjects[17].id);
    assert.equal(patch.stageObjects[17].parentId, patch.stageObjects[16].id);
    assert.equal(patch.stageObjects[18].name, '鼓手＋鼓組 · 2');
    const demo = mergeArchive(original, sample, true);
    assert.deepEqual(JSON.parse(exportArchive({ ...original, ...demo })), JSON.parse(file));
    const post = readArchive(exportArchive(original));
    const scaled = { ...original, stageObjects: structuredClone(original.stageObjects) };
    scaled.stageObjects[0].ledResponse = 0.17;
    scaled.stageObjects[1].ledResponse = 0;
    const scaledArchive = readArchive(exportArchive(scaled));
    assert.equal(scaledArchive.stageObjects[0].ledResponse, 0.17);
    assert.equal(scaledArchive.stageObjects[1].ledResponse, 0);
    const invalid = (f) => {
        const obj = structuredClone(post);
        f(obj);
        assert.throws(() => readArchive(JSON.stringify(obj)));
    };
    invalid((d) => (d.stageObjects[0].parentId = d.stageObjects[1].id));
    invalid((d) => (d.stageObjects[0].parentId = 'missing'));
    for (const value of [-0.1, 1.1, null, '0.5']) {
        invalid((d) => (d.stageObjects[0].ledResponse = value));
    }
    invalid((d) => (d.stageObjects[0].id = d.stageObjects[1].id));
    invalid((d) => (d.stageObjects[0].model_path = 'https://example.invalid/file.glb'));
    invalid((d) => (d.stageObjects[0].model_path = '__kit__:constructor'));
    invalid((d) => (d.cues[0].transforms[0].id = 'missing'));
    invalid((d) => (d.stageObjects[4].instances[0].scale[1] = 0));
    invalid((d) => (d.stageObjects[5].instances[0].pos[0] = null));
    invalid((d) => (d.cues[1].transforms[0].rot[2] = Infinity));
});
test('neutral file preserves world height on an external lift without leaking project or uploaded assets', () => {
    const support = {
        ...mk('deck', 'real'),
        model_path: '__box__',
        instances: [{ pos: [0, 1, -3], rot: [0, 0.3, 0], scale: [3, 0.4, 2] }],
    };
    reset({
        stageObjects: [support],
        rigs: [
            {
                id: 'lift',
                targetType: 'object',
                targetId: 'real',
                type: 'translation',
                axis: 'y',
                min: 0,
                max: 5,
                defaultValue: 0,
            },
        ],
    });
    at('v', 'singer', [0, 1.2, -3], 'real', true);
    stage().addCue('one');
    stage().setRigValue('lift', 2.35);
    stage().addCue('two');
    const text = exportArchive(stage());
    assert.ok(!/(__box__|lightStates|rigValues|real|lift)/.test(text));
    const { stageObjects, cues } = readArchive(text);
    assert.equal(stageObjects.length, 1);
    assert.ok(!stageObjects[0].parentId);
    eq(stageObjects[0].instances[0].pos, [0, 3.55, -3]);
    eq(cues[0].transforms[0].pos, [0, 1.2, -3]);
    eq(cues[1].transforms[0].pos, [0, 3.55, -3]);
});
test('transfer from a rehearsal stage to a venue keeps the drum riser and projects every singer Cue', () => {
    reset(plotExample());
    const band = readArchive(exportArchive(stage()));
    for (const [id, view, y, z] of [
        ['tmc', 'end', 1.25, -16.55],
        ['taipei-arena', 'end', 1.4, -7],
        ['taipei-arena', 'center', 1.4, -8],
        ['taipei-dome', 'end', 1.6, -8],
        ['taipei-dome', 'center', 1.6, -12],
    ]) {
        const venue = clientExample(false, id, view).stageObjects[0];
        reset({ stageObjects: [venue] });
        const fitted = fitArchive(band, archiveTarget(stage(), 'auto'));
        assert.ok(!fitted.support);
        useStore.setState(mergeArchive(stage(), fitted.archive, false, fitted.support));
        assert.equal(stage().stageObjects.length, 16);
        assert.equal(stage().stageObjects[0], venue);
        const singer = stage().stageObjects.find((o) => o.name === '主唱');
        const drummer = stage().stageObjects.find((o) => o.name === '鼓手＋鼓組');
        eq(pos(singer.id).pos, [0, y, z + 2.25]);
        eq(pos(drummer.id).pos, [0, y + 0.55, z - 1.86]);
        stage().applyCue(stage().cues[1].id);
        eq(pos(singer.id).pos, [-1.78, y, z + 2.73]);
        eq(pos(drummer.id).pos, [0, y + 0.55, z - 1.86]);
    }
    const host = newKitObject('deck', 'kit-0', [3, 1.8, -2], Math.PI / 2, false, [16, 0.6, 12]);
    reset({ stageObjects: [host] });
    const d = archiveTarget(stage(), host.id);
    const rotated = fitArchive(band, d, { x: 1, z: 2, degrees: 90 });
    eq(rotated.archive.stageObjects.find((o) => o.name === '主唱').instances[0].pos, [3.25, 0, 2]);
    eq(rotated.archive.cues[1].transforms[0].pos, [3.73, 0, 3.78]);
    assert.equal(rotated.smaller, true);
    const fitted = fitArchive(band, d);
    assert.equal(fitted.support, host.id);
    useStore.setState(mergeArchive(stage(), fitted.archive, false, fitted.support));
    const singer = stage().stageObjects.find((o) => o.name === '主唱');
    eq(pos(singer.id).pos, [5.25, 2.4, -2]);
    assert.equal(singer.parentId, host.id);
    move(host.id, { pos: [3, 4, -2] });
    eq(pos(singer.id).pos, [5.25, 4.6, -2]);
    const twoRoots = structuredClone(band);
    twoRoots.stageObjects[1].parentId = null;
    assert.equal(fitArchive(twoRoots, d), undefined);
});
test('redo of an animated Cue reaches the final rig value, without persisting runtime offsets', () => {
    reset({
        stageObjects: [mk('deck', 'deck')],
        rigs: [
            {
                id: 'lift',
                targetType: 'object',
                targetId: 'deck',
                type: 'translation',
                axis: 'y',
                min: 0,
                max: 5,
                defaultValue: 0,
            },
        ],
        cues: [{ id: 'up', name: '升起', transforms: [], rigValues: { lift: 2.35 } }],
    });
    openPlot();
    require('../src/components/plot/session.ts').recall('up');
    undo();
    assert.equal(pos('deck').pos[1], 0);
    undo(true);
    assert.equal(pos('deck').pos[1], 2.35);
    assert.equal(stage().stageObjects[0].instances[0].pos[1], 0);
});
test('detach from a raised lift preserves live height and both the low and high Cue positions', () => {
    const deck = mk('deck', 'lift');
    const rig = {
        id: 'up',
        targetType: 'object',
        targetId: 'lift',
        type: 'translation',
        axis: 'y',
        min: 0,
        max: 5,
        defaultValue: 0,
    };
    reset({ stageObjects: [deck], rigs: [rig] });
    at('v', 'guitar', [0.3, 0.3, -3], 'lift', true);
    stage().addCue('low');
    stage().setRigValue('up', 2.35);
    stage().addCue('high');
    stage().linkObject('v', null);
    eq(pos('v').pos, [0.3, 2.65, -3]);
    eq(stage().cues[0].transforms[0].pos, [0.3, 0.3, -3]);
    eq(stage().cues[1].transforms[0].pos, [0.3, 2.65, -3]);
    const obj = stage().stageObjects[1];
    const move = { action: 'move', object: obj, world: pos('v') };
    useStore.setState(place(stage(), move, pos('v'), 'lift', true));
    eq(stage().cues[0].transforms[0].pos, [0.3, 0, 0]);
    eq(stage().cues[1].transforms[0].pos, [0.3, 0, 0]);
    stage().removeObject('lift');
    eq(pos('v').pos, [0.3, 2.65, -3]);
    eq(stage().cues[0].transforms[0].pos, [0.3, 0.3, -3]);
    eq(stage().cues[1].transforms[0].pos, [0.3, 2.65, -3]);
});
