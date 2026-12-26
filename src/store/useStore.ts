import { create } from 'zustand';
import { CONCERT_LIGHTS, DEFAULT_SPILL } from '@/lib/stage-lighting';
import { singleLedLayout } from '@/lib/led-auto';
import { persist, createJSONStorage, type PersistStorage } from 'zustand/middleware';
import * as THREE from 'three';
import { rebaseLinks, rebaseLightLink } from '@/lib/stage-links';
import { capturePoses, followsCue, recalledPose, seedTrack } from '@/lib/stage-cue';
import type { MaterialId, MaterialOverrides } from '@/lib/materials';
import { nullLocalMatrix, nullWorldMatrix, reparentTransform, isSelfOrDescendant, rigValue, validRigTarget, withoutRigValues } from '@/lib/rig-utils';

// Types based on SAD 5.1 & 5.2
export type ModelType = 'venues' | 'stage' | 'static_LED' | 'moving_LED' | 'moving_prop' | 'basic_camera' | 'floor_plan' | 'prop' | 'band';

export interface Instance {
    pos: [number, number, number];
    rot: [number, number, number];
    scale: [number, number, number];
}

export type ModelBox = {min:Instance['pos'];max:Instance['pos']};

export interface ObjectTransform {
    id: string;
    pos: [number, number, number];
    rot: [number, number, number];
    scale: [number, number, number];
}

export interface StageCue {
    id: string;
    name: string;
    transforms: ObjectTransform[];
    lightStates?: StageLightState[];       // Snapshot of all light states per cue
    rigValues?: Record<string, number>;    // 機關值快照(rigId → 值);舊 cue 無此欄位 = 不動機關
    thumbnail_url?: string;
    order: number;
}

export interface StageObject {
    id: string; // unique ID for internal tracking
    model_path: string;
    // An optional lossless delivery copy. Source remains authoritative for
    // grouping, editing, older viewers and recovery if a copy is unavailable.
    renderModel?: { source: string; file: string; meshNames: string[] };
    material_id: MaterialId;
    instances: Instance[];
    type: ModelType; // Model category type
    meshNames?: string[]; // Optional: specific mesh names to filter from the GLB
    // 新版上傳(舊物件無這兩個欄位,渲染行為不變):
    meshIndices?: number[]; // 依 GLB 場景遍歷順序指定 mesh(可對應未命名/同名 mesh);有值時優先於 meshNames
    applyNodeTransform?: boolean; // 保留 GLB 節點的位置/旋轉/縮放(聚合物件用;單一 mesh 物件直接寫進 instances)
    name?: string; // 顯示名稱:上傳時取自 3D 軟體的 mesh/檔案命名,可由使用者修改
    rigMirror?: boolean; // 鏡像跟隨:掛載於 Null 時,機關偏移以 ×-1 作用(對稱機關,如左右對開門)
    materialOverrides?: MaterialOverrides; // 材質參數微調(基底 material_id 之上的覆寫)
    venueFinish?: import('@/lib/procedural/finishes').Finish | 'classic';
    venueOverhead?: boolean;
    venuePA?: boolean;
    venueLayout?: import('@/lib/procedural/types').VenueLayout;
    venueStage?: boolean;
    venueFloor?: boolean;
    receiveLed?: boolean; // 選用 GPU 分區溢光，舊專案預設關閉
    ledResponse?: number; // 此物件接收全場分區溢光的比例，未設定為 1。不改變反射或主燈。
    planarReflector?: boolean; // 舞台板反射:此物件材質上高度 = reflectorConfig.y 的朝上表面反射 LED(lib/planar-reflection.ts)
    reflectorConfig?: { w: number; d: number; x: number; y: number; z: number }; // 只用 y(反射面高度,公尺);w/d/x/z 為舊版反射板欄位,保留相容
    parentId?: string | null; // 掛載的 Null 節點或父物件 ID;一旦有 parent,instances 的 pos/rot 即為相對 parent 的本地座標
    deckMount?: boolean; // 剛性跟隨台面，位置以台面中心為原點、公尺為單位
    cueTransform?: boolean; // 未設定的既有專案沿用記錄位置、旋轉、縮放的行為
    curvature?: number; // [NEW] Arc curvature for projection screens (-1 to 1)
    ledResolution?: { w: number; h: number }; // LED 原生解析度(像素);跨排列共用,放進畫布時作為預設大小
}

// ===== 機關系統 (Rig System) =====

/** Null 空物件:場景層級節點,位置即旋轉軸心,可巢狀 */
export interface NullNode {
    id: string;                    // `null_${Date.now()}`
    name: string;                  // 使用者命名,如「主升降軸」
    parentId: string | null;       // 掛在另一個 Null 底下;null = 場景根
    pos: [number, number, number]; // 相對 parent 的位置 = 旋轉軸心
    rot: [number, number, number]; // 基底旋轉(弧度)
}

export type RigType = 'rotation' | 'translation' | 'visibility';
export type RigAxis = 'x' | 'y' | 'z';

/** 機關:一個受限的可動自由度,目標可為 Null 或物件 instance */
export interface RigControl {
    id: string;                    // `rig_${Date.now()}`
    name: string;                  // 「升降台高度」
    targetType: 'null' | 'object';
    targetId: string;              // NullNode.id 或 StageObject.id
    instanceIndex?: number;        // targetType === 'object' 時指定 instance(預設 0)
    type: RigType;
    axis: RigAxis;
    min: number;                   // translation: scene units;rotation: 度;visibility: 0
    max: number;                   // visibility: 1
    step?: number;                 // 滑桿步進
    defaultValue: number;          // 須在 [min, max] 內;visibility: 0=隱藏 1=顯示
    color?: string;                // 分類顏色(預設 6 色之一,半透明融入面板)
    group?: string;                // 群組名稱;同名機關在前端聚合於同一標題下(空=平鋪)
}

// 機關分類顏色:淡色、半透明,與面板 UI 一致。值為 RGB,套用時自帶透明度。
export const RIG_COLORS: { id: string; label: string; rgb: string }[] = [
    { id: 'white',  label: '白', rgb: '230, 230, 235' },
    { id: 'violet', label: '紫', rgb: '139, 122, 246' },
    { id: 'blue',   label: '藍', rgb: '96, 165, 250' },
    { id: 'green',  label: '綠', rgb: '110, 200, 160' },
    { id: 'amber',  label: '橘', rgb: '230, 180, 110' },
    { id: 'rose',   label: '紅', rgb: '230, 140, 150' },
    { id: 'cyan',   label: '青', rgb: '110, 200, 210' },
    { id: 'black',  label: '黑', rgb: '60, 60, 70' },
];
export const DEFAULT_RIG_COLOR = 'white';
export function rigColorRgb(colorId?: string): string {
    return (RIG_COLORS.find(c => c.id === colorId) || RIG_COLORS[0]).rgb;
}


export type TextureType = 'image' | 'video' | 'r2_video' | 'gif';

// ===== LED 排列系統(UV 拼圖佈局)=====
// 每塊 LED 在「大圖」上對應一個像素矩形;一組矩形分配 = 一個具名排列(排列A/B/C)。
// 切換排列 → 所有 LED 按該排列的矩形讀大圖對應區域(用 repeat/offset 實現)。
export interface LedLayoutRect {
    objectId: string;       // StageObject.id
    x: number; y: number;   // 矩形左上角(像素,原點左上)
    w: number; h: number;   // 矩形寬高(像素)
    enabled: boolean;       // 此排列中是否啟用;false = 該 LED 黑屏不顯示
    // Optional export metadata. The renderer reads only the source rectangle.
    arena?: Omit<import('@/lib/arena').ArenaSlice, 'x' | 'y' | 'w' | 'h' | 'enabled'>;
}
export interface LedLayout {
    id: string;
    manualOnly?: boolean;   // 匯入後僅允許明確指定，不參與檔名或影像尺寸自動配對
    name: string;           // 自由命名:「排列A」
    canvasWidth: number;    // 大圖像素規格
    canvasHeight: number;
    rects: LedLayoutRect[];
    guideLines?: { x:number[]; y:number[] };
    outputGuides?: { screen:string; x:number[]; y:number[] }[];
}

/**
 * 像素矩形 → UV repeat/offset。
 * StagePV 使用左上像素原點。已載入的貼圖維持相同的 Y 方向。
 */
export function rectToUv(rect: { x: number; y: number; w: number; h: number }, canvasW: number, canvasH: number) {
    const rw = canvasW > 0 ? rect.w / canvasW : 1;
    const rh = canvasH > 0 ? rect.h / canvasH : 1;
    const ox = canvasW > 0 ? rect.x / canvasW : 0;
    // Y 不翻轉:編輯器畫布「上」直接對應貼圖「上」,所見即所得
    // (實測貼圖在場景的映射方向與畫布一致,先前的翻轉造成上下顛倒)
    const oy = canvasH > 0 ? rect.y / canvasH : 0;
    return { repeat: [rw, rh] as [number, number], offset: [ox, oy] as [number, number] };
}

export interface ContentTexture {
    id: string;
    name: string;
    file_path: string;
    type: TextureType; // 'image', 'video', or 'r2_video'
    thumbnail_url?: string;
    file_size?: number; // bytes
    timelineCues?: VideoTimelineCue[]; // [NEW] Time-based cue sequence
    
    // Multi-screen / Mapping Properties
    targetNodeId?: string; // target stage object internal ID to apply to
    width?: number;
    height?: number;
    x?: number;
    y?: number;
}

