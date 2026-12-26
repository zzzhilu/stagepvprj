import { useStore, type ContentTexture } from '@/store/useStore';
import { driveStreamUrl } from './gdrive-direct';
import { matchLayoutByFilename, matchLedLayout } from './led-auto';
import { stageSessionId } from './stage-project';

type WatchSize = (texture:ContentTexture, report:(w:number,h:number) => void) => () => void;

// Only a real Drive source opts in. ContentTexture.width/height are normalized
// UV adjustments, not media dimensions. A local upload may even reuse a name.
function driveFile(texture?: ContentTexture) {
    const path = texture?.file_path;
    const file = path?.match(/\/stream\/([\w-]+)$/)?.[1];
    return file && driveStreamUrl(file) === path ? file : null;
}

// Follow a single selection, not each playback tick, movement or Cue. The
// assignment and filename paths are synchronous and never need a size observer.
export function startLedSelection(id:string | null, watch:WatchSize) {
    const s = useStore.getState();
    if (s.activeContentId !== id || s.liveRole === 'following') return;
    const apply = (layout:string | null | undefined) => s.setClientLayoutOverride(layout,'auto');
    const previousSingle = !!s.clientSingleLedLayout;
    if (!id) {
        if (previousSingle) apply(undefined);
        return;
    }
    const texture = s.contentTextures.find(t => t.id === id);
    const file = s.autoMatchLedLayout && driveFile(texture);
    if (!file && !s.ledLayouts.length) {
        if (previousSingle) apply(undefined);
        return;
    }
    const drive = s.gdriveVideos.find(item => item.id === id) ??
        (file ? s.gdriveVideos.find(item => item.driveFileId === file) : undefined);
    if (drive?.layoutId) {
        // A deleted or forged binding cannot materialize a runtime screen.
        apply(drive.layoutId !== '__default__' && s.ledLayouts.some(l => l.id === drive.layoutId) ? drive.layoutId : null);
        return;
    }
    if (!texture || (!texture.name && !file)) {
        if (previousSingle) apply(undefined);
        return;
    }
    const matched = matchLayoutByFilename(texture.name || drive?.filename || '',s.ledLayouts,!!file);
    if (matched) {
        apply(matched);
        return;
    }
    if (!file) {
        // Preserve the historical policy for existing projects and non-Drive media.
        apply(s.ledLayouts.find(l => !l.manualOnly && l.name?.trim().toLowerCase() === 'all')?.id);
        return;
    }

    // Release any previous movie's mapping while awaiting the new decoder.
    // null explicitly selects the original UVs even with a saved active layout.
    apply(null);
    if (texture.targetNodeId) return; // an explicitly targeted texture keeps that assignment
    const session = stageSessionId();
    const revision = s.clientLayoutRevision;
    let previousWidth = 0, previousHeight = 0;
    let stopped = false;
    const stop = watch(texture,(w,h) => {
        if (stopped || !w || !h || (w === previousWidth && h === previousHeight)) return;
        const current = useStore.getState();
        if (session !== stageSessionId() || current.activeContentId !== id ||
            current.clientLayoutRevision !== revision || !current.autoMatchLedLayout ||
            current.liveRole === 'following' || current.cameraStreamActive ||
            current.contentTextures.find(t => t.id === id)?.file_path !== texture.file_path) return;
        previousWidth = w;
        previousHeight = h;
        const layout = matchLedLayout(w,h,current.ledLayouts,current.stageObjects);
        if (layout !== current.clientLayoutOverride) apply(layout);
    });
    return () => { stopped = true; stop(); };
}
