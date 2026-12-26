// Arena 7 Advanced Output. Input coordinates address the composition. Output
// coordinates and the warp grid are in pixels of a particular screen.
export type ArenaBox = { x: number; y: number; w: number; h: number };
export type ArenaSlice = ArenaBox & {
    name: string;
    enabled: boolean;
    screen?: string;
    screenWidth?: number;
    screenHeight?: number;
    output?: ArenaBox;
    sourceId?: string;
    inputLocked?: boolean;
    outputLocked?: boolean;
    unsupported?: string[];
};
export type ArenaDocument = {
    name?: string;
    version: string;
    canvasWidth: number;
    canvasHeight: number;
    slices: ArenaSlice[];
    warnings: string[];
};
type Layout = Pick<ArenaDocument, 'name' | 'canvasWidth' | 'canvasHeight' | 'slices'>;
type XY = [number, number];
type Attributes = Record<string, number | string>;

export const ARENA_XML_MAX_BYTES = 8 * 1024 * 1024;
const MAX_SLICES = 1024;
const MAX_SCREENS = 128;
const MAX_DIM = 32768;
const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n';

function requireValue(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
}
function children(el: Element | undefined, tag: string) {
    return el ? Array.from(el.children).filter(c => c.tagName === tag) : [];
}
function child(el: Element | undefined, tag: string): Element | undefined {
    const matches = children(el, tag);
    requireValue(matches.length <= 1, 'XML 含有重複的 ' + tag + '，無法安全識別。');
    return matches[0];
}
function param(el: Element, group: string, name: string) {
    const groups = children(el, 'Params').filter(p => p.getAttribute('name') === group);
    if (!groups.length) return;
    const params = Array.from(groups[0].children).filter(p => p.getAttribute('name') === name);
    requireValue(groups.length === 1 && params.length <= 1, '原檔含有重複參數，無法安全對應。');
    return params[0];
}
function value(el: Element, group: string, name: string) {
    const target = param(el, group, name);
    return target?.getAttribute('value') ?? target?.getAttribute('default');
}
function numberOf(raw: string | null | undefined): number {
    return raw && raw.length < 64 && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw.trim()) ? Number(raw) : NaN;
}
function dimension(n: number) {
    requireValue(Number.isInteger(n) && n > 0 && n <= MAX_DIM, '畫布及螢幕寬高須為 1 至 32768 的整數。');
    return n;
}
function validBox(b: ArenaBox) {
    return [b.x, b.y, b.w, b.h, b.x + b.w, b.y + b.h].every(n => Number.isFinite(n) && Math.abs(n) <= 1_000_000) &&
        b.w > 0 && b.h > 0;
}
function corners(b: ArenaBox): XY[] {
    return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
}
function grid(b: ArenaBox): XY[] {
    return Array.from({ length: 16 }, (_, i) => [b.x + b.w * (i % 4) / 3, b.y + b.h * Math.floor(i / 4) / 3]);
}
function vertices(el?: Element): XY[] {
    return children(el, 'v').map(v => [numberOf(v.getAttribute('x')), numberOf(v.getAttribute('y'))]);
}
function matches(el: Element | undefined, points: XY[]) {
    const actual = vertices(el);
    // Arena serializes single-precision coordinates with many decimal places.
    return actual.length === points.length && actual.every(([x, y], i) =>
        Math.abs(x - points[i][0]) < 0.01 && Math.abs(y - points[i][1]) < 0.01);
}
function rectangle(el?: Element) {
    if (!el || numberOf(el.getAttribute('orientation') ?? '0') !== 0) return;
    const points = vertices(el);
    if (points.length !== 4) return;
    const [[x, y], , [right, bottom]] = points;
    const box = { x, y, w: right - x, h: bottom - y };
    if (validBox(box) && matches(el, corners(box))) return box;
}
function plainOutput(layer: Element, box: ArenaBox) {
    const warper = child(layer, 'Warper');
    if (!warper) return true;
    const gridNode = child(warper, 'BezierWarper');
    const map = child(warper, 'Homography');
    return (value(warper, 'Warper', 'Point Mode') ?? 'PM_LINEAR') === 'PM_LINEAR' &&
        (value(warper, 'Warper', 'Flip') ?? '0') === '0' &&
        Array.from(warper.children).every(c => ['Params', 'BezierWarper', 'Homography'].includes(c.tagName)) &&
        gridNode?.getAttribute('controlWidth') === '4' && gridNode.getAttribute('controlHeight') === '4' &&
        matches(child(gridNode, 'vertices'), grid(box)) &&
        matches(child(map, 'src'), corners(box)) && matches(child(map, 'dst'), corners(box));
}
function checkSize(xml: string) {
    requireValue(xml.length <= ARENA_XML_MAX_BYTES && new TextEncoder().encode(xml).length <= ARENA_XML_MAX_BYTES,
        'Arena XML 超過 8 MB，請先移除參考圖片或拆分輸出。');
}
function rootOf(xml: string) {
    checkSize(xml);
    requireValue(!/<!\s*(?:DOCTYPE|ENTITY)\b|<\?(?!xml\s)|\0/i.test(xml),
        '基於安全考量，不接受 DTD、外部實體或處理指令。');
    requireValue(!/<(?:[\w.-]+:)?(?:script|iframe|embed|object|svg|html|include)\b|\sxmlns(?::[\w.-]+)?\s*=/i.test(xml),
        'XML 含有非 Arena 的內嵌內容。');
    // Stop before allocating an overly large tree, including malformed input.
    const tags = /<[a-z_]/gi;
    let count = 0;
    while (tags.test(xml)) requireValue(++count <= 180_000, 'XML 節點過多，請先拆分輸出。');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    requireValue(!doc.doctype && !doc.getElementsByTagName('parsererror').length, 'XML 格式有誤，請確認檔案完整。');
    const setup = root.tagName === 'XmlState' ? child(root, 'ScreenSetup') : root.tagName === 'ScreenSetup' ? root : undefined;
    const screens = child(setup, 'screens');
    const size = child(setup, 'CurrentCompositionTextureSize');
    requireValue(setup && screens && size, '找不到 Arena Advanced Output 的畫布或螢幕。');
    const info = child(root, 'versionInfo') ?? child(setup, 'versionInfo');
    const major = info?.getAttribute('majorVersion');
    requireValue(!major || major === '7', '目前僅支援 Resolume Arena 7 的 Advanced Output。');
    const version = info ? ['majorVersion', 'minorVersion', 'microVersion'].map(k => info.getAttribute(k)).filter(Boolean).join('.') : '';
    return { doc, root, size, screens, version };
}

