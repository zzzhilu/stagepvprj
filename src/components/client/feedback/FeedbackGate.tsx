'use client';

import dynamic from 'next/dynamic';
import { memo } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '@/store/useStore';
import { useProjectFeedback } from './useProjectFeedback';
import type { FeedbackProps } from './DriveFeedback';
import { Icon } from './Icon';

const DriveFeedback = dynamic(() => import('./DriveFeedback'),{ssr:false});

// No enabled flag is stored in a project or inferred from its sharing URL.
// Guests see the original, unchanged transport until an author explicitly opts in.
function FeedbackGate(props:FeedbackProps) {
    const recording = useStore(s => s.isRecordingMode);
    const permission = useProjectFeedback(props.projectId,!recording);
    if (permission.settings?.enabled) {
        return <DriveFeedback key={props.driveFileId} {...props} permission={permission}/>;
    }
    if (!permission.settings?.canAuthor || props.collapsed || !props.slot || recording) return null;
    return createPortal(
        <div className="flex items-center justify-center text-amber-200 text-xs" data-feedback-ui="" data-ui-element="">
            <button type="button" data-testid="feedback-enable" disabled={permission.busy}
                className="flex gap-1 items-center px-3 py-1 rounded-lg hover:bg-amber-200/10 cursor-pointer"
                onClick={permission.toggle}><Icon name="comment" size={13}/>開啟此專案的影片留言</button>
            {permission.error && <span role="status">{permission.error}</span>}
        </div>, props.slot);
}

export default memo(FeedbackGate);
