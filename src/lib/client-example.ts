import type { Instance, StageObject, RigControl, CameraView, StageCue, LedLayout } from '@/store/useStore';
import { ARENA, DOME, concertPlan, concertViews } from './procedural/venues/layouts';
import type { ProjectState } from './project-service';

type Vec3 = Instance['pos'];
function model(id: string, pos: Vec3, scale: Vec3, material_id: StageObject['material_id'], extra: Partial<StageObject> = {}): StageObject {
    return {
        id, name: id, instances: [{ pos, rot: [0, 0, 0], scale }], material_id,
        model_path: '__box__', type: 'prop', receiveLed: true, ...extra,
    };
}

function view(id: string, position: Vec3, target: Vec3, fov: number, order: number): CameraView {
    return { id, order, name: id, camera: { position, target, fov } };
}

// A synthetic scene exercising the same rig, UV, Cue and view contracts as a
// customer project. All assets ship locally. No project ID or Drive account.
export function clientExample(portrait: boolean, venue?: string | null, arrangement?: string | null): ProjectState {
    if (venue === DOME || venue === ARENA) return concertExample(portrait, venue, arrangement);
    const displays: Partial<StageObject> = {
        type: 'moving_LED', model_path: '/stage-demo/tile.gltf', parentId: 'doors', receiveLed: false,
        ledResolution: { w: 1024, h: 1024 },
    };
    const stageObjects: StageObject[] = [
        model('venue', [0,0,0], [1,1,1], 'matteGray', {
            type: 'venues', model_path: '__proc__:tmc', name: '北流表演廳',
            venueFinish: 'pearl', venueOverhead: true, venuePA: true,
        }),
        model('left', [-5.01,0,0], [10,10,1], 'emissive', { ...displays, name: '左屏', rigMirror: true }),
        model('right', [5.01,0,0], [10,10,1], 'emissive', { ...displays, name: '右屏' }),
        model('lift', [0,0,0], [7.6,.52,3.8], 'matteLightGray', { name: '升降台', parentId:'platform' }),
        model('skirt', [0,-1.82,0], [7.2,3.2,3.5], 'brushedSteel', { name:'升降台裙板', parentId:'platform' }),
        model('strip', [0,.13,1.912], [7.52,.034,.032], 'neonGlow', { parentId:'platform', receiveLed:false }),
        model('totem', [0,3.9,-20.7], [4.4,5.25,1.3], 'matteLightGray', { name:'中央景片' }),
        model('runway', [0,.65,-3.2], [4.2,1.3,8], 'matteGray', { type:'stage' }),
    ];
    for (const side of [-1,1]) {
        stageObjects.push(
            model('edge'+side, [side*2.06,1.305,-3.2], [.036,.012,8], 'neonGlow', { receiveLed:false }),
            model('step'+side, [side*7,1.45,-11.6], [5.8,.40,3.4], 'matteGray'),
            model('lip'+side, [side*7,1.58,-9.88], [5.75,.025,.026], 'neonGlow', { receiveLed:false }),
        );
    }
    const rigs: RigControl[] = [
        { id:'lift', name:'升降台高度', type:'translation', targetType:'null', targetId:'platform', axis:'y', min:0,max:3,defaultValue:0,color:'cyan' },
        { id:'split', name:'LED 左右對開', type:'translation', targetType:'null', targetId:'doors', axis:'x', min:0,max:5,defaultValue:0,color:'violet' },
        { id:'turn', name:'升降台旋轉', type:'rotation', targetType:'null', targetId:'platform', axis:'y', min:-60,max:60,defaultValue:0,color:'amber' },
        { id:'show', name:'中央景片', type:'visibility', targetType:'object', targetId:'totem', axis:'y', min:0,max:1,defaultValue:1,color:'blue' },
    ];
    const cues: StageCue[] = [
        { id:'opening', name:'開場', order:0, transforms:[], rigValues:{ lift:0,split:0,turn:0,show:1 } },
        { id:'raised', name:'升起', order:1, transforms:[], rigValues:{ lift:2.35,split:0,turn:-24,show:1 } },
        { id:'open', name:'對開', order:2, transforms:[], rigValues:{ lift:.6,split:4,turn:20,show:1 } },
    ];
    const views = [
        portrait ? view('正面',[0,5.6,19.5],[0,6.4,-16],74,0) : view('正面',[0,6.5,17],[0,6.4,-16],45,0),
        view('側面',[12,6.5,-1],[0,4.2,-13],portrait?80:52,1),
        view('吊掛',[0,2.2,-3.8],[0,23.75,-15.5],58,2),
        view('觀眾席',[-8,6,-10],[0,6,22],63,3),
    ];
    const layout: LedLayout = {
        id:'split-map', name:'雙屏拼接', canvasWidth:2048, canvasHeight:1024,
        rects:['left','right'].map((objectId,i)=>({ objectId, x:1024*i,y:0,w:1024,h:1024,enabled:true })),
    };
    return {
        name: '北流 · 機關示範', stageObjects, rigs, cues, views, activeViewId:views[0].id,
        nulls: [
            {id:'doors', name:'對開軸', pos:[0,6.6,-17.5],rot:[0,0,0],parentId:null},
            {id:'platform', name:'升降軸', pos:[0,1.55,-9],rot:[0,0,0],parentId:null},
        ],
        contentTextures:[{ id:'eclipse', name:'Eclipse', type:'image', file_path:'/stage-demo/eclipse.svg' }],
        activeContentId:'eclipse', liteModeKeepIds:stageObjects.filter(o=>o.id!=='venue').map(o=>o.id),
        stageLights: [{
            id: 'lip', type: 'strip', parentId: 'lift', name: '升降台前緣',
            position: [0,-.10,1.94], rotation: [-Math.PI/2,0,0], intensity: 1.6,
            color: '#738eb8', enabled: true, castShadow: false, width: 7.2, height: .1,
        }],
        ledSpillIntensity: .82, ledLayouts:[layout], activeLedLayoutId:layout.id,
    };
}