export interface SpotLightConfig {
    name: string;                           // Display name (主燈 Key, 補光 Fill, 背光 Rim)
    position: [number, number, number];     // XYZ position
    intensity: number;                      // 0-10
    angle: number;                          // 0-Math.PI/2 (spotlight cone angle)
    distance: number;                       // 0-50 (max range)
    color: string;                          // hex color
    enabled: boolean;                       // on/off toggle
    castShadow: boolean;                    // shadow toggle
}

// === Stage Lighting System ===
export type StageLightType = 'spot' | 'point' | 'rect' | 'strip';

export interface StageLightState {
    id: string;
    position: [number, number, number];
    rotation: [number, number, number];
    intensity: number;
    color: string;
    enabled: boolean;
}

export interface StageLight {
    id: string;
    name: string;
    type: StageLightType;
    position: [number, number, number];
    rotation: [number, number, number];     // Euler rotation for direction (default: pointing down)
    intensity: number;                      // 0-30
    color: string;                          // hex color
    enabled: boolean;
    castShadow: boolean;
    parentId?: string;                      // Follow parent object (e.g. truss)

    // SpotLight specific
    angle?: number;        // 0-Math.PI/2
    penumbra?: number;     // 0-1
    distance?: number;     // 0-100

    // RectAreaLight / StripLight specific
    width?: number;
    height?: number;       // strip uses fixed 0.1
}

// R2 Video for Image Progress feature
export interface VideoTimelineCue {
    id: string;        // Unique ID for the timeline cue marker
    time: number;      // Video timecode in seconds
    cueId: string;     // Target StageCue ID to transition to
    duration?: number; // [NEW] Transition duration in seconds to this cue
}

export interface VideoFolder {
    id: string;
    name: string;
    createdAt: number;
    isCollapsed: boolean;
}

export interface R2Video {
    id: string;           // Unique video ID (for share links)
    filename: string;     // Original filename (for watermark)
    r2_url: string;       // Full R2 URL
    uploadedAt: number;   // Timestamp
    folderId?: string;    // [NEW] Folder assignment
    cueId?: string;       // [NEW] Associated cue ID for sharing with a specific scene state
    timelineCues?: VideoTimelineCue[]; // [NEW] Time-based cue sequence
}


export interface GDriveVideo {
    id: string;           // Global internal unique ID
    driveFileId: string;  // Google Drive File ID
    filename: string;
    thumbnail_url?: string;
    uploadedAt: number;
    folderId?: string;
    cueId?: string;
    layoutId?: string; // 手動指定 UV 排列('__default__'=強制預設;未設=檔名自動偵測)
    cuePoint?: number | null;
    size?: string;
    timelineCues?: VideoTimelineCue[];
}

// Paper Figure (Billboard Sprite) for scale reference
export interface PaperFigure {
    id: string;
    position: [number, number, number];
    scale: number;   // uniform scale (default 1)
    color: string;   // hex color
}

export interface CameraView {
    id: string;
    name: string;
    camera: {
        position: [number, number, number];
        target: [number, number, number];
        fov: number;              // 垂直 FOV(度);由 focalLength 換算而來(向下相容舊視角)
        focalLength?: number;     // 焦距 mm(35mm full-frame 等效);導播機位的通用語言
        frameAspect?: number;     // 直式螢幕保留指定寬高比的水平取景
    };
    thumbnail_url?: string;
    order: number;
}

// ===== 真實攝影機參數:焦距 ↔ FOV 換算(35mm full-frame 等效,感光元件 36×24mm)=====
// 垂直 FOV = 2·atan(12 / f);f=24mm→53°、f=35mm→37.8°、f=50mm→27°、f=85mm→16°
export function focalToFov(focalMm: number): number {
    if (!Number.isFinite(focalMm) || focalMm <= 0) return 50;
    return 2 * Math.atan(12 / focalMm) * (180 / Math.PI);
}
export function fovToFocal(fovDeg: number): number {
    if (!Number.isFinite(fovDeg) || fovDeg <= 0 || fovDeg >= 180) return 35;
    return 12 / Math.tan((fovDeg * Math.PI / 180) / 2);
}

export interface MaterialSlot {
    id: string;
    name: string;
    materialId: MaterialId;
}

export type RenderMode = 'wireframe' | 'beauty' | 'clay';

interface State {
    mode: 'admin' | 'client';
    isMobile: boolean;
    stageObjects: StageObject[];
    views: CameraView[];
    cues: StageCue[];          // [NEW] List of saved cues
    activeCueId: string | null; // [NEW] Current applied cue
    r2Videos: R2Video[];        // [NEW] R2 videos for Image Progress
    videoFolders: VideoFolder[]; // [NEW] Folders for R2 videos
    gdriveVideos: GDriveVideo[];
    gdriveFolders: Record<string, string>; // Maps projectId to folderId

    capturePending: boolean;
    activeViewId: string | null;
    contentTextures: ContentTexture[];
    activeContentId: string | null;
    // 後台鎖定的分享預設內容(內容輸入的圖片/影片)。跨端同步欄位,刻意不進 persist。
    defaultContentId: string | null;
    renderMode: RenderMode;
    ambientIntensity: number;
    directionalIntensity: number;
    mainLightAzimuth: number;      // horizontal angle in degrees (0-360)
    mainLightElevation: number;    // vertical angle in degrees (10-90)
    bloomIntensity: number;
    bloomThreshold: number;
    fov: number; // [NEW] Global FOV state

    // 機關系統 (Rig System)
    nulls: NullNode[];                    // Null 空物件(跨端同步)
    rigs: RigControl[];                   // 機關定義(跨端同步)
    rigValues: Record<string, number>;    // rigId → 當前值(runtime,不同步、不持久化)

    // Loading State
    isLoading: boolean;
    loadingMessage: string;

    videoPlaying: boolean;
    videoVolume: number;
    videoCurrentTime: number;
    videoDuration: number;
    isRecordingMode: boolean;
    recordingHeight: 720 | 1080;

    // Editor State [NEW]
    selectedObjectId: string | null;
    selectedLightId: string | null;  // Selected stage light for TransformControls
    selectedNullId: string | null;   // Selected rig Null node for TransformControls
    transformMode: 'translate' | 'rotate' | 'scale';
    gizmoEnabled: boolean; // [NEW] Toggle for transform controls
    hoveredObjectName: string | null; // 滑鼠懸停的模型名稱(runtime-only,後台 tooltip 用)
    setHoveredObjectName: (name: string | null) => void;

    // Drawing & Screenshot State [NEW]
    drawingMode: boolean;
    screenshotToast: boolean;

    // Measurement Mode [NEW]
    measureMode: boolean;

    // Camera Stream State [NEW]
    cameraStreamActive: boolean;
    cameraInput: MediaStream | null; // Runtime only. Never serialize a browser capture.
    cameraStreamDeviceId: string | null;
    cameraStreamMode: 'webcam' | 'screen'; // 訊號來源:webcam 或螢幕/視窗擷取(runtime-only)
    screenCropRatio: number;          // 螢幕擷取保留底部高度比例(0~1;後台預設,同步)
    screenCropOverride: number | null; // 客戶端臨時覆蓋(runtime-only,不同步;null=用後台預設)
    cameraStreamError: string | null;

    // Paper Figure State [NEW]
    paperFigures: PaperFigure[];
    paperFigureMode: boolean;

    // Walk Mode (First Person) [NEW]
    walkMode: boolean;
    walkMoveInput: { x: number; y: number }; // joystick input for mobile

    // Floor Plan Texture [NEW]
    floorPlanTextureUrl: string | null;
    floorRegistration: import('@/lib/design/plan').Registration | null;
    // Transient editor overlay. Blob URLs and visibility never enter the document.
    floorReference: { url: string; plan: import('@/lib/design/plan').Registration; through?: boolean } | null;

    // Perfect Render Mode [NEW]
    perfectRenderEnabled: boolean;
    perfectLightScale: number;     // 完美渲染的燈光補償:完美渲染另有環境光 IBL,需降低直接光 0-1.5
    ledSpillIntensity: number;     // LED 溢光:以 LED 內容平均色打亮環境 0-3
    reflectionMirror: number;      // 0-1
    reflectionBlur: number;        // 0-20
    reflectionMetalness: number;   // 0-1
    envPreset: string;             // 'studio' | 'city' | 'sunset' | 'warehouse' | 'forest' | 'apartment' | 'park' | 'lobby'
    envIntensity: number;          // 0-3
    contactShadow: boolean;
    toneMapping: boolean;
    spotLights: SpotLightConfig[];  // Legacy - kept for migration
    stageLights: StageLight[];     // Dynamic stage lighting system
    materialSlots: MaterialSlot[]; // [NEW] Custom material slots

    setMode: (mode: 'admin' | 'client') => void;
    setIsMobile: (isMobile: boolean) => void;
    addObject: (obj: StageObject) => void;
    updateObjectInstances: (id: string, instances: Instance[]) => void;
    updateObjectMaterial: (id: string, materialId: MaterialId) => void;

    // Material Slots Actions
    addMaterialSlot: (slot: MaterialSlot) => void;
    updateMaterialSlot: (id: string, updates: Partial<MaterialSlot>) => void;
    removeMaterialSlot: (id: string) => void;
    setMaterialSlots: (slots: MaterialSlot[]) => void;

