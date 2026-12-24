import type { ProjectState } from '../project-service';
import type { Instance, StageCue, StageObject } from '@/store/useStore';
import { newKitObject, type KitId } from '../stage-kit';
import { capturePoses } from '../stage-cue';

export function plotExample(empty = false, ensemble: 'band' | 'orchestra' = 'band'): ProjectState {
    const main = newKitObject('deck', 'main', [0, 0, -4], 0, false, [13.5, 0.95, 8]);
    main.name = '主舞台';
    const stageObjects: StageObject[] = [main];
    const project: ProjectState = {
        name: ensemble === 'orchestra' ? '管弦排練' : '樂團排練',
        stageObjects,
        cues: [],
        views: [],
        contentTextures: [],
        activeViewId: null,
        activeContentId: null,
        ledSpillIntensity: 0.7,
        bloomIntensity: 0,
        ambientIntensity: 0.1,
        directionalIntensity: 0.32,
    };
    if (empty) return project;
    function add(
        key: KitId,
        id: string,
        x: number,
        z: number,
        angle = 0,
        tracked = false,
        parentId = 'main',
        size?: Instance['scale']
    ) {
        const o = newKitObject(key, id, [x, 0, z], (angle * Math.PI) / 180, tracked, size);
        o.parentId = parentId;
        o.deckMount = true;
        stageObjects.push(o);
        return o;
    }
    if (ensemble === 'orchestra') {
        add('deck', 'back', 0, -2.12, 0, false, 'main', [9.6, 0.42, 2.2]).name = '後排台板';
        add('flute', 'flute', -3.06, 0.06, 18, false, 'back');
        add('clarinet', 'clarinet', -1.29, -0.21, 10, false, 'back');
        add('trumpet', 'trumpet', 1.08, -0.21, -12, false, 'back');
        add('doubleBass', 'upright', 3.15, 0.08, -26, false, 'back');
        add('musicStand', 'winds', -2.08, 0.56, 14, false, 'back').name = '木管譜架';
        add('musicStand', 'brass', 1.64, 0.54, -18, false, 'back').name = '銅管譜架';
        add('violin', 'violin1', -4.51, 1.18, 54).name = '第一小提琴';
        add('violin', 'violin2', -3.27, -0.27, 34).name = '第二小提琴';
        add('viola', 'viola', 1.29, -0.23, -19);
        add('cello', 'cello', 3.05, 0.36, -33);
        add('musicStand', 'stringsL', -3.18, 1.31, 47).name = '小提琴譜架';
        add('musicStand', 'stringsR', 1.78, 1.04, -27).name = '中低弦譜架';
        add('deck', 'podium', 0, 2.28, 0, false, 'main', [1.22, 0.2, 1.22]).name = '指揮台';
        add('conductor', 'maestro', 0, 0, 180, false, 'podium');
        add('sax', 'solo', -1.44, 0.47, 16, true);
        const positions = capturePoses(stageObjects);
        project.cues = ['合奏', '薩克斯風獨奏', '回席'].map(
            (name, order): StageCue => ({
                id: 'orchestra-' + order,
                name,
                order,
                transforms:
                    order === 1
                        ? positions.map((p) => ({ ...p, pos: [-1.92, 0, 2.85], rot: [0, -0.11, 0] }))
                        : positions,
            })
        );
        project.liteModeKeepIds = stageObjects.map((o) => o.id);
        return project;
    }
    add('deck', 'riser', 0, -1.86, 0, false, 'main', [3, 0.55, 2.35]).name = '鼓台';
    add('drummer', 'drums', 0, 0, 0, false, 'riser');
    add('keys', 'keys', -3.39, -1.8, 24);
    add('piano', 'piano', 4.71, -1.77, -67);
    add('amp', 'cab', 4.85, 0.03, -14);
    add('bassAmp', 'bass-cab', -4.84, 0.01, 15);
    add('guitar', 'guitar', -3.64, 0.94, 18);
    add('bass', 'bass', 3.59, 1.1, -18);
    add('singer', 'vocal', 0, 2.25, 0, true);
    add('dancer', 'dancer-l', -1.84, 0.74, 8, true);
    add('turn', 'dancer-r', 1.8, 0.74, -12, true);
    for (const side of [-1, 1]) {
        const lr = side < 0 ? '左' : '右';
        add('wedge', 'mon' + side, side * 1.1, 3.42, side * 23).name = lr + '主唱監聽';
        add('wedge', 'side' + side, side * 4.15, 3.29, side * 15).name = lr + '側監聽';
    }
    const positions = capturePoses(stageObjects);
    const names = ['開場', '副歌', '謝幕'];
    const moves = [
        [
            [0, 2.25, 0],
            [-1.84, 0.74, 8],
            [1.8, 0.74, -12],
        ],
        [
            [-1.78, 2.73, -24],
            [0.1, 1.66, 18],
            [2.02, 2.51, -10],
        ],
        [
            [0, 2.98, 0],
            [-2.53, 2.98, 0],
            [2.53, 2.98, 0],
        ],
    ];
    project.cues = names.map(
        (name, order): StageCue => ({
            id: 'plot-' + order,
            name,
            order,
            transforms: positions.map((pose, i) => {
                const [x, z, yaw] = moves[order][i];
                return { ...pose, pos: [x, 0, z], rot: [0, (yaw * Math.PI) / 180, 0] };
            }),
        })
    );
    project.liteModeKeepIds = stageObjects.map((o) => o.id);
    return project;
}
