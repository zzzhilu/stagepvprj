'use client';

import { useEffect } from 'react';
import { useStore } from '@/store/useStore';
import { getTimelineVideo } from '@/components/canvas/VideoManager';
import { watchStageImageSize } from '@/lib/stage-image';
import { watchVideoSize } from '@/lib/stage-video';
import { startLedSelection } from '@/lib/led-auto-playback';

export function LayoutAutoSwitcher() {
    const activeContentId = useStore(s => s.activeContentId);
    const bySize = useStore(s => s.autoMatchLedLayout);
    const sources = useStore(s => s.autoMatchLedLayout ? s.contentTextures : undefined);
    const path = sources?.find(t => t.id === activeContentId)?.file_path;

    useEffect(() => startLedSelection(activeContentId, (texture,report) => {
        if (texture.type === 'image' || texture.type === 'gif') {
            return watchStageImageSize(texture.file_path,texture.type,report);
        }
        return watchVideoSize(() => getTimelineVideo(texture.id,texture.file_path),report);
    }), [activeContentId,bySize,path]);

    return null;
}
