// No browser, Firestore or project credentials are needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./offline-store.cjs');
const { feedbackFile, stamp, timelineGroups, threads } = require('../src/lib/feedback-ui.ts');

test('saved and refreshed Drive items share a board only for the configured streaming origin', () => {
    const host = 'https://media.example.invalid/worker';
    const raw = 'movie_A-23';
    const url = host + '/stream/' + raw;
    assert.equal(feedbackFile(url,undefined,host),raw);
    assert.equal(feedbackFile(url,raw,host),raw);
    for (const other of ['blob:local',url+'?next=1','/api/drive/stream/'+raw,url.replace('media','cloud')]) {
        assert.equal(feedbackFile(other,raw,host),null);
    }
    assert.equal(feedbackFile(url,'other',host),null);
    assert.equal(feedbackFile('https://stagepv.toolbox.zzzhi.art/stream/'+raw,raw,'https://stagepv.toolbox.zzzhi.art'),null);
});

test('clock includes hundredths for review without changing stored milliseconds', () => {
    assert.equal(stamp(0),'00:00.00');
    assert.equal(stamp(3204),'00:03.20');
    assert.equal(stamp(59999),'01:00.00');
    assert.equal(stamp(3600220),'01:00:00.22');
});

const note = (id, atMs, createdAt, props={}) => ({id,atMs,createdAt,resolved:false,...props});
const sample = [
    note('plain',null,1),note('end',10000,4,{resolved:true}),note('a',84,2),note('b',0,5),
    note('r',null,6,{parentId:'a'}), note('old',12000,3),
];
test('markers cluster on narrow tracks and omit replies, removed and out-of-range marks', () => {
    const notes=[...sample,note('removed',5000,7,{removed:true})];
    assert.deepEqual(timelineGroups(notes,10000,0),[]);
    assert.deepEqual(timelineGroups(notes,0,400),[]);
    const result=timelineGroups(notes,10000,360);
    assert.deepEqual(result.map(g=>[g.atMs,g.notes.map(n=>n.id)]),[[0,['b','a']],[10000,['end']]]);
    assert.equal(timelineGroups(notes,10000,3200).length,3);
});

test('filters keep reply threads together, whole-movie posts last, newest first on demand', () => {
    const rows=threads(sample,'all',false);
    assert.deepEqual(rows.map(t=>t.row.id),['b','a','end','old','plain']);
    assert.deepEqual(rows[1].replies.map(r=>r.id),['r']);
    assert.deepEqual(threads(sample,'done',true).map(t=>t.row.id),['end']);
    assert.deepEqual(threads(sample,'open',true).map(t=>t.row.id),['b','old','a','plain']);
    assert.equal(sample[0].id,'plain');
});