function concertExample(portrait: boolean, venue: string, arrangement?: string | null) {
    const plan = concertPlan(venue, arrangement)!;
    const [w, d, h] = plan.stage;
    const center = plan.id === 'center';
    const name = venue === DOME ? '臺北大巨蛋' : '臺北小巨蛋';
    const project = clientExample(portrait);
    project.name = name + ' · ' + plan.name;
    const half = center ? w * 0.28 : 10;
    const y = center ? (venue === DOME ? 11.6 : 9.2) : h + 5.28;
    const z = center ? -d / 2 + half : 2 - d;
    const objects = project.stageObjects;
    const find = (id: string) => objects.find((o) => o.id === id)!;
    const layout = project.ledLayouts![0];
    Object.assign(find('venue'), {
        name,
        model_path: '__proc__:' + venue,
        venueLayout: plan.id,
        venueFinish: 'graphite',
        venueStage: true,
        venueFloor: true,
    });
    for (const side of [-1, 1]) {
        const panel = find(side === -1 ? 'left' : 'right').instances[0];
        panel.pos = [side * (half / 2 + 0.01), 0, 0];
        panel.scale = [half, half, 1];
    }
    if (center) {
        layout.name = '四面拼接';
        objects.push(
            model('screen-lid', [0, y + half / 2 + 0.012, -d / 2], [half * 2, 0.09, half * 2], 'blackPlastic', {
                name: '吊屏上蓋',
            }),
        );
        for (let i = 1; i < 4; i++) {
            const angle = (i * Math.PI) / 2;
            const id = 'return' + i;
            const screen = model(
                id,
                [Math.sin(angle) * half, y, -d / 2 + Math.cos(angle) * half],
                [2 * half, half, 1],
                'emissive',
                {
                    type: 'moving_LED',
                    model_path: '/stage-demo/tile.gltf',
                    name: ['', '右側屏', '後屏', '左側屏'][i],
                    receiveLed: false,
                    ledResolution: { w: 2048, h: 1024 },
                },
            );
            screen.instances[0].rot[1] = angle;
            objects.push(screen);
            layout.rects.push({ objectId: id, x: 0, y: 0, w: 2048, h: 1024, enabled: true });
        }
    }
    const totem = find('totem').instances[0];
    totem.pos = [0, h + 2.64, center ? -d * 0.76 : 1 - d];
    totem.scale[2] = 0.68;
    project.stageObjects = objects.filter(
        (o) => !['runway', 'edge', 'step', 'lip'].some((prefix) => o.id.startsWith(prefix)),
    );
    project.liteModeKeepIds = project.stageObjects.filter((o) => o.id !== 'venue').map((o) => o.id);
    project.nulls!.find((n) => n.id === 'doors')!.pos = [0, y, z];
    project.nulls!.find((n) => n.id === 'platform')!.pos = [0, h + 0.25, -d * 0.38];
    const frames = concertViews(venue, plan);
    project.views = [0, 1, 4, 2, 5].map((i, order) => {
        const f = frames[i];
        const fov = portrait ? (i === 2 || i === 5 ? 92 : 80) : (2 * Math.atan(f.v) * 180) / Math.PI;
        return view(['正面', '側面', '觀眾席', '台板', '吊掛', '全場'][i], f.eye, f.target, fov, order);
    });
    return project;
}