export function isArenaXml(xml: string): boolean {
    try { rootOf(xml); return true; } catch { return false; }
}

function screenDimension(device: Element | undefined, label: 'Width' | 'Height') {
    if (!device) return;
    const n = numberOf(device.getAttribute(label.toLowerCase()) ?? value(device, 'Params', label));
    if (Number.isInteger(n) && n > 0 && n <= MAX_DIM) return n;
}
function inspect(xml: string) {
    const { doc, root, version, size, screens } = rootOf(xml);
    const warnings = new Set<string>();
    const slices: ArenaSlice[] = [];
    const layers = new Map<string, { layer: Element; slice: ArenaSlice }>();
    const canvasWidth = dimension(numberOf(size.getAttribute('width')));
    const canvasHeight = dimension(numberOf(size.getAttribute('height')));
    if (!version) warnings.add('此 XML 未標明 Arena 版本，請在 Arena 7 檢查副本。');
    requireValue(screens.childElementCount <= MAX_SCREENS, '一份 XML 最多支援 128 台螢幕。');
    let count = 0;
    for (const [si, node] of Array.from(screens.children).entries()) {
        requireValue(node.tagName.length <= 128, '螢幕類型名稱過長。');
        if (node.tagName !== 'Screen') {
            warnings.add(node.tagName + ' 未載入，原檔副本仍會保留。');
            continue;
        }
        const screen = label(value(node, 'Params', 'Name') || node.getAttribute('name') || 'Screen ' + (si + 1));
        const sid = node.getAttribute('uniqueId');
        requireValue(!sid || sid.length <= 128, 'Screen ID 過長。');
        const device = child(node, 'OutputDevice')?.firstElementChild ?? undefined;
        const screenWidth = screenDimension(device, 'Width');
        const screenHeight = screenDimension(device, 'Height');
        if (!screenWidth || !screenHeight) warnings.add(screen + ' 沒有明確輸出解析度，請核對處理器設定。');
        if (device && device.tagName !== 'OutputDeviceVirtual') warnings.add(screen + ' 的原輸出裝置及路由僅在副本保留。');
        if (value(node, 'Params', 'Enabled') === '0') warnings.add(screen + ' 在原檔中已停用。');
        const list = child(node, 'layers');
        if (!list) continue;
        for (const [li, layer] of Array.from(list.children).entries()) {
            requireValue(++count <= MAX_SLICES, '一份 XML 最多支援 1024 個圖層。');
            requireValue(layer.tagName.length <= 128, '圖層類型名稱過長。');
            const name = label(value(layer, 'Common', 'Name') || layer.getAttribute('name') || 'Slice ' + (li + 1));
            const prefix = screen + '／' + name + ' ';
            if (layer.tagName !== 'Slice') {
                warnings.add(screen + ' 的 ' + layer.tagName + ' 圖層僅在原檔副本保留。');
                continue;
            }
            const input = rectangle(child(layer, 'InputRect'));
            if (!input || child(layer, 'InputContour')) {
                warnings.add(prefix + '含旋轉、非矩形或無效輸入，僅在原檔副本保留。');
                continue;
            }
            const lid = layer.getAttribute('uniqueId');
            requireValue(!lid || lid.length <= 128, 'Slice ID 過長。');
            const sourceId = (sid || '@' + si) + ':' + (lid || '@' + li);
            requireValue(!layers.has(sourceId), '原檔包含重複的 Slice ID，無法安全對應。');
            const enabled = !['0', 'false'].includes(value(layer, 'Common', 'Enabled') ?? '1');
            const slice: ArenaSlice = { ...input, sourceId, name, enabled, screen };
            const problems = [];
            if (screenWidth) slice.screenWidth = screenWidth;
            if (screenHeight) slice.screenHeight = screenHeight;
            const output = rectangle(child(layer, 'OutputRect'));
            if (output) slice.output = output;
            if (!output || !plainOutput(layer, output) || child(layer, 'OutputContour') ||
                (value(layer, 'Output', 'Flip') ?? '0') !== '0') {
                slice.outputLocked = true;
                problems.push('曲面、翻轉或非標準輸出僅保留原設定');
            }
            if (layer.getElementsByTagName('SliceMask').length || layer.getElementsByTagName('Mask').length) {
                slice.inputLocked = true;
                problems.push('遮罩只顯示輸入外框');
            }
            if (value(layer, 'Input', 'SoftEdgeEnable') === '1') {
                slice.inputLocked = slice.outputLocked = true;
                problems.push('邊緣融合僅保留原設定');
            }
            if ((value(layer, 'Input', 'Input Source') ?? '0:1') !== '0:1') problems.push('特殊訊號來源僅在原檔副本保留');
            if (!sid || !lid) problems.push('缺少原始 ID，無法編輯副本');
            if (problems.length) {
                slice.unsupported = problems;
                warnings.add(prefix + problems.join('，') + '。');
            }
            layers.set(sourceId, { slice, layer });
            slices.push(slice);
        }
    }
    if (!slices.length) warnings.add('找不到可匯入的矩形 Slice。');
    const name = root.getAttribute('name') ?? '';
    requireValue(name.length <= 256 && version.length <= 64, '預設名稱或版本資訊過長。');
    const data: ArenaDocument = { name, version, canvasWidth, canvasHeight, slices, warnings: [...warnings] };
    return { doc, root, size, layers, data };
}