    // Cue Actions [NEW]
    addCue: (name: string) => void;
    updateCue: (id: string) => void;
    renameCue: (id: string, name: string) => void;
    removeCue: (id: string) => void;
    applyCue: (id: string) => void;

    setSelectedObject: (id: string | null) => void;
    setSelectedLight: (id: string | null) => void;  // Select stage light
    setTransformMode: (mode: 'translate' | 'rotate' | 'scale') => void;
    setGizmoEnabled: (enabled: boolean) => void; // [NEW]

    // Perfect Render Actions [NEW]
    setFloorPlanTexture: (url: string | null) => void; // [NEW]
    setPerfectRenderEnabled: (enabled: boolean) => void;
    setPerfectLightScale: (value: number) => void;
    setLedSpillIntensity: (value: number) => void;
    setReflectionMirror: (value: number) => void;
    setReflectionBlur: (value: number) => void;
    setReflectionMetalness: (value: number) => void;
    setEnvPreset: (preset: string) => void;
    setEnvIntensity: (intensity: number) => void;
    setContactShadow: (enabled: boolean) => void;
    setToneMapping: (enabled: boolean) => void;
    updateSpotLight: (index: number, config: Partial<SpotLightConfig>) => void;
    updateObjectTransform: (id: string, pos: [number, number, number], rot: [number, number, number], scale: [number, number, number]) => void;

    // Stage Light CRUD
    addStageLight: (light: StageLight) => void;
    removeStageLight: (id: string) => void;
    updateStageLight: (id: string, updates: Partial<StageLight>) => void;
    duplicateStageLight: (id: string) => void;
    setStageLights: (lights: StageLight[]) => void;
    linkObject: (childId: string, parentId: string | null) => void; // [NEW] Link/unlink parent

    addView: (view: CameraView) => void;
    removeObject: (id: string) => void;
    updateObject: (id: string, patch: Partial<Omit<StageObject, 'id'>>) => void;

    // 機關系統 actions
    addNull: (node: NullNode) => void;
    updateNull: (id: string, patch: Partial<Omit<NullNode, 'id'>>) => void;
    removeNull: (id: string) => void;
    setObjectParent: (objectId: string, parentId: string | null) => void;
    addRig: (rig: RigControl) => void;
    updateRig: (id: string, patch: Partial<Omit<RigControl, 'id'>>) => void;
    removeRig: (id: string) => void;
    setRigValue: (rigId: string, value: number) => void;
    resetRigValues: () => void;
    animateRigValues: (target: Record<string, number>, duration?: number) => void;
    moveRig: (id: string, direction: -1 | 1) => void;
    reorderRigs: (fromIndex: number, toIndex: number) => void;
    setSelectedNull: (id: string | null) => void;

    // UI 共享狀態:左側小工具列展開(供 RigPanel 等浮動面板避讓)
    toolbarExpanded: boolean;
    setToolbarExpanded: (expanded: boolean) => void;

    // UI 共享狀態:左下 Cues/視角面板展開(供 RigPanel 收合按鈕對齊)
    bottomPanelExpanded: boolean;
    setBottomPanelExpanded: (expanded: boolean) => void;

    // 載入狀態:資產完成後是否已實際渲染出首幀(真實 loading 畫面的最終關卡)
    firstFrameRendered: boolean;
    setFirstFrameRendered: (rendered: boolean) => void;

    addContentTexture: (texture: ContentTexture) => void;
    removeContentTexture: (id: string) => void;
    updateContentTexture: (id: string, updates: Partial<ContentTexture>) => void;
    setActiveContent: (id: string | null) => void;
    setDefaultContent: (id: string | null) => void;
    setRenderMode: (mode: RenderMode) => void;
    setAmbientIntensity: (intensity: number) => void;
    setDirectionalIntensity: (intensity: number) => void;
    setMainLightAzimuth: (azimuth: number) => void;
    setMainLightElevation: (elevation: number) => void;
    setBloomIntensity: (intensity: number) => void;
    setBloomThreshold: (threshold: number) => void;
    setFov: (fov: number) => void; // [NEW]
    setVideoPlaying: (playing: boolean) => void;
    setVideoVolume: (volume: number) => void;
    setVideoCurrentTime: (time: number) => void;
    setVideoDuration: (duration: number) => void;
    setRecordingMode: (recording: boolean) => void;

    triggerCapture: () => void;
    confirmCapture: (cameraData: { position: [number, number, number], target: [number, number, number], fov: number }) => void;
    removeView: (id: string) => void;
    setActiveView: (id: string | null) => void;

    // Drawing & Screenshot Actions [NEW]
    setDrawingMode: (enabled: boolean) => void;
    showScreenshotToast: () => void;

    // Measurement Mode Actions [NEW]
    setMeasureMode: (enabled: boolean) => void;

    // Camera Stream Actions [NEW]
    setCameraStreamActive: (active: boolean) => void;
    setCameraStreamDeviceId: (deviceId: string | null) => void;
    setCameraStreamMode: (mode: 'webcam' | 'screen') => void;
    setScreenCropRatio: (ratio: number) => void;
    setScreenCropOverride: (ratio: number | null) => void;
    setCameraStreamError: (error: string | null) => void;

    // Paper Figure Actions [NEW]
    setPaperFigureMode: (enabled: boolean) => void;
    addPaperFigure: (figure: PaperFigure) => void;
    removePaperFigure: (id: string) => void;
    updatePaperFigurePosition: (id: string, position: [number, number, number]) => void;
    updatePaperFigureScale: (id: string, scale: number) => void;
    clearAllPaperFigures: () => void;
    setPaperFigures: (figures: PaperFigure[]) => void;

    // Walk Mode Actions [NEW]
    setWalkMode: (enabled: boolean) => void;
    setWalkMoveInput: (input: { x: number; y: number }) => void;

    setLoading: (loading: boolean, message?: string) => void;
    loadState: (state: Partial<State>) => void;

    // Batch setters for loading project data
    setStageObjects: (objects: StageObject[]) => void;
    setViews: (views: CameraView[]) => void;
    renameView: (id: string, name: string) => void;
    reorderViews: (fromIndex: number, toIndex: number) => void;
    setViewFocal: (id: string, focalMm: number) => void;
    showCameraModels: boolean; // 3D 場景顯示機位模型(runtime-only)
    setShowCameraModels: (show: boolean) => void;

    // 客戶簡易後台:密碼雜湊(同步,主後台設定;僅存 SHA-256,無明文)+ 編輯模式(runtime)
    clientEditPasswordHash: string | null;
    setClientEditPasswordHash: (hash: string | null) => void;
    clientEditMode: boolean;
    /** 直播角色(runtime-only):off=無 / broadcasting=操作端 / following=跟隨中 / pausedFollow=暫離跟隨 */
    liveRole: 'off' | 'broadcasting' | 'following' | 'pausedFollow';
    liveRigHold: boolean;
    // A paused manual recall is distinct from the Cue highlighted for
    // editing. A later seek returns to the movie timeline without losing
    // the editor selection. Never save this temporary choice in a project.
    pausedCueId: string | null;
    setLiveRole: (r: 'off' | 'broadcasting' | 'following' | 'pausedFollow') => void;
    setClientEditMode: (on: boolean) => void;

    // 精簡預覽模式:客戶端一鍵只渲染 LED + 後台指定保留的模型,鎖 60fps(弱電腦友善)
    liteMode: boolean;                 // runtime-only(客戶端開關)
    liteModeDefault: boolean;          // 後台預設:客戶端載入時自動套用精簡渲染(同步)
    setLiteMode: (on: boolean) => void;
    setLiteModeDefault: (on: boolean) => void;
    liteModeKeepIds: string[];         // 後台指定精簡模式仍保留的模型 id(同步)
    toggleLiteModeKeep: (id: string) => void;
    setContentTextures: (textures: ContentTexture[]) => void;
    setCues: (cues: StageCue[]) => void; // [NEW]

    // R2 Video Actions [NEW]
    setR2Videos: (videos: R2Video[]) => void;
    setVideoFolders: (folders: VideoFolder[]) => void;
    addR2Video: (video: R2Video) => void;
    removeR2Video: (id: string) => void;
    updateR2Video: (id: string, updates: Partial<R2Video>) => void;
    addVideoFolder: (folder: VideoFolder) => void;
    updateVideoFolder: (id: string, updates: Partial<VideoFolder>) => void;
    removeVideoFolder: (id: string) => void;

    // GDrive Actions
    setGDriveVideos: (videos: GDriveVideo[]) => void;

    // LED 排列系統
    ledLayouts: LedLayout[];
    activeLedLayoutId: string | null;
    autoMatchLedLayout: boolean;
    setAutoMatchLedLayout: (enabled: boolean) => void;
    clientLayoutOverride: string | null | undefined; // 客戶端臨時覆蓋(runtime-only,不同步);undefined=未覆蓋跟隨後台,null=強制預設,string=指定排列
    clientLayoutRevision: number;
    clientSingleLedLayout: LedLayout | null;
    setClientLayoutOverride: (id: string | null | undefined, origin?: 'auto' | 'live') => void;
    addLedLayout: (name: string, canvasWidth: number, canvasHeight: number) => void;
    updateLedLayout: (id: string, patch: Partial<Omit<LedLayout, 'id'>>) => void;
    removeLedLayout: (id: string) => void;
    setActiveLedLayout: (id: string | null) => void;

