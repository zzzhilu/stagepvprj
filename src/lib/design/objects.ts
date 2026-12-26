import type { LedLayout, StageObject } from '@/store/useStore';
import { getProceduralVenue, procPath } from '../procedural';
import { MODELS, newKitObject, type KitId } from '../stage-kit';
import { trussObject } from './truss';
import { type DesignSpace, placeFields } from './space';
import { type Data, flag, items, key, num, pair, record, word } from './validate';

const shared = 'id name led';
export function designObjects(source: Data, space: DesignSpace, warnings: string[]) {
    const stage = new Map<string, StageObject>();
    const venueId = word(source.venue, 'venue');
    const venue = getProceduralVenue(procPath(venueId));
    const layouts = venue?.spec.layouts;
    const layout = source.layout === undefined ? layouts?.[0] : layouts?.find(l => l.id === source.layout);
    if (venueId !== 'custom' && !venue) throw new Error('未知的 venue，若使用自製場館請填 custom。');
    if (source.layout !== undefined && !layout) throw new Error(venueId + ' 無法使用這個 layout。');
    const house = record(source.house === undefined ? {} : source.house, 'house',
        layouts ? 'stage floor overhead pa' : venueId === 'tmc' ? 'overhead pa' : '');
    if (venue) {
        stage.set('house', {
            id:'house', name:venue.name, type:'venues', model_path:procPath(venue.id),
            material_id:'matteGray', venueFinish:'graphite', cueTransform:false, receiveLed:true,
            instances:[{pos:[0,0,0],rot:[0,0,0],scale:[1,1,1]}],
            ...(layout || venueId === 'tmc' ? {
                venueOverhead: flag(house.overhead, 'house.overhead', true),
                venuePA: flag(house.pa, 'house.pa', true),
            } : {}),
            ...(layout ? {
                venueLayout:layout.id, venueFloor:flag(house.floor, 'house.floor', true),
                venueStage:flag(house.stage, 'house.stage', true),
            } : {}),
        });
    }
    function insert(o: Data, object: StageObject) {
        if (stage.has(object.id) || object.id === 'house' || object.id === 'floor')
            throw new Error('物件 ID 重複或保留 ' + object.id);
        if (o.name !== undefined) object.name = word(o.name, object.id + '.name');
        if (o.led !== undefined) {
            object.ledResponse = num(o.led, object.id + '.led', 0, 1);
            object.receiveLed = object.ledResponse > 0;
        }
        stage.set(object.id, object);
    }

    for (const input of items(source.decks, 'decks', 120)) {
        const o = record(input, 'decks', shared + ' ' + placeFields + ' size corners height');
        const id = key(o.id, 'deck.id');
        const pose = space.deck(o, id);
        const deck = newKitObject('deck', id, pose.pos, pose.rot[1], false, pose.scale);
        insert(o, deck);
        if (layout && stage.get('house')?.venueStage && pose.pos[1] < layout.stage[2]-.001 &&
            Math.abs(pose.pos[0]) < layout.stage[0]/2 && pose.pos[2] < 0 && pose.pos[2] > -layout.stage[1])
            warnings.push(id + ' 位於預設主台內，若已重建主台可將 house.stage 設為 false。');
    }
    let totalLength = 0;
    for (const input of items(source.trusses, 'trusses', 96)) {
        const o = record(input, 'trusses', shared + ' from to pixels y section');
        const id = key(o.id, 'truss.id');
        if (o.pixels !== undefined && (o.from !== undefined || o.to !== undefined))
            throw new Error(id + ' 只能使用 pixels 或 from 與 to 其中一種。');
        const pixels = o.pixels === undefined ? null : items(o.pixels,id + '.pixels',2);
        const from = pixels ? space.point(pixels[0],id + '.pixels[0]') : pair(o.from,id + '.from');
        const to = pixels ? space.point(pixels[1],id + '.pixels[1]') : pair(o.to,id + '.to');
        const [h,d] = pair(o.section === undefined ? [.4,.4] : o.section,id + '.section',.12,4);
        const obj = trussObject(id, id, from, to, num(o.y, id + '.y', -50,200), h,d);
        totalLength += obj.instances[0].scale[0];
        insert(o, obj);
    }
    if (totalLength > 1600) throw new Error('桁架總長超過 1,600 m，請檢查單位或分案。');
    for (const input of items(source.models, 'models', 400)) {
        const o = record(input, 'models', shared + ' ' + placeFields + ' kind on track');
        const id = key(o.id,'model.id'), k = key(o.kind,id + '.kind') as KitId;
        if (!Object.prototype.hasOwnProperty.call(MODELS,k) || k === 'deck')
            throw new Error(id + ' 的 kind 不在模型庫中，台板請放到 decks。');
        const on = o.on === undefined ? undefined : key(o.on,id + '.on');
        const pose = space.pose(o,id,!!on);
        const obj = newKitObject(k,id,pose.pos,pose.rot[1],flag(o.track,id + '.track',false));
        if (on) {
            const deck = stage.get(on);
            if (!deck || deck.type !== 'stage') throw new Error(id + ' 指定的台板 ' + on + ' 不存在。');
            obj.parentId = on;
            obj.deckMount = true;
            const [w,,d] = deck.instances[0].scale;
            if (Math.abs(pose.pos[0]) > w/2 || Math.abs(pose.pos[2]) > d/2)
                warnings.push(id + ' 的原點超出台板 ' + on + '，請檢查台面局部座標。');
        }
        insert(o,obj);
    }
    // Screens use the tiny, bundled one-metre UV tile. A draft can describe
    // a pixel map but may never supply a URL or initiate an asset upload.
    const layoutMap: LedLayout = {id:'mapping',name:'LED 排列',canvasWidth:0,canvasHeight:0,rects:[]};
    for (const input of items(source.screens, 'screens', 128)) {
        const o = record(input, 'screens', 'id name ' + placeFields + ' size resolution origin');
        const id = key(o.id,'screen.id');
        const [width,height] = pair(o.size, id + '.size', .01,200);
        const [w,h] = pair(o.resolution, id + '.resolution', 1,65536);
        const [x,y] = o.origin === undefined ? [source.ledLayouts===undefined ? layoutMap.canvasWidth : 0,0] : pair(o.origin, id + '.origin',0,65535);
        if (![w,h,x,y].every(Number.isInteger) || x+w > 65536 || y+h > 65536)
            throw new Error(id + ' 的像素範圍須為整數，且畫布上限為 65536。');
        const pose = space.pose(o,id);
        insert(o,{
            id, name:id, model_path:'/stage-demo/tile.gltf', material_id:'emissive',
            type:'static_LED', receiveLed:false, cueTransform:false, ledResolution:{w,h},
            instances:[{ ...pose, scale:[width,height,1] }],
        });
        layoutMap.rects.push({objectId:id,x,y,w,h,enabled:true});
        layoutMap.canvasWidth = Math.max(layoutMap.canvasWidth,x+w);
        layoutMap.canvasHeight = Math.max(layoutMap.canvasHeight,y+h);
    }
    if (stage.size === 0) throw new Error('請至少指定一個場館或舞台物件。');
    const stageObjects = Array.from(stage.values());
    const ledLayouts = layoutMap.rects.length ? [layoutMap] : [];
    return { stageObjects, ledLayouts, venueName: venue?.name ?? '自訂場地', layoutName: layout?.name };
}
