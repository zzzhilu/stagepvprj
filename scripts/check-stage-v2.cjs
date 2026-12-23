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
        v.groups.length + v.seats.length,
        'batches, near/far triangles',
        v.triangleCount + 24 * v.seatCount,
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
const field = new LedField();
const mat = new THREE.MeshPhysicalMaterial();
applyFinish(mat);
setPlanarReflection(mat, true);
const off = field.bind(mat);
const shader = { ...THREE.ShaderLib.physical, uniforms: {} };
mat.onBeforeCompile(shader);
assert.ok(shader.fragmentShader.includes('mirrorSample'));
assert.ok(shader.fragmentShader.includes('ledAtlas'));
assert.equal(shader.fragmentShader.split('#include <opaque_fragment>').length, 2);
off();
assert.equal(shader.uniforms.ledReceive.value, 0);
field.bind(mat)();
assert.equal(field.receivers.size, 0);
field.update(null, 1);
field.dispose();
mat.dispose();