export function parseArenaXml(xml: string): ArenaDocument {
    return inspect(xml).data;
}

function add(parent: Element, tag: string, attrs: Attributes = {}) {
    const node = parent.ownerDocument.createElement(tag);
    for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, String(val));
    parent.appendChild(node);
    return node;
}
function setting(group: Element, name: string, type: string, current: string, fallback: string) {
    return add(group, type === 'choice' ? 'ParamChoice' : 'Param', {
        name, ...(type === 'choice' ? { storeChoices: '0' } : { T: type }), default: fallback, value: current,
    });
}
function writePoints(target: Element, points: XY[]) {
    const existing = children(target, 'v');
    points.forEach(([x, y], i) => {
        const point = existing[i] ?? add(target, 'v');
        point.setAttribute('x', String(x));
        point.setAttribute('y', String(y));
    });
}
function newSlice(layers: Element, slice: ArenaSlice, uniqueId: number) {
    const item = add(layers, 'Slice', { uniqueId });
    const common = add(item, 'Params', { name: 'Common' });
    setting(common, 'Name', 'STRING', slice.name, 'Layer');
    setting(common, 'Enabled', 'BOOL', slice.enabled ? '1' : '0', '1');
    const input = add(item, 'Params', { name: 'Input' });
    setting(input, 'Input Source', 'choice', '0:1', '0:1');
    setting(input, 'Input Opacity', 'BOOL', '1', '1');
    setting(input, 'Input Bypass/Solo', 'BOOL', '1', '1');
    setting(input, 'SoftEdgeEnable', 'BOOL', '0', '0');
    setting(add(item, 'Params', { name: 'Output' }), 'Flip', 'UINT8', '0', '0');
    const destination = slice.output ?? slice;
    writePoints(add(item, 'InputRect', { orientation: 0 }), corners(slice));
    writePoints(add(item, 'OutputRect', { orientation: 0 }), corners(destination));
    const warper = add(item, 'Warper');
    const mode = add(warper, 'Params', { name: 'Warper' });
    setting(mode, 'Point Mode', 'choice', 'PM_LINEAR', 'PM_LINEAR');
    setting(mode, 'Flip', 'UINT8', '0', '0');
    const bezier = add(warper, 'BezierWarper', { controlWidth: 4, controlHeight: 4 });
    writePoints(add(bezier, 'vertices'), grid(destination));
    const map = add(warper, 'Homography');
    for (const tag of ['src', 'dst']) writePoints(add(map, tag), corners(destination));
}

