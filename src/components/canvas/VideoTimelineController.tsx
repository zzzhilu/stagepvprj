import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { applyTimelineFrame, cancelRigAnimation, useStore, type StageCue, type RigControl, type VideoTimelineCue } from '@/store/useStore';
import { compileTimeline, firstTimeline, sampleTimeline } from '@/lib/stage-timeline';
import { consumePausedFrame } from '@/lib/stage-video';
import { getTimelineVideo, pendingVideoTime } from './VideoManager';

type Cursor = {
    video: HTMLVideoElement;
    markers: VideoTimelineCue[];
    cues: StageCue[];
    rigs: RigControl[];
    program: ReturnType<typeof compileTimeline>;
    time: number;
    followingPausedTimeline?: boolean;
};

export function VideoTimelineController({ frozen = false }: { frozen?:boolean }) {
    const last = useRef<Cursor | null>(null);

    // Sample before local poses (-2) and LED fields (-1), even on a paused seek.
    useFrame(({ invalidate }) => {
        if (frozen) return;
        const state = useStore.getState();
        const id = state.activeContentId;
        const content = id && !state.cameraStreamActive ? state.contentTextures.find(c => c.id === id) : undefined;
        const video = content && getTimelineVideo(content.id, content.file_path);
        if (!video || video.readyState < 1 || (video.seeking && state.videoPlaying)) {
            last.current = null;
            return;
        }
        const markers = firstTimeline(
            content.timelineCues,
            state.r2Videos?.find(v => v.id === id)?.timelineCues,
            state.gdriveVideos?.find(v => v.id === id)?.timelineCues,
        );
        if (!markers) {
            last.current = null;
            return;
        }
        let cursor = last.current;
        if (!cursor || cursor.video !== video || cursor.markers !== markers ||
            cursor.cues !== state.cues || cursor.rigs !== state.rigs) {
            const program = compileTimeline(markers, state.cues);
            // Editing a pose on a paused frame must not immediately seek back
            // to the old keyframe. A different clip, seek or playback still samples.
            const time = !state.videoPlaying && cursor?.video===video && cursor.markers===markers ? cursor.time : -1;
            cursor = { video, markers, cues: state.cues, rigs: state.rigs, program, time };
            last.current = cursor;
            if (program.length && !(state.liveRole === 'following' && state.liveRigHold)) cancelRigAnimation();
        }
        // A paused iOS decoder can stay in seeking until the next play.
        // Apply the requested pose immediately, then follow decoded time again.
        const time = pendingVideoTime(video) ?? (video.seeking ? state.videoCurrentTime : video.currentTime);
        // Rejoining at the exact same time can still mean returning from a
        // locally selected Cue to the presenter's timecoded pose.
        const hold = state.liveRole === 'following' && state.liveRigHold;
        const followTimeline = hold && !state.pausedCueId;
        const rejoin = followTimeline && !cursor.followingPausedTimeline;
        cursor.followingPausedTimeline = followTimeline;
        if (consumePausedFrame(video, time, state.videoPlaying || state.isRecordingMode) && !rejoin) {
            cursor.time = time;
            return;
        }
        if (cursor.time === time && !rejoin) return;
        cursor.time = time;
        // A late join first recalls the operator's paused Cue, then seeks
        // its own decoder. Do not overwrite that pose or its light states
        // with the keyframe under the playhead when the seek completes.
        if (hold && state.pausedCueId) return;
        const patch = sampleTimeline(cursor.program, state, cursor.time);
        if (patch) {
            // A paused presenter may have adjusted the lift after seeking.
            // Late decoders must not overwrite that explicit pose on join.
            if (hold) {
                delete patch.rigValues;
                if (!patch.stageObjects && !patch.stageLights) return;
            }
            applyTimelineFrame(patch);
            invalidate();
        }
    }, -3);

    return null;
}
