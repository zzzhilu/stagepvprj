// Numerical checks complement browser image comparisons in check-taipei-venues.py.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const THREE = require('three');
require.extensions['.ts'] = (module, file) => {
    const source = fs.readFileSync(file, 'utf8');
    module._compile(
        ts.transpileModule(source, {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText,
        file,
    );
};
const { getProceduralVenue, procPath } = require('../src/lib/procedural');
const { buildVenue, disposeVenue } = require('../src/lib/procedural/build');
const { test } = require('node:test');
const { bindRowPicking, pickBowl } = require('../src/lib/procedural/bowl-picking');
const { SeatBank } = require('../src/lib/procedural/seat-bank');
const { concertPlan, concertViews, DOME, ARENA } = require('../src/lib/procedural/venues/layouts');
const { clientExample } = require('../src/lib/client-example');

const cases = [
    [DOME, 40172, { end: 7460, standing: 0, near: 3472, center: 11176, theatre: 3832 }],
    [ARENA, 9991, { end: 2304, center: 2472 }],
];
const config = { venueOverhead: true, venuePA: true };
const size = (g) =>
    [...Object.values(g.attributes), g.index].filter(Boolean).reduce((n, a) => n + a.array.byteLength, 0);
const key = (x, y, z) => [x, y, z].map((v) => Math.round(Math.fround(v) * 100)).join(',');
function seats(rows) {
    const points = new Map();
    for (const {
        count,
        center: [x, y, z],
        yaw,
        pitch,
    } of rows) {
        assert.ok([x, y, z, yaw, pitch].every(Number.isFinite));
        assert.ok(Number.isInteger(count) && count > 0 && pitch >= 0.4 && pitch < 1);
        for (let j = 0; j < count; j++) {
            const d = (j - (count - 1) / 2) * pitch;
            const p = new THREE.Vector3(x + Math.cos(yaw) * d, y, z - Math.sin(yaw) * d);
            points.set(key(p.x, p.y, p.z), p);
        }
    }
    return points;
}
function checkLevels(v, views) {
    const bank = new SeatBank(v.seats[0], 'graphite');
    const full = new THREE.Box3().copy(bank.mesh.boundingBox);
    const points = seats(v.seats[0].rows);
    assert.equal(points.size, v.seatCount);
    const camera = new THREE.PerspectiveCamera(50, 1.8, 0.08, 550);
    const frustum = new THREE.Frustum();
    let partial = false,
        near = false;
    const expected = [];
    // A standing configuration intentionally has no seats near the
    // stage. Exercise the detailed mesh from a seat in the first block.
    const [x, y, z] = v.seats[0].rows[0].center;
    const walk = { eye: [x, y + 1.6, z + 2], target: [x, y + 0.55, z], v: 0.6 };
    for (const [i, frame] of [...views, walk].entries()) {
        camera.position.set(...frame.eye);
        camera.fov = (2 * Math.atan(frame.v) * 180) / Math.PI;
        camera.updateProjectionMatrix();
        camera.lookAt(...frame.target);
        bank.update(camera);
        frustum.setFromProjectionMatrix(
            new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
        );
        const visible = new Set();
        for (const m of bank.meshes) {
            const data = m.instanceMatrix.array;
            assert.ok(m.count * 16 <= data.length && m.boundingBox.equals(full));
            for (let j = 0; j < m.count * 16; j += 16) visible.add(key(data[j + 12], data[j + 13], data[j + 14]));
        }
        assert.equal(
            visible.size,
            bank.meshes.reduce((n, m) => n + m.count, 0),
            'duplicate LOD instance',
        );
        assert.ok(bank.meshes[1].count <= 3072);
        assert.equal(bank.mesh.geometry.index.count / 3, 4);
        for (const [id, p] of points) {
            if (frustum.containsPoint(p)) assert.ok(visible.has(id), 'lost seat ' + id + ' in view ' + i);
        }
        partial ||= visible.size > 0 && visible.size < v.seatCount;
        near ||= bank.meshes[1].count > 0;
        expected.push(visible.size);
        const versions = bank.meshes.map((m) => m.instanceMatrix.version);
        bank.update(camera);
        assert.deepEqual(
            bank.meshes.map((m) => m.instanceMatrix.version),
            versions,
        );
    }
    assert.ok(partial);
    assert.ok(near);
    bank.update(camera, true);
    assert.equal(bank.mesh.count, v.seatCount);
    assert.equal(bank.mesh.geometry, v.seats[0].geometry);
    assert.equal(bank.meshes[1].count, 0);
    bank.update(camera);
    assert.equal(
        bank.meshes.reduce((n, m) => n + m.count, 0),
        expected.at(-1),
    );
    bank.dispose();
    return expected;
}
for (const [id, fixed, layouts] of cases) {
    const def = getProceduralVenue(procPath(id));
    test(id + ' · empty room and stage origin', () => {
        assert.deepEqual(
            def.spec.layouts.map((p) => p.id),
            Object.keys(layouts),
        );
        assert.equal(concertPlan(id, 'invalid').id, 'end');
        const only = def.spec.assemble({ venueStage: false, venueFloor: false });
        assert.equal(
            only.rows.reduce((sum, r) => sum + r.count, 0),
            fixed,
        );
        assert.ok(only.rows.every((r) => r.center[1] > 0));
        assert.ok(
            !only.parts.some((p) => p.name === '參考舞台' || p.name === '線陣列' || p.name?.includes('母桁架')),
        );
        for (const venueLayout of Object.keys(layouts)) {
            const plan = concertPlan(id, venueLayout);
            const scene = def.spec.assemble({ venueLayout, ...config });
            const deck = scene.parts.find((p) => p.name === '參考舞台');
            assert.deepEqual(deck.size, [plan.stage[0], plan.stage[2], plan.stage[1]]);
            assert.deepEqual(deck.center, [0, plan.stage[2] / 2, -plan.stage[1] / 2]);
            assert.ok(scene.parts.some((p) => p.name === '線陣列'));
            assert.equal(
                scene.parts.filter((p) => p.name === '站席區界').length,
                venueLayout === 'standing' ? 6 : 0,
            );
            assert.equal(
                scene.rows.filter((r) => r.center[1] === 0).reduce((s, r) => s + r.count, 0),
                layouts[venueLayout],
            );
            if (id === DOME) {
                const grid = scene.parts.find((p) => p.name?.startsWith('固定母桁架'));
                const bounds = new THREE.Box3().setFromArray(grid.vertices);
                const size = bounds.getSize(new THREE.Vector3());
                assert.ok(Math.abs(size.x - 38.87) < 0.02 && Math.abs(size.z - 30.38) < 0.02);
                assert.ok(Math.abs(bounds.min.y - 40) < 0.02);
                assert.ok(
                    Math.abs(
                        bounds.getCenter(new THREE.Vector3()).z - (65.15 - plan.front) * (plan.reversed ? -1 : 1),
                    ) < 0.01,
                );
            }
        }
    });
    for (const [venueLayout, floor] of Object.entries(layouts)) {
        test(id + ' · ' + venueLayout + ' placement, memory, cameras and LOD', () => {
            const plan = concertPlan(id, venueLayout);
            const v = buildVenue(def.spec, 'graphite', { ...config, venueLayout });
            assert.equal(v.seatCount, fixed + floor);
            assert.ok(v.groups.length + 2 <= 5);
            assert.ok(v.triangleCount < (id === DOME ? 82000 : 28000));
            const bytes = v.groups.reduce((n, g) => n + size(g.geometry), 0);
            assert.ok(bytes < (id === DOME ? 7000000 : 2300000));
            for (const { geometry } of v.groups) {
                const count = geometry.attributes.position.count;
                assert.ok(geometry.index.array.every((n) => n < count));
                for (const attr of Object.values(geometry.attributes)) {
                    assert.equal(attr.count, count);
                    assert.ok(attr.array.every(Number.isFinite));
                }
            }
            const preview = buildVenue(def.spec, 'graphite', { ...config, venueLayout, finishUVOnly: true });
            const previewBytes = preview.groups.reduce((n, g) => n + size(g.geometry), 0);
            assert.ok(previewBytes <= 0.86 * bytes, 'redundant UV streams in quick preview');
            for (const [i, group] of preview.groups.entries()) {
                const standard = v.groups[i].geometry;
                const previewGeometry = group.geometry;
                assert.ok(!previewGeometry.attributes.uv && standard.attributes.uv);
                assert.deepEqual(previewGeometry.index.array, standard.index.array);
                for (const key of ['position', 'normal', 'finishUV', 'finishTint']) {
                    assert.deepEqual(previewGeometry.attributes[key].array, standard.attributes[key].array);
                }
            }
            disposeVenue(preview);
            for (const row of v.seats[0].rows) {
                if (row.center[1] !== 0) continue;
                const [width, depth] = plan.stage;
                for (let i = 0; i < row.count; i++) {
                    const d = (i - (row.count - 1) * 0.5) * row.pitch;
                    const x = row.center[0] + d * Math.cos(row.yaw);
                    const z = row.center[2] - d * Math.sin(row.yaw);
                    assert.ok(
                        Math.abs(x) > width / 2 + 0.3 || z > 0.3 || z < -depth - 0.3,
                        'floor chair under deck',
                    );
                }
            }
            const views = concertViews(id, plan);
            const totals = checkLevels(v, views);
            console.log(id, venueLayout, v.seatCount, v.triangleCount, bytes, previewBytes, totals);
            for (const portrait of [false, true]) {
                const project = clientExample(portrait, id, venueLayout);
                assert.equal(project.stageObjects[0].model_path, procPath(id));
                assert.equal(project.stageObjects[0].venueLayout, venueLayout);
                assert.equal(project.rigs.length, 4);
                assert.equal(project.cues.length, 3);
                assert.equal(project.views.length, 5);
                assert.equal(project.ledLayouts[0].rects.length, venueLayout === 'center' ? 5 : 2);
                assert.ok(JSON.stringify(project.stageObjects[0]).length < 512);
            }
            disposeVenue(v);
        });
    }
}
test('row picking agrees with Three across scaled venues, detail levels and short walk rays', () => {
    const v = buildVenue(getProceduralVenue(procPath(DOME)).spec, 'graphite', { venueLayout: 'center' });
    const bank = new SeatBank(
        v.seats[0],
        'graphite',
        new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
        bindRowPicking,
    );
    const scene = new THREE.Group();
    scene.add(...bank.meshes);
    scene.rotation.set(0.1, -0.67, 0.04);
    scene.scale.set(0.88, 1.17, 1.25);
    scene.position.set(-24, 7, 11);
    scene.updateMatrixWorld();
    const camera = new THREE.PerspectiveCamera(72, 1.65, 0.08, 550);
    const transform = new THREE.Matrix4();
    const ray = new THREE.Raycaster();
    let detailed = false;
    let distant = false;
    for (const full of [true, false, true]) {
        camera.position.set(0, 2.1, 5.2).applyMatrix4(scene.matrixWorld);
        camera.lookAt(new THREE.Vector3(0, 7, 42).applyMatrix4(scene.matrixWorld));
        bank.update(camera, full);
        for (const mesh of bank.meshes) {
            if (!mesh.count) continue;
            if (!full && mesh === bank.mesh) distant = true;
            if (!full && mesh !== bank.mesh) detailed = true;
            for (const index of [0, Math.floor(mesh.count * 0.4), mesh.count - 1]) {
                mesh.getMatrixAt(index, transform);
                transform.premultiply(mesh.matrixWorld);
                const start = new THREE.Vector3(0.01, 1.4, -0.04).applyMatrix4(transform);
                const end = new THREE.Vector3(0.01, 0.44, -0.03).applyMatrix4(transform);
                ray.set(start, end.sub(start).normalize());
                for (const range of [Infinity, 1.5, 0.03]) {
                    ray.far = range;
                    const actual = [],
                        reference = [];
                    mesh.raycast(ray, actual);
                    THREE.InstancedMesh.prototype.raycast.call(mesh, ray, reference);
                    const summary = (hits) =>
                        hits.map((h) => [h.instanceId, h.faceIndex, h.distance, h.object === mesh]);
                    assert.deepEqual(summary(actual), summary(reference));
                    if (range > 1) assert.ok(actual.some((hit) => hit.instanceId === index));
                }
            }
        }
    }
    assert.ok(detailed && distant);
    bank.mesh.material.dispose();
    bank.dispose();
    disposeVenue(v);
});

test('walk and measurement rays hit the same triangles on merged bowl surfaces', () => {
    for (const [id] of cases) {
        const v = buildVenue(getProceduralVenue(procPath(id)).spec, 'graphite', {
            ...config,
            venueLayout: 'center',
        });
        const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
        const ray = new THREE.Raycaster();
        let totalHits = 0;
        for (const { geometry } of v.groups) {
            const mesh = new THREE.Mesh(geometry, material);
            mesh.position.set(19, 1, -7);
            mesh.rotation.set(0.05, 0.7, 0);
            mesh.scale.set(1.1, 0.8, 0.9);
            mesh.updateMatrixWorld();
            const before = { ...geometry.drawRange };
            for (let i = 0; i < 18; i++) {
                const a = (i * Math.PI) / 9;
                const pos = new THREE.Vector3(0, i % 3 === 0 ? 1.65 : 3, -6);
                const direction = new THREE.Vector3(
                    Math.sin(a),
                    i % 3 === 0 ? -1 : i % 3 === 1 ? 0.09 : 2,
                    Math.cos(a),
                );
                ray.set(pos.applyMatrix4(mesh.matrixWorld), direction.transformDirection(mesh.matrixWorld));
                for (const far of [Infinity, 0.8]) {
                    ray.far = far;
                    const reference = [],
                        hits = [];
                    mesh.raycast(ray, reference);
                    pickBowl.call(mesh, ray, hits);
                    const summary = (items) =>
                        items.map((h) => [
                            h.distance,
                            h.point.toArray(),
                            h.faceIndex,
                            h.object === mesh,
                            h.uv?.toArray(),
                        ]);
                    assert.deepEqual(summary(hits), summary(reference));
                    assert.deepEqual(geometry.drawRange, before);
                    totalHits += hits.length;
                }
            }
        }
        assert.ok(totalHits > 12);
        material.dispose();
        disposeVenue(v);
    }
});

test('unknown URL values retain the original TMC fixture', () => {
    assert.deepEqual(clientExample(true, 'other', 'center'), clientExample(true));
});
