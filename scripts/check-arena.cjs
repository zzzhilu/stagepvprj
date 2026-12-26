// node --test scripts/check-arena.cjs
// Optional local XML interoperability check: node scripts/check-arena.cjs --sample < preset.xml
// Use the existing Playwright installation (JS or Python) with installed Chrome.
// No web server, network requests, retained XML fixtures or npm changes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');
require('./offline-store.cjs');
const { importLayout, toArena } = require('../src/lib/led-workspace.ts');

function playwright() {
    try { return require('playwright'); } catch {
        const root = execFileSync('python', ['-c',
            "import pathlib,playwright; print(pathlib.Path(playwright.__file__).parent/'driver'/'package')"],
        { encoding: 'utf8' }).trim();
        return require(root);
    }
}

test('Arena 7 Advanced Output conversions in a native offline XML DOM', async t => {
    const source = readFileSync(require.resolve('../src/lib/arena.ts'), 'utf8');
    const js = ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const pw = playwright();
    const browser = process.env.STAGE_TEST_BROWSER === 'webkit' ? await pw.webkit.launch() :
        await pw.chromium.launch({ channel: 'chrome', headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
    const requests = [];
    page.on('request', r => requests.push(r.resourceType()));
    await page.route('**/*', route => route.abort());
    await page.addScriptTag({ content: 'const exports = window.arena = {};\n' + js });

    await t.test('Virtual screens, independent input/output, names, dimensions and controls', async () => {
        const data = await page.evaluate(() => {
            const a = window.arena;
            const base = { x: 10, y: 20, w: 300, h: 90, enabled: true };
            const xml = a.exportArenaXml({
                name: '測試 <A&B>', canvasWidth: 3840, canvasHeight: 2160,
                slices: [
                    { ...base, name: '舞台 <A> & "B"', screen:'上 & 下', screenWidth: 1024, screenHeight: 512,
                        output: { x: 12.5, y: 5, w: 768, h: 256 } },
                    { ...base, name: '右', x: 250, screen: '上 & 下', enabled: false },
                    { ...base, name: '主', screen: '二號' },
                ],
            });
            window.sample = xml;
            const doc = new DOMParser().parseFromString(xml, 'application/xml');
            const ids = [...doc.querySelectorAll('[uniqueId]')].map(e => e.getAttribute('uniqueId'));
            return {
                preset: a.parseArenaXml(xml), detected: a.isArenaXml(xml), devices: [...doc.querySelectorAll('OutputDevice > *')].map(e => e.tagName),
                unique: new Set(ids).size, hasMarkup: !!doc.querySelector('A,B'), grid: doc.querySelectorAll('vertices > v').length,
            };
        });
        const [one, two, three] = data.preset.slices;
        assert.deepEqual(data.preset.warnings, []);
        assert.equal(data.detected, true);
        assert.equal(data.preset.name, '測試 <A&B>');
        assert.deepEqual(data.devices, ['OutputDeviceVirtual', 'OutputDeviceVirtual']);
        assert.equal(data.grid, 48);
        assert.equal(data.unique, 5);
        assert.equal(data.hasMarkup, false);
        assert.deepEqual([one.name, one.screenWidth, one.x, one.w], ['舞台 <A> & "B"', 1024, 10, 300]);
        assert.deepEqual(one.output, { x: 12.5, y: 5, w: 768, h: 256 });
        assert.equal(two.enabled, false);
        assert.equal(two.screenHeight, 512);
        assert.equal(three.screenWidth, 3840);
        assert.ok(data.preset.slices.every(s => s.sourceId));
    });

    await t.test('Copy edits preserve IDs, nonstandard source, devices and untouched fields', async () => {
        const result = await page.evaluate(() => {
            const a = window.arena;
            const original = window.sample.replace('value="0:1"', 'value="3:2"')
                .replace('<ScreenSetup ', '<ScreenSetup custom="preserve" ')
                .replace('<screens>', '<screens><DmxScreen name="special"/>')
                .replace('<layers>', '<layers><Polygon uniqueId="p"><InputContour/></Polygon>');
            const before = a.parseArenaXml(original);
            const same = a.exportArenaXml(before, original) === original;
            const first = before.slices[0];
            first.name = '改名';
            first.enabled = false;
            first.x = 123;
            first.output = { x: 4, y: 2, w: 120, h: 90 };
            before.slices.reverse();
            const edited = a.exportArenaXml(before, original);
            const doc = new DOMParser().parseFromString(edited, 'application/xml');
            const after = a.parseArenaXml(edited);
            const retained = ['DmxScreen', 'Polygon', '[custom="preserve"]', '[value="3:2"]'].every(q => doc.querySelector(q));
            const coords = ['BezierWarper vertices', 'Homography src', 'Homography dst'].map(q =>
                doc.querySelector(q + ' > v').getAttribute('x'));
            return { same, retained, coords, after, first };
        });
        assert.ok(result.same && result.retained);
        assert.deepEqual(result.coords, ['4','4','4']);
        assert.deepEqual(result.after.slices[0], result.first);
        assert.ok(result.after.warnings.length >= 3);
    });

    await t.test('Partial LED bindings keep unassigned slices and exact subpixel coordinates', async () => {
        const source = await page.evaluate(() => {
            const xml = window.sample.replace(/<Slice uniqueId="\d+"/, '<Slice uniqueId="18446744073709551555"');
            return { xml, parsed: window.arena.parseArenaXml(xml), filename: 'local.xml' };
        });
        const layout = importLayout(source, ['led', '', ''], 'layout', source.parsed.name);
        assert.equal(layout.rects.length, 1);
        assert.equal(layout.rects[0].arena.output.x, 13);
        const original = toArena(layout, {}, source);
        assert.deepEqual(original.slices, source.parsed.slices);
        layout.rects[0].x = 99;
        const edited = toArena(layout, {}, source);
        const result = await page.evaluate(({ data, xml }) => {
            const a = window.arena;
            return a.parseArenaXml(a.exportArenaXml(data, xml));
        }, { data: edited, xml: source.xml });
        assert.equal(result.slices[0].x, 99);
        assert.equal(result.slices[0].output.x, 12.5);
        assert.match(result.slices[0].sourceId, /18446744073709551555$/);
        assert.deepEqual(result.slices.slice(1), source.parsed.slices.slice(1));
        assert.equal(result.slices[1].enabled, false);
    });

    await t.test('Curved output is preserved when changing input; masks and invalid pairings fail safely', async () => {
        const checks = await page.evaluate(() => {
            const a = window.arena;
            const xml = window.sample.replace('controlWidth="4"', 'controlWidth="7"')
                .replace('</Slice>', '</Slice><Polygon/>').replace('</layers>', '<Mask/></layers>');
            const data = a.parseArenaXml(xml);
            const first = data.slices[0];
            first.x = 60;
            const next = a.exportArenaXml(data, xml);
            const read = a.parseArenaXml(next);
            const rejects = (source, change) => {
                const model = a.parseArenaXml(source);
                change(model.slices, model);
                try { a.exportArenaXml(model, source); return false; } catch { return true; }
            };
            const masked = xml.replace('</Slice>', '<SliceMask/></Slice>');
            return [
                !!first.outputLocked && !first.inputLocked, read.slices[0].x === 60, next.includes('controlWidth="7"'),
                rejects(xml, rows => { rows[0].output.x = 99; }),
                rejects(masked, rows => { rows[0].y = 45; }),
                rejects(xml, rows => { rows[0].sourceId = rows[1].sourceId; }),
                rejects(xml, rows => { rows.pop(); }),
                rejects(xml, rows => { rows[0].screenWidth = 8; }),
                rejects(xml, rows => { rows[0].w = NaN; }),
                rejects(xml, rows => { rows[0].h = -3; }),
            ];
        });
        assert.ok(checks.every(Boolean), JSON.stringify(checks));
    });

    await t.test('Invalid and active XML, malformed data, excess size and entities are rejected', async () => {
        const checks = await page.evaluate(() => {
            const a = window.arena;
            const docs = ['<ScreenSetup/>', '<x/>', window.sample.slice(0, -20),
                window.sample.replace('majorVersion="7"', 'majorVersion="6"'),
                window.sample.replace('<XmlState', '<!DOCTYPE XmlState [<!ENTITY x SYSTEM "file:///local">]><XmlState'),
                window.sample.replace('<XmlState', '<?xml-stylesheet href="https://example.invalid/"?><XmlState'),
                window.sample.replace('<layers>', '<layers><script>alert(1)</script>'),
                window.sample.replace('<layers>', '<layers><!-- <!ENTITY bad> -->'),
                window.sample + ' '.repeat(a.ARENA_XML_MAX_BYTES)];
            return docs.map(xml => {
                try { a.parseArenaXml(xml); return false; } catch { return !a.isArenaXml(xml); }
            });
        });
        assert.ok(checks.every(Boolean), JSON.stringify(checks));
    });

    if (process.argv.includes('--sample')) {
        await t.test('Local preset retains all original nodes and supports safe round trips', async () => {
            const summary = await page.evaluate(xml => {
                const a = window.arena;
                const data = a.parseArenaXml(xml);
                const { version, canvasWidth, canvasHeight, slices, warnings } = data;
                const result = { version, canvasWidth, canvasHeight, sliceCount: slices.length,
                    screens: new Set(slices.map(s => s.screen)).size, warnings: warnings.length,
                    inputs: slices.filter(s => !s.inputLocked).length, outputs: slices.filter(s => !s.outputLocked).length };
                if (!slices.length) return result;
                if (a.exportArenaXml(data, xml) !== xml) throw Error('Unchanged preset failed exact copy');
                const original = slices.map(s => s.sourceId).join(',');
                for (const s of slices) {
                    if (!s.inputLocked) s.x += 1;
                    if (!s.outputLocked && s.output) s.output.y += 1;
                }
                const copy = a.parseArenaXml(a.exportArenaXml(data, xml));
                if (copy.slices.map(s => s.sourceId).join(',') !== original ||
                    copy.slices.some((s,i) => Math.abs(s.x - slices[i].x) > 0.001 || s.output?.y !== slices[i].output?.y)) {
                    throw Error('Round-trip mismatch');
                }
                return result;
            }, readFileSync(0, 'utf8'));
            t.diagnostic(JSON.stringify(summary));
        });
    }
    assert.deepEqual(requests, []);
});
