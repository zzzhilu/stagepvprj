import type { ProjectState } from '../project-service';
import type { Instance, StageCue, StageObject } from '@/store/useStore';
import { newKitObject, type KitId } from '../stage-kit';
import { capturePoses } from '../stage-cue';

export function plotExample(empty = false): ProjectState {
    const main = newKitObject('deck', 'main', [0, 0, -4], 0, false, [13.5, 0.95, 8]);
    main.name = '主舞台';
    const stageObjects: StageObject[] = [main];
    const project: ProjectState = {
        name: '樂團排練',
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
