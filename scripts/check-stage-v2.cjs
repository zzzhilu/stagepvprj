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
const { PROCEDURAL_VENUES, getProceduralVenue, procPath } = require('../src/lib/procedural');
const { buildVenue, disposeVenue, getDistantChair, getChairGeometry } = require('../src/lib/procedural/build');
const { LedField } = require('../src/lib/led-field');
const { setPlanarReflection } = require('../src/lib/planar-reflection');
const { finishAtlas, finishNames, applyFinish } = require('../src/lib/procedural/finishes');
const { CONCERT_LIGHTS, WORK_LIGHTS, DEFAULT_SPILL } = require('../src/lib/stage-lighting');
const { TMC_DECK, TMC_GRID_BOTTOM } = require('../src/lib/procedural/venues/tmc-rig');
const { SeatBank } = require('../src/lib/procedural/seat-bank');
assert.equal(TMC_GRID_BOTTOM - TMC_DECK, 22.5);
for (const [key, value] of Object.entries(CONCERT_LIGHTS))
    assert.ok(value > 0 && value <= 0.05 && value < WORK_LIGHTS[key]);
assert.equal(DEFAULT_SPILL, 0.3);
const atlas = finishAtlas();
assert.equal(atlas, finishAtlas());
assert.equal(atlas.image.depth, 11);
assert.ok(atlas.generateMipmaps);
const count = (g) => (g.index || g.attributes.position).count / 3;
assert.equal(count(getChairGeometry()), 24);
assert.equal(count(getDistantChair()), 4);
assert.equal(getProceduralVenue('__proc__:missing'), undefined);
for (const def of PROCEDURAL_VENUES) {
    assert.equal(getProceduralVenue(procPath(def.id)), def);
    const v = buildVenue(def.spec);
    assert.equal(v.seats.length, 1);
    assert.ok(v.seatCount > 100);
    assert.ok(v.groups.length <= 3);
    for (const g of v.groups) {
        assert.ok(g.geometry.attributes.position.array.every(Number.isFinite));
        assert.ok(g.geometry.boundingSphere.radius > 0);
    }
    for (const m of v.seats[0].matrices) assert.ok(m.elements.every(Number.isFinite));
    console.log(
        def.id,
        v.seatCount,
        'seats,',
        v.groups.length + (v.seats[0].rows ? 2 : 1),
        'max batches, all detail/distant triangles before culling',
        v.triangleCount + count(v.seats[0].geometry) * v.seatCount,
        v.triangleCount + 4 * v.seatCount,
    );
    for (const finish of Object.keys(finishNames)) {
        const styled = buildVenue(def.spec, finish);
        assert.equal(styled.triangleCount, v.triangleCount);
        assert.equal(styled.groups.length, v.groups.length);
        assert.equal(styled.seatCount, v.seatCount);
        for (const { geometry: g } of [...styled.groups, ...styled.seats]) {
            const { finishUV, finishTint, position } = g.attributes;
            assert.equal(finishUV.count, position.count);
            assert.equal(finishTint.count, position.count);
            assert.equal(finishTint.itemSize, 4);
            assert.ok(finishUV.array.every(Number.isFinite));
            for (let i = 0; i < position.count; i++) {
                const layer = finishUV.getZ(i);
                assert.ok(layer >= 0 && layer < atlas.image.depth && Number.isInteger(layer));
            }
        }
        disposeVenue(styled);
    }
    disposeVenue(v);
}
// Existing projects without equipment flags must keep their original shell.
const { spec } = getProceduralVenue(procPath('tmc'));
const plain = buildVenue(spec);
assert.equal(plain.seatCount, 3858);
assert.equal(plain.triangleCount, 15708);
// Compare the compact instance prefix against a brute-force test of each chair.
// Include the application's stage views, translated and rotated venues, narrow
// and wide aspect ratios, and both Three clip-space conventions.
const bank = new SeatBank(plain.seats[0]);
const camera = new THREE.PerspectiveCamera(48, 2, 0.08, 180);
const root = new THREE.Group();
root.add(bank.mesh);
camera.position.set(0, 5, 16.2);
camera.lookAt(0, 7.6, -20);
bank.update(camera);
assert.equal(bank.mesh.count, 0);
assert.equal(bank.mesh.visible, false);
camera.position.set(0, 3.1, -14.52);
camera.lookAt(0, 8, 18);
bank.update(camera);
assert.ok(bank.mesh.count > 3800);
assert.equal(count(bank.mesh.geometry), 4);
const version = bank.mesh.instanceMatrix.version;
bank.update(camera);
assert.equal(bank.mesh.instanceMatrix.version, version);
const transform = new THREE.Matrix4();
const frustum = new THREE.Frustum(), point = new THREE.Vector3();
const identity = m => [m.elements[12], m.elements[13], m.elements[14]].map(Math.fround).join('/');
let partial = false;
for (let i = 0; i < 24; i++) {
    const angle = i * Math.PI / 12;
    camera.position.set(19 * Math.sin(angle), 4 + 0.4*i, 24 + 24 * Math.cos(angle));
    camera.lookAt(0, 7, 23);
    camera.aspect = [0.55, 1.45, 2.1][i % 3];
    camera.coordinateSystem = i % 2 ? THREE.WebGLCoordinateSystem : THREE.WebGPUCoordinateSystem;
    camera.updateProjectionMatrix();
    root.position.set(i % 3, 0, i % 4);
    root.rotation.y = 0.2 * Math.cos(angle);
    root.scale.set(0.9, 1.1, 1);
    bank.update(camera);
    transform.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(transform, camera.coordinateSystem);
    const packed = new Set();
    for (let j = 0; j < bank.mesh.count; j++) {
        bank.mesh.getMatrixAt(j, transform);
        packed.add(identity(transform));
    }
    assert.equal(packed.size, bank.mesh.count);
    if (packed.size > 0 && packed.size < plain.seatCount) partial = true;
    for (const matrix of plain.seats[0].matrices) {
        transform.multiplyMatrices(root.matrixWorld, matrix);
        const bounds = bank.mesh.geometry.boundingBox;
        for (let corner = 0; corner < 8; corner++) {
            point.set((corner & 1 ? bounds.min : bounds.max).x,
                (corner & 2 ? bounds.min : bounds.max).y,
                (corner & 4 ? bounds.min : bounds.max).z).applyMatrix4(transform);
            if (frustum.containsPoint(point)) {
                assert.ok(packed.has(identity(matrix)));
                break;
            }
        }
    }
}
assert.ok(partial);
bank.update(camera, true);
assert.equal(bank.mesh.count, plain.seatCount);
assert.equal(count(bank.mesh.geometry), 24);
bank.mesh.dispose();
const overhead = spec.overhead, pa = spec.pa;
assert.equal(overhead.filter(p => p.name === '外區馬達').length, 15);
for (const [label, n] of [['線陣列主喇叭',32],['吊掛低音',12],['落地低音',8],['台口補聲',8]])
    assert.equal(pa.filter(p => p.name === label).length, n);
