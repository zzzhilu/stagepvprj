import type { ProjectState } from './project-service';
import { restoreDriveSource } from './gdrive-direct';
import { cancelRigAnimation, getProjectStateDefaults, isSamplingTimeline, previewLocalScene, useStore, type PaperFigure } from '@/store/useStore';

type State = ReturnType<typeof useStore.getState>;
type Field = keyof State & keyof ProjectState;
const reviewFields = [
    'stageObjects', 'views', 'contentTextures', 'activeViewId', 'activeContentId', 'cues',
    'r2Videos', 'videoFolders', 'gdriveVideos', 'ledLayouts', 'activeLedLayoutId', 'gdriveFolders', 'autoMatchLedLayout',
    'floorPlanTextureUrl', 'ambientIntensity', 'directionalIntensity', 'bloomIntensity', 'bloomThreshold',
    'perfectRenderEnabled', 'envPreset', 'envIntensity', 'contactShadow', 'toneMapping', 'spotLights',
    'reflectionMirror', 'reflectionBlur', 'reflectionMetalness',
] as const satisfies readonly Field[];
const editorFields = [
    ...reviewFields, 'floorRegistration', 'defaultContentId', 'screenCropRatio', 'clientEditPasswordHash', 'liteModeKeepIds',
    'mainLightAzimuth', 'mainLightElevation', 'perfectLightScale', 'liteModeDefault', 'ledSpillIntensity', 'nulls', 'rigs', 'stageLights',
] as const satisfies readonly Field[];

export function restoreStageProject(data: ProjectState, mode: State['mode']) {
    const base = getProjectStateDefaults();
    // Only import project fields. Keep false, zero, empty arrays and nullable IDs intact.
    for (const key of editorFields) {
        const value = data[key];
        if (value === undefined || (value === null && base[key] !== null)) continue;
        if (Array.isArray(base[key]) && !Array.isArray(value)) throw new Error('Invalid project field ' + key);
        Object.assign(base, { [key]: value });
    }
    // Populated documents from the old editor predate the saved spill slider.
    // New projects get an explicit value on creation. Opening an old one does
    // not persist this compatibility fallback or overwrite an intentional 0.
    if (data.ledSpillIntensity === undefined && data.stageObjects?.length) base.ledSpillIntensity = 0.8;
    // Explicitly empty stageLights wins over historical spotlight defaults.
    if (data.stageLights === undefined && data.spotLights?.length) {
        // The original three untouched work lights were stored as enabled,
        // but production rendered only stageLights. Keep those fixtures
        // editable without suddenly lighting a previously dark venue.
        const defaults = useStore.getInitialState().spotLights;
        const legacyDefaults = data.spotLights.length === defaults.length && data.spotLights.every((spot, i) => {
            const ref = defaults[i];
            return spot.enabled && spot.intensity === ref.intensity && spot.distance === ref.distance &&
                spot.angle === ref.angle && spot.color === ref.color && spot.castShadow === ref.castShadow &&
                spot.position?.length === 3 && spot.position.every((v,k) => v === ref.position[k]);
        });
        base.stageLights = data.spotLights.map((spot, i) => ({
            ...spot, id: 'legacy_spot_' + i, type: 'spot', rotation: [0,0,0], penumbra: .8,
            enabled: legacyDefaults ? false : spot.enabled,
        }));
    }
    if (base.contentTextures?.some(t => t.file_path?.includes('/api/drive/'))) {
        base.contentTextures = base.contentTextures.map(t => {
            const url = restoreDriveSource(t.file_path);
            return url === t.file_path ? t : { ...t, file_path: url };
        });
    }
    // Missing and malformed flags on old documents must keep the existing routing.
    base.autoMatchLedLayout = data.autoMatchLedLayout === true;
    base.mode = mode;
    base.liteMode = base.liteModeDefault;
    if (mode === 'client' && data.defaultContentId && base.contentTextures?.some(t => t.id === data.defaultContentId)) {
        base.activeContentId = data.defaultContentId;
    }
    return base;
}