    // 物件世界空間包圍盒快取(runtime-only,由渲染層計算後寫入,不同步)
    objectBounds: Record<string, ModelBox & { local?: ModelBox }>;
    setObjectBounds: (objectId: string, min: Instance['pos'], max: Instance['pos'], local?: ModelBox) => void;
    setLedRect: (layoutId: string, objectId: string, patch: Partial<LedLayoutRect>) => void;
    setLedResolution: (objectId: string, w: number, h: number) => void;
    addLedToLayout: (layoutId: string, objectId: string) => void;
    removeLedFromLayout: (layoutId: string, objectId: string) => void;
    setAllGDriveFolders: (mapping: Record<string, string>) => void;
    setGDriveFolder: (projectId: string, folderId: string) => void;
    addGDriveVideo: (video: GDriveVideo) => void;
    removeGDriveVideo: (id: string) => void;
    updateGDriveVideo: (id: string, updates: Partial<GDriveVideo>) => void;

    // Timeline Cues [NEW]
    addTimelineCue: (videoId: string, cue: VideoTimelineCue) => void;
    removeTimelineCue: (videoId: string, cueId: string) => void;
    updateTimelineCue: (videoId: string, cueId: string, updates: Partial<VideoTimelineCue>) => void;
}

// ===== 機關值動畫(cue 切換時平滑過渡)=====
let rigAnimFrame: number | null = null;
export function isRigAnimating() { return rigAnimFrame !== null; }
export function cancelRigAnimation() {
    if (rigAnimFrame !== null && typeof window !== 'undefined') {
        cancelAnimationFrame(rigAnimFrame);
        rigAnimFrame = null;
    }
}

/** 快照所有機關的有效值(未調整過的補上 defaultValue,確保 cue 完整且可重現) */
function snapshotRigValues(rigs: RigControl[], rigValues: Record<string, number>): Record<string, number> {
    const snapshot: Record<string, number> = {};
    rigs.forEach(r => { snapshot[r.id] = rigValue(r, rigValues[r.id]); });
    return snapshot;
}

// Playback is transient. Keep the current pose in memory so an explicit
// “update Cue” still captures it, without writing the project every video frame.
let samplingTimeline = false;
let temporaryScene = false;

/** Keep shared views and the bundled example isolated from the local editor draft. */
export function previewLocalScene(snapshot: Partial<State>) {
    const previous = useStore.getState();
    temporaryScene = true;
    useStore.setState({ ...useStore.getInitialState(), ...snapshot }, true);
    return () => {
        if (!temporaryScene) return;
        useStore.setState(previous, true);
        temporaryScene = false;
    };
}
export function isSamplingTimeline() { return samplingTimeline; }
export function applyTimelineFrame(patch: Partial<Pick<State, 'stageObjects' | 'stageLights' | 'rigValues'>>) {
    samplingTimeline = true;
    try {
        useStore.setState(patch);
    } finally {
        samplingTimeline = false;
    }
}

// Zustand persist runs even when a transient key such as the video clock changes.
// Compare immutable references before JSON serialization, not after it.
function projectStorage(): PersistStorage<Partial<State>> | undefined {
    const json = createJSONStorage<Partial<State>>(() => localStorage);
    if (!json) return undefined;
    let last: Partial<State> | undefined;
    return {
        getItem: name => json.getItem(name),
        removeItem(name) {
            last = undefined;
            return json.removeItem(name);
        },
        setItem(name, snapshot) {
            if (temporaryScene) return;
            const data = snapshot.state;
            const previous = last;
            if (previous && (Object.keys(data) as (keyof State)[]).every(key => data[key] === previous[key])) return;
            if (samplingTimeline) {
                last = data;
                return;
            }
            const result = json.setItem(name, snapshot);
            last = data;
            return result;
        },
    };
}

