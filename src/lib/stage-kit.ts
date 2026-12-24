import type { Instance, StageObject } from '@/store/useStore';

type XYZ = Instance['pos'];
export const KIT_PREFIX = '__kit__:';
export const DECK = KIT_PREFIX + 'deck';

// Coordinates are metres. Performers face positive Z. The origin is the
// contact point on the floor, also for seated players and paired instruments.
export const MODELS = {
    singer: '主唱',
    backing: '和聲',
    guitar: '吉他手',
    bass: '貝斯手',
    drummer: '鼓手＋鼓組',
    piano: '鋼琴手＋平台鋼琴',
    keys: '電子琴手＋雙層琴',
    dancer: '舞者・伸展',
    turn: '舞者・跨步',
    stand: '站位人形',
    sax: '薩克斯風手',
    violin: '坐姿小提琴手',
    viola: '坐姿中提琴手',
    cello: '大提琴手',
    doubleBass: '低音提琴手',
    flute: '長笛手',
    clarinet: '單簧管手',
    trumpet: '小號手',
    conductor: '指揮',
    kit: '鼓組',
    grand: '平台鋼琴',
    keyboard: '雙層電子琴',
    drumsOnly: '鼓手',
    pianist: '鋼琴手',
    keyboardist: '電子琴手',
    amp: '吉他音箱',
    bassAmp: '貝斯音箱',
    wedge: '監聽喇叭',
    rack: '器材櫃',
    mic: '直立麥架',
    boom: '斜桿麥架',
    musicStand: '譜架',
    chair: '演奏椅',
    deck: '台板',
} as const;
export type KitId = keyof typeof MODELS;
export const partner: Partial<Record<KitId, KitId>> = {
    kit: 'drumsOnly',
    drumsOnly: 'kit',
    grand: 'pianist',
    pianist: 'grand',
    keyboard: 'keyboardist',
    keyboardist: 'keyboard',
};
export const withChair = new Set<KitId>(['violin', 'viola', 'cello', 'flute', 'clarinet', 'trumpet']);
const gear: KitId[] = ['amp', 'bassAmp', 'wedge', 'rack', 'mic', 'boom', 'musicStand', 'chair'];
export const sections: { id: string; title: string; items: KitId[] }[] = [
    {
        id: 'people',
        title: '人物',
        items: ['singer', 'drummer', 'guitar', 'bass', 'piano', 'keys', 'dancer', 'turn', 'backing', 'stand'],
    },
    {
        id: 'orchestra',
        title: '管弦',
        items: ['sax', 'violin', 'viola', 'cello', 'doubleBass', 'flute', 'clarinet', 'trumpet', 'conductor'],
    },
    {
        id: 'instruments',
        title: '樂器',
        items: ['kit', 'drumsOnly', 'grand', 'pianist', 'keyboard', 'keyboardist'],
    },
    { id: 'gear', title: '器材', items: gear },
    { id: 'deck', title: '台板', items: ['deck'] },
];
const equipment = new Set<KitId>(['kit', 'grand', 'keyboard', ...gear]);
export function kitId(path: string): KitId | undefined {
    if (!path?.startsWith(KIT_PREFIX)) return;
    const id = path.slice(KIT_PREFIX.length);
    if (Object.prototype.hasOwnProperty.call(MODELS, id)) return id as KitId;
}

export function isDeck(object: StageObject) {
    return object.model_path === DECK || object.model_path === '__box__';
}
// Riser geometry occupies [0,1] in local Y. Legacy boxes are centered.
export function deckTop(o: StageObject, scale = o.instances[0]?.scale) {
    const y = scale?.[1] ?? 1;
    return o.model_path === DECK ? Math.max(y, 0) : o.model_path === '__box__' ? Math.abs(y) * 0.5 : 0;
}
export function newKitObject(key: KitId, id: string, pos: XYZ, yaw = 0, tracked = false, size?: XYZ): StageObject {
    const scale: XYZ = key === 'deck' ? (size ?? [2, 0.3, 1]) : [1, 1, 1];
    return {
        id,
        name: MODELS[key],
        type: key === 'deck' ? 'stage' : equipment.has(key) ? 'prop' : 'band',
        model_path: KIT_PREFIX + key,
        receiveLed: true,
        cueTransform: tracked,
        material_id: 'matteGray',
        instances: [{ pos, rot: [0, yaw, 0], scale }],
    };
}
export function canPlace(o: StageObject) {
    return (
        ['prop', 'moving_prop', 'stage', 'band'].includes(o.type) &&
        o.model_path !== '__projection_screen__' &&
        o.instances?.length === 1
    );
}
export function numberedName(objects: StageObject[], text: string) {
    const names = new Set(objects.map((o) => o.name));
    let name = text,
        i = 1;
    const stem = text.replace(/ · \d+$/, '');
    while (names.has(name)) name = stem + ' · ' + ++i;
    return name;
}