// At most one route may own the shared store, including while data is resolving.
// A stale URL resolver, save callback or slow Firestore read cannot claim a new route.
let generation = 0;
let closeViewer: (() => void) | undefined;
function localFigures(key: string): PaperFigure[] {
    try {
        const saved = JSON.parse(localStorage.getItem(key) || '[]');
        if (Array.isArray(saved)) return saved.filter(p => p && typeof p.id === 'string' &&
            typeof p.color === 'string' && Number.isFinite(p.scale) && Array.isArray(p.position) &&
            p.position.length === 3 && p.position.every(Number.isFinite));
    } catch { /* Private browsing or a corrupt entry must not block the scene. */ }
    return [];
}

export function beginStageSession(viewerId?: string) {
    const id = ++generation;
    closeViewer?.();
    closeViewer = undefined;
    cancelRigAnimation();
    const current = () => generation === id;
    let figures: PaperFigure[] | undefined;
    if (viewerId) {
        // Viewing a shared project must never overwrite the editor's draft.
        // Scale references are local to this viewer and this project only.
        const key = 'stagepv:figures:' + viewerId;
        figures = localFigures(key);
        const restore = previewLocalScene({ mode: 'client', paperFigures: figures });
        const off = useStore.subscribe(state => {
            if (!current() || figures === state.paperFigures) return;
            figures = state.paperFigures;
            try {
                if (figures.length) localStorage.setItem(key, JSON.stringify(figures));
                else localStorage.removeItem(key);
            } catch { /* Keep the references in memory when storage is full. */ }
        });
        closeViewer = () => { off(); restore(); };
    }
    return {
        current,
        restore(data: ProjectState, mode: State['mode']) {
            const project = restoreStageProject(data, mode);
            if (figures) project.paperFigures = figures;
            return project;
        },
        close() {
            if (!current()) return;
            generation++;
            cancelRigAnimation();
            closeViewer?.();
            closeViewer = undefined;
        },
    };
}

export function stageSessionId() { return generation; }

type Patch = Partial<ProjectState>;
type Options = {
    review: boolean;
    current: () => boolean;
    write: (patch: Patch) => Promise<void>;
    onError: (error: unknown) => void;
    onSaved: () => void;
    delay?: number;
};

// Attach only AFTER a successful load. Save only edits, never the load itself,
// a slider position, a video frame, or untouched fields a collaborator may own.
export function observeProjectEdits({ review, current, write, onError, onSaved, delay = 2000 }: Options) {
    const fields = review ? reviewFields : editorFields;
    let pending: Patch = {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let writing = false;
    let queued = false;
    // Write through a single queue so a slow save can never finish after a
    // newer one. A final flush on unmount only drains already captured fields.
    async function drain() {
        if (writing || !queued) return;
        queued = false;
        writing = true;
        const patch = pending;
        pending = {};
        try {
            await write(patch);
            if (!disposed && current() && !Object.keys(pending).length) onSaved();
        } catch (error) {
            pending = { ...patch, ...pending };
            if (!disposed && current()) onError(error);
        } finally {
            writing = false;
            if (queued) void drain();
        }
    }
    function flush() {
        clearTimeout(timer);
        if (disposed || !current() || !Object.keys(pending).length) return;
        queued = true;
        void drain();
    }
    const unsubscribe = useStore.subscribe((state, previous) => {
        if (disposed || !current() || isSamplingTimeline() || state.liveRole === 'following' ||
            previous.liveRole === 'following' || state.isRecordingMode || previous.isRecordingMode) return;
        let changed = false;
        for (const key of fields) {
            // The progress page also has a client edit gate. Its manual save
            // owns these changes, including the temporary pose used to make a cue.
            if (review && state.clientEditMode && (key === 'views' || key === 'cues' ||
                key === 'stageObjects' || key === 'stageLights' || key === 'activeViewId')) continue;
            if (state[key] === previous[key]) continue;
            Object.assign(pending, { [key]: state[key] });
            changed = true;
        }
        if (!changed) return;
        clearTimeout(timer);
        timer = setTimeout(flush, delay);
    });
    return {
        flush,
        dispose() {
            unsubscribe();
            flush();
            disposed = true;
            clearTimeout(timer);
        },
    };
}
