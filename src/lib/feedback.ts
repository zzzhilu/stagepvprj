import type { FeedbackInk } from './feedback-ink';

// Shared with the browser so maxlength and server validation agree.
export const FEEDBACK_ACTOR_HEADER = 'x-feedback-actor';
export const FEEDBACK_NAME_LIMIT = 32;
export const FEEDBACK_TEXT_LIMIT = 1000;
export const FEEDBACK_GUIDE_LIMIT = 3000;
export const FEEDBACK_TIME_LIMIT_MS = 86_400_000;

export interface FeedbackSettings {
    enabled: boolean;
    canAuthor: boolean;
    revision: number;
}

export type FeedbackSettingsCommand =
    | { projectId: string; action: 'read' }
    | { projectId: string; action: 'toggle'; enabled: boolean; revision: number };

export interface FeedbackNote {
    id: string;
    name: string;
    text: string;
    atMs: number | null;
    ink: FeedbackInk | null;
    createdAt: number;
    updatedAt: number;
    parentId: string | null;
    resolved: boolean;
    author: boolean;
    mine: boolean;
    removed?: boolean;
}

export interface FeedbackGuide {
    text: string;
    updatedAt: number;
}

export interface FeedbackBoard {
    revision: number;
    canAuthor: boolean;
    guide: FeedbackGuide | null;
    notes: FeedbackNote[];
    unchanged?: false;
}

export type FeedbackResult = FeedbackBoard | {
    unchanged: true;
    revision: number;
    canAuthor: boolean;
};

export interface FeedbackCommand {
    projectId: string;
    driveFileId: string;
    action: 'read' | 'add' | 'edit' | 'remove' | 'resolve' | 'guide';
    id?: string;
    parentId?: string | null;
    name?: string;
    text?: string;
    atMs?: number | null;
    ink?: FeedbackInk | null;
    resolved?: boolean;
    revision?: number;
    updatedAt?: number;
}