function virtualDevice(screen: Element, name: string, width: number, height: number) {
    // No display, capture card or host-specific device identifier is copied.
    const device = add(add(screen, 'OutputDevice'), 'OutputDeviceVirtual', {
        name, deviceId: 'Virtual' + name, idHash: '0', width, height,
    });
    const params = add(device, 'Params', { name: 'Params' });
    for (const [name, pixels] of Object.entries({ Width: width, Height: height })) {
        const range = add(params, 'ParamRange', { name, T: 'DOUBLE', default: pixels, value: pixels });
        add(range, 'PhaseSourceStatic', { name: 'PhaseSourceStatic', phase: (pixels - 1) / (MAX_DIM - 1) });
        add(range, 'BehaviourDouble', { name: 'BehaviourDouble' });
        for (const kind of ['defaultRange', 'minMax', 'startStop']) add(range, 'ValueRange', { name: kind, min: 1, max: MAX_DIM });
    }
}

function label(name: string): string {
    requireValue(typeof name === 'string' && name.trim() && name.length <= 256 &&
        !/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u.test(name), '請使用 1 至 256 字的有效名稱。');
    return name;
}
function serialize(doc: XMLDocument) {
    // Engines differ on whether a parsed XML declaration is serialized.
    const body = new XMLSerializer().serializeToString(doc).replace(/^\s*<\?xml\s[^?]*\?>\s*/i, '');
    const result = declaration + body;
    checkSize(result);
    return result;
}
function makePreset(data: Layout) {
    const doc = new DOMParser().parseFromString('<XmlState/>', 'application/xml');
    const root = doc.documentElement;
    root.setAttribute('name', label(data.name || 'StagePV'));
    add(root, 'versionInfo', { name: 'Resolume Arena', majorVersion: 7, minorVersion: 22, microVersion: 0, revision: 42164 });
    const setup = add(root, 'ScreenSetup', { name: 'ScreenSetup' });
    add(setup, 'Params', { name: 'ScreenSetupParams' });
    add(setup, 'CurrentCompositionTextureSize', { width: data.canvasWidth, height: data.canvasHeight });
    const screens = add(setup, 'screens');
    const groups = new Map<string, ArenaSlice[]>();
    for (const slice of data.slices) {
        const key = label(slice.screen || 'Screen 1');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(slice);
    }
    requireValue(groups.size <= MAX_SCREENS, '請減少螢幕數量。');
    let nextId = Date.now();
    for (const [name, slices] of groups) {
        const width = dimension(slices.find(s => s.screenWidth !== undefined)?.screenWidth ?? data.canvasWidth);
        const height = dimension(slices.find(s => s.screenHeight !== undefined)?.screenHeight ?? data.canvasHeight);
        const screen = add(screens, 'Screen', { name, uniqueId: nextId++ });
        const common = add(screen, 'Params', { name: 'Params' });
        setting(common, 'Name', 'STRING', name, '');
        setting(common, 'Enabled', 'BOOL', '1', '1');
        setting(common, 'Hidden', 'BOOL', '0', '0');
        const guides = add(screen, 'guides');
        for (const type of [0, 1]) add(guides, 'ScreenGuide', { name: 'ScreenGuide', type });
        const layers = add(screen, 'layers');
        for (const slice of slices) {
            requireValue((slice.screenWidth ?? width) === width && (slice.screenHeight ?? height) === height,
                name + ' 的螢幕解析度不一致。');
            newSlice(layers, slice, nextId++);
        }
        virtualDevice(screen, name, width, height);
    }
    return serialize(doc);
}

