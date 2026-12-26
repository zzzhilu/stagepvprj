import type { Instance, RigControl, StageCue, StageObject } from '@/store/useStore';
import { kitId } from '../stage-kit';
import { type DesignSpace, placeFields } from './space';
import { type Data, items, key, num, record, word } from './validate';

export function choreography(source: Data, objects: StageObject[], space: DesignSpace, warnings: string[]) {
    const stage = new Map(objects.map(o => [o.id, o]));
    const rigs: RigControl[] = [];
    const controls = new Map<string, RigControl>();
    for (const v of items(source.rigs, 'rigs', 80)) {
        const r = record(v, 'rigs', 'id name target type axis min max default');
        const id = key(r.id, 'rig.id'), targetId = key(r.target, id + '.target');
        const target = stage.get(targetId);
        if (controls.has(id)) throw new Error('重複機關 ' + id);
        if (!target || target.type === 'venues') throw new Error(id + ' 找不到可控制的物件 ' + targetId);
        const axis = r.axis === undefined ? 'y' : r.axis;
        const type = r.type === undefined ? 'translation' : r.type;
        if (axis !== 'x' && axis !== 'y' && axis !== 'z') throw new Error(id + ' 的軸向應為 x、y 或 z。');
        if (type !== 'translation' && type !== 'rotation' && type !== 'visibility')
            throw new Error(id + ' 的機關類型無效。');
        if (rigs.some(other => other.targetId === targetId && other.type === type && (type === 'visibility' || other.axis === axis)))
            throw new Error(targetId + ' 重複控制相同的機關軸。');
        const toggle = type === 'visibility';
        if (toggle && (r.min !== undefined || r.max !== undefined))
            throw new Error(id + ' 的顯示開關固定使用 0 / 1，無需填寫 min 和 max。');
        const min = toggle ? 0 : num(r.min, id + '.min');
        const max = toggle ? 1 : num(r.max, id + '.max');
        if (min >= max) throw new Error(id + ' 的 min 必須小於 max。');
        const defaultValue = num(r.default === undefined ? (toggle ? 1 : 0) : r.default, id + '.default', min, max);
        if (toggle && !Number.isInteger(defaultValue)) throw new Error(id + ' 只能使用 0 或 1。');
        const rig: RigControl = {
            id, name: word(r.name, id + '.name'), type, targetType: 'object', targetId,
            instanceIndex: 0, axis, min, max, defaultValue,
            color: type === 'rotation' ? 'violet' : toggle ? 'blue' : 'cyan',
        };
        controls.set(id, rig);
        rigs.push(rig);
    }
    const tracks = new Set(objects.filter(o => o.cueTransform).map(o => o.id));
    function moves(value: unknown, path: string) {
        const result = new Map<string, Data>();
        for (const input of items(value, path, 400)) {
            const move = record(input, path, 'id ' + placeFields);
            const id = key(move.id, path + '.id'), object = stage.get(id);
            if (!object || !kitId(object.model_path) || object.type === 'stage')
                throw new Error(path + ' 找不到人物或器材 ' + id + '。台板或桁架請用機關控制。');
            if (result.has(id)) throw new Error(path + ' 重複指定 ' + id);
            space.pose(move, path + '.' + id, !!object.deckMount, object.instances[0]);
            result.set(id, move);
        }
        return result;
    }
    const formations = new Map<string, ReturnType<typeof moves>>();
    for (const input of items(source.formations, 'formations', 100)) {
        const formation = record(input, 'formations', 'id moves');
        const id = key(formation.id, 'formation.id');
        if (formations.has(id)) throw new Error('重複站位組 ' + id);
        formations.set(id, moves(formation.moves, id + '.moves'));
    }

    // Expand every Cue independently from the base pose. Jumping C → A, or
    // directly to B from a fresh mobile session, must give the same result.
    const ids = new Set<string>(), used = new Set<string>();
    const prepared = items(source.cues, 'cues', 300).map((input,order) => {
        const c = record(input, 'cues', 'id name formation moves rigs');
        const id = key(c.id, 'cue.id');
        if (ids.has(id)) throw new Error('重複 Cue ' + id);
        ids.add(id);
        const poses = new Map<string, Instance>();
        function apply(group: ReturnType<typeof moves>) {
            for (const [objectId, move] of group) {
                const obj = stage.get(objectId)!;
                const pose = space.pose(move, id + '.' + objectId, !!obj.deckMount, poses.get(objectId) ?? obj.instances[0]);
                poses.set(objectId, pose);
                tracks.add(objectId);
            }
        }
        if (c.formation !== undefined) {
            const k = key(c.formation, id + '.formation');
            const group = formations.get(k);
            if (!group) throw new Error(id + ' 未定義站位組 ' + k);
            used.add(k);
            apply(group);
        }
        apply(moves(c.moves, id + '.moves'));
        const values = record(c.rigs === undefined ? {} : c.rigs, id + '.rigs');
        for (const k of Object.keys(values)) if (!controls.has(k)) throw new Error(id + ' 未定義機關 ' + k);
        const rigValues: Record<string, number> = {};
        for (const r of rigs) {
            const n = values[r.id] === undefined ? r.defaultValue : num(values[r.id], id + '.' + r.id, r.min, r.max);
            if (r.type === 'visibility' && !Number.isInteger(n)) throw new Error(id + '.' + r.id + ' 只能是 0 或 1。');
            rigValues[r.id] = n;
        }
        return { id, name: word(c.name, id + '.name'), order, poses, rigValues };
    });
    for (const k of formations.keys())
        if (!used.has(k)) throw new Error('站位組 ' + k + ' 沒有對應的 Cue，請指定一個 Cue 供後台切換。');
    const moving = objects.filter(o => tracks.has(o.id));
    if (!prepared.length && moving.length) warnings.push('已開啟站位追蹤，尚未指定 Cue。');
    if (moving.length * prepared.length > 5000) throw new Error('站位快照過多，請將固定不動的角色移出追蹤，或依場次拆案。');
    for (const o of moving) o.cueTransform = true;
    const cues: StageCue[] = prepared.map(({poses, ...c}) => ({
        ...c, transforms: moving.map(o => ({id: o.id, ...(poses.get(o.id) ?? o.instances[0])})),
    }));
    return { rigs, cues, moving, formationCount: formations.size };
}
