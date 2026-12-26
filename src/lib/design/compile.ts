import type { ProjectState } from '../project-service';
import type { CameraView } from '@/store/useStore';
import { NEW_PROJECT_LIGHTING } from '../stage-lighting';
import { choreography } from './choreography';
import { designObjects } from './objects';
import { designLayouts } from './led-layouts';
import { designSpace } from './space';
import { drawing, flag, items, key, num, record, word, xyz } from './validate';

export const DESIGN_FORMAT = 'StagePV.design.1';
export const DESIGN_FILE_LIMIT = 1_500_000;
const byteLength = (text: string) => new TextEncoder().encode(text).length;

function cameras(value: unknown): CameraView[] {
    const ids = new Set<string>();
    return items(value,'views',60).map((v,order) => {
        const o = record(v, 'views', 'id name eye target fov frameAspect');
        const id = key(o.id,'view.id');
        if (ids.has(id)) throw new Error('重複鏡位 ' + id);
        ids.add(id);
        const position = xyz(o.eye,id + '.eye'), target = xyz(o.target,id + '.target');
        if (Math.hypot(...position.map((n,i) => n-target[i])) < .01)
            throw new Error(id + ' 的攝影機與目標點重疊。');
        const frameAspect = o.frameAspect === undefined ? 1.55 : num(o.frameAspect, id + '.frameAspect',0,3);
        return {id, name:word(o.name,id + '.name'), order, camera:{position,target,fov:num(o.fov,id + '.fov',5,120),frameAspect}};
    });
}

// Both the offline CLI and the dashboard use this exact allowlist. Deliberately
// rebuild the project rather than spreading arbitrary Firestore-shaped input.
export function compileDesign(text: string) {
    if (text.length > DESIGN_FILE_LIMIT || byteLength(text) > DESIGN_FILE_LIMIT) throw new Error('草稿上限為 1.5 MB。');
    let json: unknown;
    try { json = JSON.parse(text.replace(/^\uFEFF/,'')); }
    catch { throw new Error('草稿 JSON 語法有誤，請檢查引號與逗號。'); }
    const source = record(json,'草稿','format name venue layout house plan decks trusses models screens ledLayouts rigs formations cues views testCard review');
    if (source.format !== DESIGN_FORMAT) throw new Error('請選擇 StagePV.design.1 完整專案草稿。');
    const name = word(source.name,'name');
    const warnings = items(source.review,'review',30).map(v => word(v,'review',220));
    const floorRegistration = source.plan === undefined ? null : drawing(source.plan);
    const space = designSpace(floorRegistration ?? undefined);
    if (space.fit && !space.fit.errors.length) warnings.push('僅以 A、B 對位，尚缺獨立檢核點。');
    const {stageObjects, ledLayouts: baseLayout, venueName, layoutName} = designObjects(source,space,warnings);
    const ledLayouts=designLayouts(source.ledLayouts,baseLayout,warnings);
    const {rigs,cues,moving,formationCount} = choreography(source,stageObjects,space,warnings);
    for (const rig of rigs) {
        const target = stageObjects.find(o => o.id === rig.targetId)!;
        if (target.type === 'static_LED') target.type = 'moving_LED';
    }
    const views = cameras(source.views);
    if (!views.length) warnings.push('未指定鏡位，請在後台確認預設視角。');
    const testCard = flag(source.testCard,'testCard',false);
    if (testCard && !ledLayouts.length) throw new Error('開啟 testCard 前請先建立 screens。');
    if (testCard) warnings.push('目前使用內建測試圖，交付前請確認 LED 內容。');
    const project: ProjectState = {
        name, stageObjects, rigs, cues, views, activeViewId:views[0]?.id ?? null, nulls:[],
        ...NEW_PROJECT_LIGHTING, stageLights:[], floorRegistration,
        ledLayouts, activeLedLayoutId:ledLayouts[0]?.id ?? null,
        contentTextures: testCard ? [{id:'test-card', name:'對位測試圖', type:'image',file_path:'/stage-demo/eclipse.svg'}] : [],
        activeContentId: testCard ? 'test-card' : null,
        liteModeKeepIds:stageObjects.filter(o=>o.type!=='venues').map(o=>o.id),
    };
    // Leave room for Firestore overhead, human edits, video lists and thumbnails.
    const bytes = byteLength(JSON.stringify(project));
    if (bytes > 700_000) throw new Error('展開後草稿超過 700 KB。請減少追蹤人物、拆分場次，並保留後續編輯空間。');
    return {
        project, warnings, bytes, venueName, layoutName,
        formationCount, tracked:moving.map(o=>o.id), fit:space.fit,
    };
}
export type CompiledDesign = ReturnType<typeof compileDesign>;