const grids = overhead.filter(p => p.kind === 'facets' && p.finish === 'truss');
assert.equal(grids.length, 3);
for (const [i, g] of grids.entries()) {
    const bounds = new THREE.Box3().setFromBufferAttribute(new THREE.Float32BufferAttribute(g.vertices, 3));
    const size = bounds.getSize(new THREE.Vector3());
    assert.equal(bounds.min.y, TMC_GRID_BOTTOM);
    assert.ok(Math.abs(size.x - (i ? 3.04 : 24.1)) < 0.05);
    assert.ok(Math.abs(size.z - (i ? 14.58 : 15.76)) < 0.05);
    assert.ok(g.indices.every(j => j >= 0 && j < g.vertices.length / 3));
}
const rig = buildVenue(spec, 'pearl', { venueOverhead: true });
const audio = buildVenue(spec, 'pearl', { venuePA: true });
assert.ok(rig.triangleCount > plain.triangleCount && audio.triangleCount > plain.triangleCount);
for (const finish of [undefined, ...Object.keys(finishNames)]) {
    const full = buildVenue(spec, finish, { venueOverhead: true, venuePA: true });
    assert.equal(full.seatCount, plain.seatCount);
    assert.equal(full.triangleCount, rig.triangleCount + audio.triangleCount - plain.triangleCount);
    assert.ok(full.groups.length + full.seats.length <= 4);
    assert.ok(full.triangleCount - plain.triangleCount < 16000);
    for (const {geometry} of full.groups)
        for (const attribute of Object.values(geometry.attributes)) assert.ok(attribute.array.every(Number.isFinite));
    const equipment = full.groups.find(g => g.material === 'matteMetal');
    if (finish) {
        assert.ok(equipment.geometry.attributes.finishTint.array.some((v,i) => i%4 === 3 && v > 0));
        assert.equal(count(full.groups.find(g => g.material === 'blackPlastic').geometry), 24);
    }
    if (finish === 'pearl') console.log('tmc equipped, near/far triangles',
        full.triangleCount + full.seatCount * 24, full.triangleCount + full.seatCount * 4);
    disposeVenue(full);
}
[plain, rig, audio].forEach(disposeVenue);
const field = new LedField();
const mat = new THREE.MeshPhysicalMaterial();
applyFinish(mat);
setPlanarReflection(mat, true);
const off = field.bind(mat);
const shader = { ...THREE.ShaderLib.physical, uniforms: {} };
mat.onBeforeCompile(shader);
assert.ok(shader.fragmentShader.includes('mirrorSample'));
assert.ok(shader.fragmentShader.includes('ledAtlas'));
assert.ok(shader.fragmentShader.includes('houseLevel'));
assert.equal(shader.fragmentShader.split('#include <opaque_fragment>').length, 2);
off();
assert.equal(shader.uniforms.ledReceive.value, 0);
const keyBefore = mat.customProgramCacheKey();
for (const [response, expected] of [[0.18, 0.18], [0, 0], [1.5, 1], [-1, 0], [NaN, 1], [undefined, 1]]) {
    const release = field.bind(mat, response);
    assert.equal(shader.uniforms.ledReceive.value, expected);
    assert.equal(mat.customProgramCacheKey(), keyBefore);
    release();
    assert.equal(shader.uniforms.ledReceive.value, 0);
}
assert.equal(field.receivers.size, 0);
field.update(null, 1);
field.dispose();
mat.dispose();