export const useStore = create<State>()(
    persist(
        (set, get) => ({
            mode: 'client',
            isMobile: false,
            stageObjects: [],
            views: [],
            showCameraModels: false,
            clientEditPasswordHash: null,
            clientEditMode: false,
            liveRole: 'off',
            liveRigHold: false,
            pausedCueId: null,
            liteMode: false,
            liteModeDefault: false,
            liteModeKeepIds: [],
            cues: [],
            activeCueId: null,
            r2Videos: [],
            videoFolders: [],
            gdriveVideos: [],
            ledLayouts: [],
            activeLedLayoutId: null,
            autoMatchLedLayout: false,
            clientLayoutOverride: undefined,
            clientLayoutRevision: 0,
            clientSingleLedLayout: null,
            objectBounds: {},
            gdriveFolders: {},
            materialSlots: [],
            capturePending: false,
            activeViewId: null,
            contentTextures: [],
            activeContentId: null,
            defaultContentId: null,
            renderMode: 'beauty',
            ...CONCERT_LIGHTS,
            mainLightAzimuth: 45,
            mainLightElevation: 55,
            bloomIntensity: 0,
            bloomThreshold: 0.7,
            fov: 50, // Default FOV

            selectedObjectId: null,
            selectedLightId: null,
            selectedNullId: null,
            toolbarExpanded: false,
            bottomPanelExpanded: false,
            firstFrameRendered: false,
            transformMode: 'translate',
            gizmoEnabled: false, // [NEW] Default off
            hoveredObjectName: null,

            // Drawing & Screenshot defaults
            drawingMode: false,
            screenshotToast: false,

            // Measurement Mode default
            measureMode: false,

            // Camera Stream defaults [NEW]
            cameraStreamActive: false,
            cameraInput: null,
            cameraStreamDeviceId: null,
            cameraStreamMode: 'webcam',
            screenCropRatio: 1,
            screenCropOverride: null,
            cameraStreamError: null,

            // Paper Figure defaults
            paperFigures: [],
            paperFigureMode: false,

            // Walk Mode defaults
            walkMode: false,
            walkMoveInput: { x: 0, y: 0 },

            // Floor Plan Texture default
            floorPlanTextureUrl: null,
            floorRegistration: null,
            floorReference: null,

            // Perfect Render defaults
            perfectRenderEnabled: false,
            perfectLightScale: 0.45,
            ledSpillIntensity: DEFAULT_SPILL,
            reflectionMirror: 0.6,
            reflectionBlur: 8,
            reflectionMetalness: 0.8,
            envPreset: 'studio',
            contactShadow: true,
            toneMapping: true,
            spotLights: [
                { name: '主燈 Key', position: [0, 12, 0] as [number, number, number], intensity: 3, angle: 0.6, distance: 30, color: '#ffffff', enabled: false, castShadow: true },
                { name: '補光 Fill', position: [8, 8, 8] as [number, number, number], intensity: 1.5, angle: 0.5, distance: 25, color: '#ffeedd', enabled: false, castShadow: false },
                { name: '背光 Rim', position: [-5, 6, -8] as [number, number, number], intensity: 1.0, angle: 0.4, distance: 20, color: '#ddeeff', enabled: false, castShadow: false },
            ],
            stageLights: [],

            // 機關系統
            nulls: [],
            rigs: [],
            rigValues: {},

            // Loading State
            isLoading: false,
            loadingMessage: '',

            videoPlaying: true,
            videoVolume: 0,
            videoCurrentTime: 0,
            videoDuration: 0,
            isRecordingMode: false,
            recordingHeight: 1080,

            setMode: (mode) => set({ mode }),
            setIsMobile: (isMobile) => set({ isMobile }),
            addObject: (obj) => set((state) => ({
                stageObjects: [...state.stageObjects, obj],
                // When adding object, if Cue 0 exists, maybe we should update it? 
                // For now, let's keep it simple. User needs to update Cue 0 manually or we auto-update on save.
            })),
            updateObjectInstances: (id, instances) => set((state) => ({
                stageObjects: state.stageObjects.map(obj => obj.id === id ? { ...obj, instances } : obj)
            })),
            updateObjectMaterial: (id, materialId) => set((state) => ({
                stageObjects: state.stageObjects.map(obj => obj.id === id ? { ...obj, material_id: materialId } : obj)
            })),

            // --- Cue Actions ---
            addCue: (name) => set((state) => {
                const transforms = capturePoses(state.stageObjects);

                // Snapshot light states
                const lightStates: StageLightState[] = state.stageLights.map(l => ({
                    id: l.id,
                    position: [...l.position] as [number, number, number],
                    rotation: [...l.rotation] as [number, number, number],
                    intensity: l.intensity,
                    color: l.color,
                    enabled: l.enabled,
                }));

                const stamp = 'cue_' + Date.now();
                let id = stamp, suffix = 1;
                while (state.cues.some(c => c.id === id)) id = stamp + '_' + suffix++;
                const newCue: StageCue = {
                    id,
                    name,
                    transforms,
                    lightStates,
                    rigValues: snapshotRigValues(state.rigs, state.rigValues),
                    order: state.cues.length
                };

                return {
                    cues: [...state.cues, newCue],
                    activeCueId: newCue.id
                };
            }),

            updateCue: (id) => set((state) => {

                const lightStates: StageLightState[] = state.stageLights.map(l => ({
                    id: l.id,
                    position: [...l.position] as [number, number, number],
                    rotation: [...l.rotation] as [number, number, number],
                    intensity: l.intensity,
                    color: l.color,
                    enabled: l.enabled,
                }));

                return {
                    cues: state.cues.map(c => c.id === id
                        ? { ...c, transforms: capturePoses(state.stageObjects, c), lightStates, rigValues: snapshotRigValues(state.rigs, state.rigValues) }
                        : c)
                };
            }),

            // 僅改名稱,不動狀態快照
            renameCue: (id, name) => set((state) => ({
                cues: state.cues.map(c => c.id === id ? { ...c, name } : c)
            })),

            removeCue: (id) => {
                if (get().activeCueId === id) cancelRigAnimation();
                set(state => ({
                    cues: state.cues.filter(c => c.id !== id),
                    activeCueId: state.activeCueId === id ? null : state.activeCueId
                }));
            },

            applyCue: (id) => {
                const cue = get().cues.find(c => c.id === id);
                if (!cue) return;
                cancelRigAnimation();

                set((state) => {

                    const transforms = new Map(cue.transforms?.map(t => [t.id, t]));
                    let moved = false;
                    const objects = state.stageObjects.map(obj => {
                        const t = transforms.get(obj.id);
                        if (!t || !followsCue(obj)) return obj;
                        const prev = obj.instances[0];
                        if (prev && t.pos.every((v,i) => v === prev.pos[i]) && t.rot.every((v,i) => v === prev.rot[i])
                            && t.scale.every((v,i) => v === prev.scale[i])) return obj;
                        moved = true;
                        return {
                            ...obj,
                            instances: [recalledPose({ ...prev, pos: t.pos, rot: t.rot, scale: t.scale }), ...obj.instances.slice(1)],
                        };
                    });
                    const lights = new Map(cue.lightStates?.map(l => [l.id, l]));
                    // Old Cues may contain deleted lights. Don't dirty the
                    // entire lighting field for missing or identical snapshots.
                    let lightChanged = false;
                    const nextLights = lights.size ? state.stageLights.map(light => {
                        const saved = lights.get(light.id);
                        if (!saved) return light;
                        if (saved.intensity === light.intensity && saved.enabled === light.enabled &&
                            saved.color === light.color && saved.position?.every((v,i) => v === light.position[i]) &&
                            saved.rotation?.every((v,i) => v === light.rotation[i])) return light;
                        lightChanged = true;
                        return { ...light, ...saved };
                    }) : state.stageLights;
                    return {
                        ...(moved ? { stageObjects: objects } : {}),
                        ...(lightChanged ? { stageLights: nextLights } : {}),
                        activeCueId: id,
                        pausedCueId: !state.videoPlaying && state.activeContentId ? id : null,
                    };
                });

                // 機關值:平滑動畫過渡到 cue 的快照(滑桿與場景同步動)
                if (cue.rigValues && Object.keys(cue.rigValues).length > 0) {
                    get().animateRigValues(cue.rigValues, 800);
                }
            },

            setSelectedObject: (id) => set({ selectedObjectId: id, selectedLightId: null, selectedNullId: null }),
            setSelectedLight: (id) => set({ selectedLightId: id, selectedObjectId: null, selectedNullId: null }),
            setSelectedNull: (id) => set({ selectedNullId: id, selectedObjectId: null, selectedLightId: null }),
            setTransformMode: (mode) => set({ transformMode: mode }),
            setHoveredObjectName: (name) => set({ hoveredObjectName: name }),
            setGizmoEnabled: (enabled) => set({
                gizmoEnabled: enabled,
                ...(!enabled ? { selectedObjectId: null, selectedLightId: null, selectedNullId: null } : {}),
            }),

            // Floor Plan Texture Action
            setFloorPlanTexture: (url) => set({ floorPlanTextureUrl: url }),

            // Perfect Render Actions
            setPerfectRenderEnabled: (enabled) => set({ perfectRenderEnabled: enabled }),
            setPerfectLightScale: (value) => set({ perfectLightScale: value }),
            setLedSpillIntensity: (value) => set({ ledSpillIntensity: value }),
            setReflectionMirror: (value) => set({ reflectionMirror: value }),
            setReflectionBlur: (value) => set({ reflectionBlur: value }),
            setReflectionMetalness: (value) => set({ reflectionMetalness: value }),
            setEnvPreset: (preset) => set({ envPreset: preset }),
            setEnvIntensity: (intensity) => set({ envIntensity: intensity }),
            setContactShadow: (enabled) => set({ contactShadow: enabled }),
            setToneMapping: (enabled) => set({ toneMapping: enabled }),
            updateSpotLight: (index, config) => set((state) => ({
                spotLights: state.spotLights.map((light, i) =>
                    i === index ? { ...light, ...config } : light
                ),
            })),

            // --- Stage Light CRUD ---
            addStageLight: (light) => set((state) => ({
                stageLights: [...state.stageLights, light]
            })),
            removeStageLight: (id) => set((state) => ({
                stageLights: state.stageLights.filter(l => l.id !== id),
                cues: state.cues.map(cue => cue.lightStates?.some(l => l.id === id)
                    ? { ...cue, lightStates: cue.lightStates.filter(l => l.id !== id) } : cue),
                selectedLightId: state.selectedLightId === id ? null : state.selectedLightId,
            })),
            updateStageLight: (id, updates) => set(state => {
                if ('parentId' in updates) return rebaseLightLink(state, id, updates);
                return { stageLights: state.stageLights.map(l => l.id === id ? { ...l, ...updates, id } : l) };
            }),
            duplicateStageLight: (id) => set((state) => {
                const src = state.stageLights.find(l => l.id === id);
                if (!src) return {};
                const dup: StageLight = {
                    ...src,
                    id: `light_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    name: `${src.name} (copy)`,
                    position: [src.position[0] + 1, src.position[1], src.position[2]] as [number, number, number],
                };
                return { stageLights: [...state.stageLights, dup] };
            }),
            setStageLights: (lights) => set({ stageLights: lights }),

            updateObjectTransform: (id, pos, rot, scale) => set((state) => ({
                stageObjects: state.stageObjects.map(obj => {
                    if (obj.id === id) {
                        return {
                            ...obj,
                            instances: [{ ...obj.instances[0], pos, rot, scale }, ...obj.instances.slice(1)]
                        };
                    }
                    return obj;
                })
            })),

            linkObject: (childId, parentId) => set(state => {
                const child = state.stageObjects.find(o => o.id === childId);
                if (!child || (child.parentId ?? null) === parentId) return state;
                if (parentId && (!state.stageObjects.some(o => o.id === parentId) ||
                    isSelfOrDescendant(state.stageObjects, childId, parentId))) return state;
                return rebaseLinks(state, state.stageObjects.map(o => o.id === childId ? { ...o, parentId, deckMount: false } : o));
            }),

            addView: (view) => set((state) => ({ views: [...state.views, view] })),

            updateObject: (id, patch) => set((state) => {
                let cues = state.cues;
                const stageObjects = state.stageObjects.map(obj => {
                    if (obj.id !== id) return obj;
                    const updated = { ...obj, ...patch, id };
                    if (patch.cueTransform === true && !followsCue(obj)) cues = seedTrack(cues, updated);
                    return updated;
                });
                return { stageObjects, cues };
            }),

            removeObject: (id) => set((state) => {
                const removed = state.stageObjects.find(o => o.id === id);
                if (!removed) return state;
                const deleted = new Set(state.rigs.filter(r => r.targetType === 'object' && r.targetId === id).map(r => r.id));
                const objectBounds = { ...state.objectBounds };
                delete objectBounds[id];
                const objects = state.stageObjects.filter(o => o.id !== id).map(o => {
                    if (o.parentId !== id) return o;
                    const parentId = removed.parentId && removed.parentId !== id &&
                        !isSelfOrDescendant(state.stageObjects, o.id, removed.parentId) ? removed.parentId : null;
                    return { ...o, parentId, deckMount: !!(parentId && removed.deckMount), rigMirror: !!removed.rigMirror };
                });
                const result = rebaseLinks(state, objects, state.nulls, id);
                return {
                    ...result,
                    liteModeKeepIds: state.liteModeKeepIds.filter(k => k !== id),
                    ledLayouts: state.ledLayouts.map(l => l.rects.some(r => r.objectId === id)
                        ? { ...l, rects: l.rects.filter(r => r.objectId !== id) } : l),
                    selectedObjectId: state.selectedObjectId === id ? null : state.selectedObjectId,
                    objectBounds,
                    rigs: state.rigs.filter(r => !deleted.has(r.id)),
                    ...withoutRigValues(deleted, state.rigValues, result.cues),
                };
            }),

            // ===== 機關系統 actions =====
            addNull: (node) => set(state => {
                if (state.nulls.some(n => n.id === node.id) ||
                    (node.parentId && !state.nulls.some(n => n.id === node.parentId))) return state;
                return { nulls: [...state.nulls, node] };
            }),

            updateNull: (id, patch) => set((state) => {
                const node = state.nulls.find(n => n.id === id);
                if (!node) return state;
                const { parentId } = patch;
                let next = { ...node, ...patch, id };
                if (parentId !== undefined && parentId !== node.parentId) {
                    if (parentId && (!state.nulls.some(n => n.id === parentId) ||
                        isSelfOrDescendant(state.nulls, id, parentId))) return state;
                    const pose = reparentTransform(node.pos, node.rot,
                        nullWorldMatrix(node.parentId, state.nulls), nullWorldMatrix(parentId, state.nulls));
                    next = { ...node, ...pose, ...patch, id };
                }
                return { nulls: state.nulls.map(n => n.id === id ? next : n) };
            }),

            // 刪除 Null:子節點與子物件重新掛回其 parent,世界位置保持不變;
            // 指向此 Null 的機關一併清除。
            removeNull: (id) => set((state) => {
                const node = state.nulls.find(n => n.id === id);
                if (!node) return {};

                const nodeLocal = nullLocalMatrix(node);
                const identity = new THREE.Matrix4();

                const nulls = state.nulls
                    .filter(n => n.id !== id)
                    .map(n => {
                        if (n.parentId !== id) return n;
                        // 在 node.parentId 的空間裡:新本地變換 = nodeLocal ∘ 原本地變換
                        const { pos, rot } = reparentTransform(n.pos, n.rot, nodeLocal, identity);
                        return { ...n, parentId: node.parentId, pos, rot };
                    });

                const stageObjects = state.stageObjects.map(o => o.parentId === id ? { ...o, parentId: node.parentId } : o);
                const { stageObjects: rebased, cues } = rebaseLinks(state, stageObjects, nulls);
                const deleted = new Set(state.rigs.filter(r => r.targetType === 'null' && r.targetId === id).map(r => r.id));
                return {
                    nulls, stageObjects: rebased,
                    rigs: state.rigs.filter(r => !deleted.has(r.id)),
                    ...withoutRigValues(deleted, state.rigValues, cues),
                    selectedNullId: state.selectedNullId === id ? null : state.selectedNullId,
                };
            }),

            // 換 parent 但保持世界位置不變(Object3D.attach 語意)。
            // 座標轉換以「基底」transform 為準,不含機關偏移。
            setObjectParent: (objectId, parentId) => set((state) => {
                const obj = state.stageObjects.find(o => o.id === objectId);
                if (!obj || (obj.parentId ?? null) === parentId) return state;
                if (parentId && !state.nulls.some(n => n.id === parentId)) return state;

                return rebaseLinks(state, state.stageObjects.map(o => o.id === objectId ? { ...o, parentId, deckMount: false } : o));
            }),

            addRig: (rig) => set(state => {
                if (state.rigs.some(r => r.id === rig.id) || !validRigTarget(rig, state.nulls, state.stageObjects)) return state;
                if (!Number.isFinite(rig.min) || !Number.isFinite(rig.max) || rig.min >= rig.max) return state;
                return { rigs: [...state.rigs, { ...rig, defaultValue: rigValue(rig, rig.defaultValue) }] };
            }),

            updateRig: (id, patch) => set(state => {
                const old = state.rigs.find(r => r.id === id);
                if (!old) return state;
                const rig = { ...old, ...patch, id };
                if (!validRigTarget(rig, state.nulls, state.stageObjects) ||
                    ![rig.min, rig.max, rig.defaultValue].every(Number.isFinite) || rig.min >= rig.max) return state;
                rig.defaultValue = rigValue(rig, rig.defaultValue);
                const value = state.rigValues[id];
                return {
                    rigs: state.rigs.map(r => r.id === id ? rig : r),
                    ...(value !== undefined ? { rigValues: { ...state.rigValues, [id]: rigValue(rig, value) } } : {}),
                };
            }),

            removeRig: (id) => set(state => ({
                rigs: state.rigs.filter(r => r.id !== id),
                ...withoutRigValues(new Set([id]), state.rigValues, state.cues),
            })),

            setRigValue: (id, value) => {
                const state = get();
                const rig = state.rigs.find(r => r.id === id);
                if (!rig || !Number.isFinite(value)) return;
                if (state.liveRole === 'following') state.setLiveRole('pausedFollow');
                cancelRigAnimation();
                const v = rigValue(rig, value);
                if (state.rigValues[id] !== v) set({ rigValues: { ...state.rigValues, [id]: v } });
            },

            resetRigValues: () => {
                cancelRigAnimation();
                set({ rigValues: {}, ...(get().liveRole === 'following' && { liveRole: 'pausedFollow' as const, liveRigHold: false }) });
            },

            animateRigValues: (target, duration = 800) => {
                cancelRigAnimation();
                const { rigs, rigValues } = get();
                const tracks = rigs.flatMap(r => {
                    if (!Number.isFinite(target[r.id])) return [];
                    const from = rigValue(r, rigValues[r.id]);
                    const to = rigValue(r, target[r.id]);
                    return from === to ? [] : [{ rig: r, from, to }];
                });
                if (!tracks.length) return;
                const instant = typeof window === 'undefined' || !Number.isFinite(duration) || duration <= 0;
                const start = instant ? 0 : performance.now();
                let expected = rigValues;
                const step = (now: number) => {
                    rigAnimFrame = null;
                    // Timeline seeks, project loads and rig edits supersede older transitions.
                    const current = get();
                    if (current.rigs !== rigs || current.rigValues !== expected) return;
                    const t = instant ? 1 : Math.min(1, Math.max(0, (now - start) / duration));
                    const e = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
                    const next = { ...expected };
                    for (const { rig, from, to } of tracks) {
                        next[rig.id] = t === 1 ? to : rigValue(rig, from + (to - from) * e);
                    }
                    expected = next;
                    if (t < 1) rigAnimFrame = requestAnimationFrame(step);
                    set({ rigValues: next });
                };
                if (instant) step(0);
                else rigAnimFrame = requestAnimationFrame(step);
            },

            setToolbarExpanded: (expanded) => set({ toolbarExpanded: expanded }),
            setBottomPanelExpanded: (expanded) => set({ bottomPanelExpanded: expanded }),
            setFirstFrameRendered: (rendered) => set({ firstFrameRendered: rendered }),

            // 調整機關在列表/客戶端面板中的顯示順序(陣列順序即顯示順序,會隨專案同步)
            moveRig: (id, direction) => set((state) => {
                const idx = state.rigs.findIndex(r => r.id === id);
                if (idx < 0) return {};
                const j = idx + direction;
                if (j < 0 || j >= state.rigs.length) return {};
                const rigs = [...state.rigs];
                [rigs[idx], rigs[j]] = [rigs[j], rigs[idx]];
                return { rigs };
            }),

            // 拖拉排序:把 fromIndex 的機關移到 toIndex(陣列順序即顯示順序,隨專案同步)
            reorderRigs: (fromIndex, toIndex) => set((state) => {
                if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return {};
                if (fromIndex >= state.rigs.length || toIndex >= state.rigs.length) return {};
                const rigs = [...state.rigs];
                const [moved] = rigs.splice(fromIndex, 1);
                rigs.splice(toIndex, 0, moved);
                return { rigs };
            }),

            addContentTexture: (texture) => set((state) => ({
                contentTextures: [...state.contentTextures, texture],
                // Auto-select first uploaded content
                activeContentId: state.activeContentId ?? texture.id
            })),
            removeContentTexture: (id) => set((state) => ({
                contentTextures: state.contentTextures.filter(t => t.id !== id),
                // Clear selection if deleted content was active
                activeContentId: state.activeContentId === id ? null : state.activeContentId,
                defaultContentId: state.defaultContentId === id ? null : state.defaultContentId
            })),
            updateContentTexture: (id, updates) => set((state) => ({
                contentTextures: state.contentTextures.map(t =>
                    t.id === id ? { ...t, ...updates } : t
                )
            })),
            setActiveContent: (id) => set({ activeContentId: id, pausedCueId: null }),
            // 鎖定時同時切到該內容顯示;解鎖只清除預設,不動目前顯示
            setDefaultContent: (id) => set(id ? { defaultContentId: id, activeContentId: id } : { defaultContentId: null }),
            setRenderMode: (mode) => set({ renderMode: mode }),
            setAmbientIntensity: (intensity) => set({ ambientIntensity: intensity }),
            setDirectionalIntensity: (intensity) => set({ directionalIntensity: intensity }),
            setMainLightAzimuth: (azimuth) => set({ mainLightAzimuth: azimuth }),
            setMainLightElevation: (elevation) => set({ mainLightElevation: elevation }),
            setBloomIntensity: (intensity) => set({ bloomIntensity: intensity }),
            setBloomThreshold: (threshold) => set({ bloomThreshold: threshold }),
            setFov: (fov) => set({ fov }),
            setVideoPlaying: (playing) => set({ videoPlaying: playing, ...(playing && { pausedCueId: null }) }),
            setVideoVolume: (volume) => set({ videoVolume: volume }),
            setVideoCurrentTime: (time) => set(state => ({
                videoCurrentTime: time,
                // A follower's initial local decoder seek must not release
                // the presenter's paused Cue. Only a new live frame can.
                ...(state.pausedCueId && state.liveRole !== 'following' &&
                    Math.abs(time - state.videoCurrentTime) > 1e-4 && { pausedCueId: null }),
            })),
            setVideoDuration: (duration) => set({ videoDuration: duration }),
            setRecordingMode: (recording) => set({ isRecordingMode: recording }),

            triggerCapture: () => set({ capturePending: true }),
            confirmCapture: (data) => set((state) => {
                const newView: CameraView = {
                    id: `view_${Date.now()}`,
                    name: `View ${state.views.length + 1}`,
                    // 撷取時順手記下等效焦距(35mm 等效),導播機位參考用
                    camera: { ...data, focalLength: fovToFocal(data.fov) },
                    order: state.views.length + 1
                };
                return { views: [...state.views, newView], capturePending: false };
            }),
            removeView: (id) => set((state) => ({
                views: state.views.filter(v => v.id !== id),
                activeViewId: state.activeViewId === id ? null : state.activeViewId
            })),
            setActiveView: (id) => set({ activeViewId: id }),

            // Drawing & Screenshot
            setDrawingMode: (enabled) => set({
                drawingMode: enabled,
                ...(enabled ? { measureMode: false, paperFigureMode: false, walkMode: false } : {}),
            }),
            showScreenshotToast: () => {
                set({ screenshotToast: true });
                setTimeout(() => set({ screenshotToast: false }), 2000);
            },

            // Measurement Mode (mutually exclusive with other interactive modes)
            setMeasureMode: (enabled) => set({
                measureMode: enabled,
                ...(enabled ? { drawingMode: false, paperFigureMode: false, walkMode: false } : {}),
            }),

            // Camera Stream Actions [NEW]
            setCameraStreamActive: (active) => set(s => active
                ? { cameraStreamActive: !!s.cameraInput }
                : { cameraStreamActive: false, cameraInput: null, cameraStreamDeviceId: null }),
            setCameraStreamDeviceId: (deviceId) => set({ cameraStreamDeviceId: deviceId }),
            setCameraStreamMode: (mode) => set({ cameraStreamMode: mode }),
            setScreenCropRatio: (ratio) => set({ screenCropRatio: Math.min(Math.max(ratio, 0.05), 1) }),
            setScreenCropOverride: (ratio) => set({ screenCropOverride: ratio === null ? null : Math.min(Math.max(ratio, 0.05), 1) }),
            setCameraStreamError: (error) => {
                set({ cameraStreamError: error });
                if (error) {
                    setTimeout(() => set({ cameraStreamError: null }), 2000);
                }
            },

            // Paper Figure Actions
            setPaperFigureMode: (enabled) => set({
                paperFigureMode: enabled,
                ...(enabled ? { measureMode: false, drawingMode: false, walkMode: false } : {}),
            }),
            addPaperFigure: (figure) => set((state) => ({
                paperFigures: [...state.paperFigures, figure]
            })),
            removePaperFigure: (id) => set((state) => ({
                paperFigures: state.paperFigures.filter(f => f.id !== id)
            })),
            updatePaperFigurePosition: (id, position) => set((state) => ({
                paperFigures: state.paperFigures.map(f => f.id === id ? { ...f, position } : f)
            })),
            updatePaperFigureScale: (id, scale) => set((state) => ({
                paperFigures: state.paperFigures.map(f => f.id === id ? { ...f, scale } : f)
            })),
            clearAllPaperFigures: () => set({ paperFigures: [] }),
            setPaperFigures: (figures) => set({ paperFigures: figures }),

            // Walk Mode Actions
            setWalkMode: (enabled) => set({
                walkMode: enabled, walkMoveInput: { x: 0, y: 0 },
                ...(enabled ? { measureMode: false, drawingMode: false, paperFigureMode: false } : {}),
            }),
            setWalkMoveInput: (input) => set({ walkMoveInput: input }),

            setLoading: (loading, message = '') => set({ isLoading: loading, loadingMessage: message }),
            loadState: (newState) => set((state) => ({
                ...state,
                ...newState,
                // Ensure activeCueId is reset if not loading it? 
                // Actually if loading project, we might want to preserve it or reset to null.
                // Let's trust newState.
            })),

            // Batch setters for loading project data
            setStageObjects: (objects) => set({ stageObjects: objects }),
            setViews: (views) => set({ views }),

            renameView: (id, name) => set((state) => ({
                views: state.views.map(v => v.id === id ? { ...v, name } : v)
            })),
            reorderViews: (fromIndex, toIndex) => set((state) => {
                if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return {};
                if (fromIndex >= state.views.length || toIndex >= state.views.length) return {};
                const views = [...state.views];
                const [moved] = views.splice(fromIndex, 1);
                views.splice(toIndex, 0, moved);
                // order 重新編號,保持與陣列一致
                return { views: views.map((v, i) => ({ ...v, order: i + 1 })) };
            }),
            // 設定焦距並同步換算 fov(fov 為 three.js 實際使用值)
            setViewFocal: (id, focalMm) => set((state) => ({
                views: state.views.map(v => v.id === id
                    ? { ...v, camera: { ...v.camera, focalLength: focalMm, fov: focalToFov(focalMm) } }
                    : v)
            })),
            setShowCameraModels: (show) => set({ showCameraModels: show }),
            setClientEditPasswordHash: (hash) => set({ clientEditPasswordHash: hash }),
            setClientEditMode: (on) => set({ clientEditMode: on }),
            setLiveRole: (r) => set({ liveRole: r, liveRigHold: false }),
            setLiteMode: (on) => set({ liteMode: on }),
            setLiteModeDefault: (on) => set({ liteModeDefault: on }),
            toggleLiteModeKeep: (id) => set((state) => ({
                liteModeKeepIds: state.liteModeKeepIds.includes(id)
                    ? state.liteModeKeepIds.filter(x => x !== id)
                    : [...state.liteModeKeepIds, id]
            })),
            setContentTextures: (textures) => set({ contentTextures: textures }),
            setCues: (cues) => set({ cues }), // [NEW]

            // R2 Video Actions [NEW]
            setR2Videos: (videos) => set({ r2Videos: videos }),
            setVideoFolders: (folders) => set({ videoFolders: folders }),
            addR2Video: (video) => set((state) => ({
                r2Videos: [...state.r2Videos, video]
            })),
            removeR2Video: (id) => set((state) => ({
                r2Videos: state.r2Videos.filter(v => v.id !== id),
            })),
            updateR2Video: (id, updates) => set((state) => ({
                r2Videos: state.r2Videos.map(v =>
                    v.id === id ? { ...v, ...updates } : v
                ),
            })),
            addVideoFolder: (folder) => set((state) => ({
                videoFolders: [...state.videoFolders, folder]
            })),
            updateVideoFolder: (id, updates) => set((state) => ({
                videoFolders: state.videoFolders.map(f =>
                    f.id === id ? { ...f, ...updates } : f
                ),
            })),
            removeVideoFolder: (id) => set((state) => ({
                videoFolders: state.videoFolders.filter(f => f.id !== id),
                // Move videos back to uncategorized by dropping the folderId
                r2Videos: state.r2Videos.map(v => v.folderId === id ? { ...v, folderId: undefined } : v)
            })),

            // GDrive Actions
            setGDriveVideos: (videos) => set({ gdriveVideos: videos }),

            addLedLayout: (name, canvasWidth, canvasHeight) => set((state) => {
                const id = `layout_${Date.now()}_${Math.random().toString(36).slice(2,5)}`;
                // 新排列為「空白畫布」:不自動帶入 LED,由使用者點擊側邊清單逐塊加入。
                // 未加入的 LED = 此排列中黑屏不參與。
                return {
                    ledLayouts: [...state.ledLayouts, { id, name, canvasWidth, canvasHeight, rects: [] }],
                    activeLedLayoutId: id,
                };
            }),
            updateLedLayout: (id, patch) => set((state) => ({
                ledLayouts: state.ledLayouts.map(l => l.id === id ? { ...l, ...patch, id } : l)
            })),
            removeLedLayout: (id) => set((state) => ({
                ledLayouts: state.ledLayouts.filter(l => l.id !== id),
                activeLedLayoutId: state.activeLedLayoutId === id ? null : state.activeLedLayoutId,
            })),
            setActiveLedLayout: (id) => set({ activeLedLayoutId: id }),
            setAutoMatchLedLayout: (enabled) => set(s => ({
                autoMatchLedLayout: enabled,
                ...(!enabled && s.clientSingleLedLayout ? {
                    clientSingleLedLayout: null,
                    clientLayoutOverride: s.clientLayoutOverride === s.clientSingleLedLayout.id
                        ? undefined : s.clientLayoutOverride,
                } : {}),
            })),
            setClientLayoutOverride: (id, origin) => set(s => {
                const single = s.autoMatchLedLayout && id && !s.ledLayouts.some(l => l.id === id)
                    ? singleLedLayout(id,s.stageObjects) : null;
                return {
                    clientLayoutOverride:id,
                    // Keep the matched single-screen option available while trying another layout.
                    clientSingleLedLayout:single ?? (origin ? null : s.clientSingleLedLayout),
                    // Clicking "default" is a manual decision even if it was already selected.
                    clientLayoutRevision:s.clientLayoutRevision + (origin === 'auto' ? 0 : 1),
                };
            }),

            setObjectBounds: (objectId, min, max, local) => set((state) => {
                const prev = state.objectBounds[objectId];
                // 僅在實際變化時更新,避免無謂 re-render
                if (prev && prev.min[0] === min[0] && prev.min[1] === min[1] && prev.min[2] === min[2]
                    && prev.max[0] === max[0] && prev.max[1] === max[1] && prev.max[2] === max[2]
                    && (!local || local.min.every((v,i)=> v===prev.local?.min[i]) &&
                        local.max.every((v,i)=> v===prev.local?.max[i]))) return state;
                return { objectBounds: { ...state.objectBounds, [objectId]: { min, max, local } } };
            }),

            // 設定 LED 原生解析度(物件屬性,跨排列共用)
            setLedResolution: (objectId, w, h) => set((state) => ({
                stageObjects: state.stageObjects.map(o =>
                    o.id === objectId ? { ...o, ledResolution: { w, h } } : o)
            })),
            // 把 LED 加進排列(用其原生解析度當預設大小;已在則不重複)
            addLedToLayout: (layoutId, objectId) => set((state) => ({
                ledLayouts: state.ledLayouts.map(l => {
                    if (l.id !== layoutId) return l;
                    if (l.rects.some(r => r.objectId === objectId)) return l;
                    const obj = state.stageObjects.find(o => o.id === objectId);
                    const res = obj?.ledResolution;
                    const w = res?.w ?? Math.round(l.canvasWidth / 4);
                    const h = res?.h ?? Math.round(l.canvasHeight / 4);
                    return { ...l, rects: [...l.rects, { objectId, x: 0, y: 0, w, h, enabled: true }] };
                })
            })),
            // 從排列移除 LED(= 此排列中黑屏不參與)
            removeLedFromLayout: (layoutId, objectId) => set((state) => ({
                ledLayouts: state.ledLayouts.map(l =>
                    l.id === layoutId ? { ...l, rects: l.rects.filter(r => r.objectId !== objectId) } : l)
            })),
            setLedRect: (layoutId, objectId, patch) => set((state) => ({
                ledLayouts: state.ledLayouts.map(l => {
                    if (l.id !== layoutId) return l;
                    const exists = l.rects.some(r => r.objectId === objectId);
                    const rects = exists
                        ? l.rects.map(r => r.objectId === objectId ? { ...r, ...patch } : r)
                        : [...l.rects, { objectId, x: 0, y: 0, w: l.canvasWidth, h: l.canvasHeight, enabled: true, ...patch }];
                    return { ...l, rects };
                })
            })),
            setAllGDriveFolders: (mapping) => set({ gdriveFolders: mapping }),
            setGDriveFolder: (projectId, folderId) => set((state) => ({
                gdriveFolders: { ...state.gdriveFolders, [projectId]: folderId }
            })),
            addGDriveVideo: (video) => set((state) => ({
                gdriveVideos: [...state.gdriveVideos, video]
            })),
            removeGDriveVideo: (id) => set((state) => ({
                gdriveVideos: state.gdriveVideos.filter(v => v.id !== id),
            })),
            updateGDriveVideo: (id, updates) => set((state) => ({
                gdriveVideos: state.gdriveVideos.map(v =>
                    v.id === id ? { ...v, ...updates } : v
                ),
            })),

            // Timeline Cues
            addTimelineCue: (videoId, cue) => set((state) => {
                const mapCues = (cues: VideoTimelineCue[] = []) => [...cues, cue].sort((a, b) => a.time - b.time);
                return {
                    r2Videos: state.r2Videos.map(v => v.id === videoId ? { ...v, timelineCues: mapCues(v.timelineCues) } : v),
                    gdriveVideos: state.gdriveVideos.map(v => v.id === videoId ? { ...v, timelineCues: mapCues(v.timelineCues) } : v),
                    contentTextures: state.contentTextures.map(t => t.id === videoId ? { ...t, timelineCues: mapCues(t.timelineCues) } : t),
                };
            }),
            removeTimelineCue: (videoId, cueId) => set((state) => {
                const filterCues = (cues: VideoTimelineCue[] = []) => cues.filter(c => c.id !== cueId);
                return {
                    r2Videos: state.r2Videos.map(v => v.id === videoId ? { ...v, timelineCues: filterCues(v.timelineCues) } : v),
                    gdriveVideos: state.gdriveVideos.map(v => v.id === videoId ? { ...v, timelineCues: filterCues(v.timelineCues) } : v),
                    contentTextures: state.contentTextures.map(t => t.id === videoId ? { ...t, timelineCues: filterCues(t.timelineCues) } : t),
                };
            }),
            updateTimelineCue: (videoId, cueId, updates) => set((state) => {
                const updateCues = (cues: VideoTimelineCue[] = []) => cues.map(c => c.id === cueId ? { ...c, ...updates } : c).sort((a, b) => a.time - b.time);
                return {
                    r2Videos: state.r2Videos.map(v => v.id === videoId ? { ...v, timelineCues: updateCues(v.timelineCues) } : v),
                    gdriveVideos: state.gdriveVideos.map(v => v.id === videoId ? { ...v, timelineCues: updateCues(v.timelineCues) } : v),
                    contentTextures: state.contentTextures.map(t => t.id === videoId ? { ...t, timelineCues: updateCues(t.timelineCues) } : t),
                };
            }),

            // Material Slots Actions
            addMaterialSlot: (slot) => set((state) => ({ materialSlots: [...state.materialSlots, slot] })),
            updateMaterialSlot: (id, updates) => set((state) => ({ 
                materialSlots: state.materialSlots.map(s => s.id === id ? { ...s, ...updates } : s) 
            })),
            removeMaterialSlot: (id) => set((state) => ({ 
                materialSlots: state.materialSlots.filter(s => s.id !== id) 
            })),
            setMaterialSlots: (slots) => set({ materialSlots: slots }),
        }),
        {
            name: 'stage-preview-storage', // localStorage key
            storage: projectStorage(),
            partialize: (state) => ({
                // Persist these fields (contentTextures now safe with Cloudinary URLs)
                stageObjects: state.stageObjects,
                views: state.views,
                activeViewId: state.activeViewId,
                contentTextures: state.contentTextures,
                activeContentId: state.activeContentId,
                cues: state.cues, // [NEW]
                activeCueId: state.activeCueId, // [NEW]
                fov: state.fov, // [NEW]
                r2Videos: state.r2Videos, // [NEW]
                videoFolders: state.videoFolders, // [NEW]
                gdriveVideos: state.gdriveVideos,
                gdriveFolders: state.gdriveFolders,
                autoMatchLedLayout: state.autoMatchLedLayout,
                paperFigures: state.paperFigures, // [NEW]
                floorPlanTextureUrl: state.floorPlanTextureUrl, // [NEW]
                floorRegistration: state.floorRegistration,
                stageLights: state.stageLights, // Stage lighting system
                materialSlots: state.materialSlots, // Custom material slots
                // 機關系統:定義持久化,rigValues(當前值)刻意不持久化
                nulls: state.nulls,
                rigs: state.rigs,
                screenCropRatio: state.screenCropRatio, // 螢幕擷取裁切比例(後台預設)
            }),
            // Migration: convert old spotLights to stageLights on hydration
            onRehydrateStorage: () => (state) => {
                if (!state) return;
                // If stageLights is empty but old spotLights exist, migrate them
                if ((!state.stageLights || state.stageLights.length === 0) && state.spotLights && state.spotLights.length > 0) {
                    state.stageLights = state.spotLights.map((old, i) => ({
                        id: `light_migrated_${i}_${Date.now()}`,
                        name: old.name,
                        type: 'spot' as StageLightType,
                        position: old.position,
                        rotation: [-Math.PI / 2, 0, 0] as [number, number, number],
                        intensity: old.intensity,
                        color: old.color,
                        enabled: false, // Disabled by default - lighting system not ready for client display
                        castShadow: old.castShadow,
                        angle: old.angle,
                        penumbra: 0.8,
                        distance: old.distance,
                    }));
                }
            },
        }
    )
);

/**
 * 專案層級欄位(auto-save 寫入 Firestore 的欄位)。
 * 載入專案前先重設為初始值,再套上專案資料:避免專案缺少的欄位沿用上一個專案
 * (persist/記憶體殘留)的值,之後又被 auto-save 寫進這個專案(跨專案資料污染)。
 * 新增跨端同步欄位時,也要加進這裡。
 */
const PROJECT_SCOPED_KEYS = [
    'stageObjects', 'views', 'contentTextures', 'activeViewId', 'activeContentId', 'defaultContentId',
    'cues', 'r2Videos', 'videoFolders', 'gdriveVideos', 'ledLayouts', 'activeLedLayoutId', 'autoMatchLedLayout',
    'clientLayoutRevision', 'clientSingleLedLayout',
    'screenCropRatio', 'clientEditPasswordHash', 'liteModeKeepIds', 'gdriveFolders', 'floorPlanTextureUrl', 'floorRegistration',
    'ambientIntensity', 'directionalIntensity', 'bloomIntensity', 'bloomThreshold',
    'perfectRenderEnabled', 'envPreset', 'envIntensity', 'contactShadow', 'toneMapping', 'spotLights',
    'mainLightAzimuth', 'mainLightElevation', 'perfectLightScale', 'liteModeDefault', 'ledSpillIntensity',
    'reflectionMirror', 'reflectionBlur', 'reflectionMetalness',
    'nulls', 'rigs', 'rigValues', 'activeCueId', 'objectBounds', 'selectedNullId', 'selectedObjectId', 'floorReference',
    'stageLights', 'paperFigures', 'clientEditMode', 'liveRole', 'liveRigHold', 'pausedCueId', 'showCameraModels',
    'toolbarExpanded', 'bottomPanelExpanded', 'firstFrameRendered', 'isRecordingMode', 'recordingHeight', 'capturePending',
    'cameraStreamActive', 'cameraInput', 'cameraStreamMode', 'cameraStreamDeviceId', 'cameraStreamError', 'videoCurrentTime', 'videoDuration', 'videoPlaying',
    'paperFigureMode', 'drawingMode', 'walkMode', 'walkMoveInput', 'measureMode', 'hoveredObjectName',
    'selectedLightId', 'liteMode', 'fov', 'renderMode', 'clientLayoutOverride', 'screenCropOverride', 'gizmoEnabled', 'mode',
] as const satisfies readonly (keyof State)[];

/** 專案層級欄位的初始值(getInitialState 為未經 persist 還原的原始預設) */
export function getProjectStateDefaults(): Partial<State> {
    const initial = useStore.getInitialState();
    return Object.fromEntries(PROJECT_SCOPED_KEYS.map((key) => [key, initial[key]])) as Partial<State>;
}