function same(a: ArenaBox, b: ArenaBox) {
    return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}
function updateParam(layer: Element, name: 'Name' | 'Enabled', next: string) {
    const target = param(layer, 'Common', name);
    if (target) target.setAttribute('value', next);
    else {
        const common = children(layer, 'Params').find(p => p.getAttribute('name') === 'Common');
        requireValue(common, '缺少 Slice 參數組，無法安全修改副本。');
        if (name === 'Name') setting(common, name, 'STRING', next, 'Layer');
        else setting(common, name, 'BOOL', next, '1');
    }
}
function editPreset(data: Layout, xml: string) {
    const { root, doc, size, layers, data: old } = inspect(xml);
    requireValue(layers.size === data.slices.length, '副本必須保留原 Slice 數量，新增或刪除時請匯出全新的虛擬預設。');
    let changed = false;
    if (data.canvasWidth !== old.canvasWidth || data.canvasHeight !== old.canvasHeight) {
        size.setAttribute('width', String(data.canvasWidth));
        size.setAttribute('height', String(data.canvasHeight));
        changed = true;
    }
    if (data.name && data.name !== old.name && root.tagName === 'XmlState') {
        root.setAttribute('name', label(data.name));
        changed = true;
    }
    for (const slice of data.slices) {
        const id = slice.sourceId;
        requireValue(id && !id.includes('@'), '原始 Screen 或 Slice ID 遺失，請重新匯入原檔。');
        const entry = layers.get(id);
        requireValue(entry && layers.delete(id), '原始 Slice ID 未對應或重複，請重新匯入原檔。');
        const { layer, slice: base } = entry;
        requireValue((slice.screen ?? base.screen) === base.screen &&
            (slice.screenWidth ?? base.screenWidth) === base.screenWidth &&
            (slice.screenHeight ?? base.screenHeight) === base.screenHeight,
        '副本不能更換螢幕或裝置解析度，請改用新的虛擬預設。');
        if (slice.name !== base.name) { updateParam(layer, 'Name', slice.name); changed = true; }
        if (slice.enabled !== base.enabled) { updateParam(layer, 'Enabled', slice.enabled ? '1' : '0'); changed = true; }
        if (!same(slice, base)) {
            requireValue(!base.inputLocked, slice.name + ' 的輸入有遮罩或融合，請在 Arena 內調整。');
            writePoints(child(layer, 'InputRect')!, corners(slice));
            changed = true;
        }
        // Omitting output when editing means leave it alone. An input edit
        // must never silently replace a transform, a route or a device.
        if (slice.output && (!base.output || !same(slice.output, base.output))) {
            requireValue(base.output && !base.outputLocked, slice.name + ' 的輸出含特殊變形，請在 Arena 內調整。');
            const box = slice.output;
            writePoints(child(layer, 'OutputRect')!, corners(box));
            const warper = child(layer, 'Warper');
            if (warper) {
                writePoints(child(child(warper, 'BezierWarper'), 'vertices')!, grid(box));
                const map = child(warper, 'Homography');
                for (const key of ['src', 'dst']) writePoints(child(map, key)!, corners(box));
            }
            changed = true;
        }
    }
    return changed ? serialize(doc) : xml;
}

export function exportArenaXml(data: Layout, originalXml?: string): string {
    dimension(data.canvasWidth);
    dimension(data.canvasHeight);
    requireValue(Array.isArray(data.slices) && data.slices.length > 0 && data.slices.length <= MAX_SLICES,
        '請匯出 1 至 1024 個矩形 Slice。');
    for (const s of data.slices) {
        label(s.name);
        requireValue(typeof s.enabled === 'boolean' && validBox(s) && (s.output === undefined || validBox(s.output)),
            s.name + ' 的位置、寬高或啟用狀態無效。');
    }
    return originalXml === undefined ? makePreset(data) : editPreset(data, originalXml);
}
