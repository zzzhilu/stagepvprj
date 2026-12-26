
import type { Timestamp, WithFieldValue } from 'firebase/firestore';
import { db } from './firebase';
import { NEW_PROJECT_LIGHTING } from './stage-lighting';
import { collection, addDoc, doc, getDoc, updateDoc, deleteDoc, query, orderBy, getDocs, serverTimestamp, runTransaction } from 'firebase/firestore';
import { clientPatch, clientResult, EditConflict, type ClientLists } from './client-edits';
import type { StageObject, CameraView, ContentTexture, R2Video, SpotLightConfig, StageLight, NullNode, RigControl, StageCue, VideoFolder, GDriveVideo, LedLayout } from '@/store/useStore';

export interface ProjectState {
    name: string;
    stageObjects: StageObject[];
    views: CameraView[];
    contentTextures: ContentTexture[];
    activeViewId: string | null;
    activeContentId: string | null;
    defaultContentId?: string | null; // 分享頁預設內容(鎖定);舊專案無此欄位
    cues?: StageCue[]; // Store cues
    r2Videos?: R2Video[]; // R2 videos for Image Progress
    videoFolders?: VideoFolder[];
    gdriveVideos?: GDriveVideo[]; // GDrive videos
    ledLayouts?: LedLayout[]; // LED 排列
    autoMatchLedLayout?: boolean;
    screenCropRatio?: number;
    clientEditPasswordHash?: string | null;
    liteModeKeepIds?: string[]; // 精簡模式保留模型 // 客戶編輯密碼雜湊 // 螢幕擷取裁切比例
    activeLedLayoutId?: string | null;
    gdriveFolders?: Record<string, string>; // GDrive folders mapping
    floorPlanTextureUrl?: string | null;
    floorRegistration?: import('./design/plan').Registration | null;
    // Lighting & Post-processing settings (synced to client)
    ambientIntensity?: number;
    directionalIntensity?: number;
    mainLightAzimuth?: number;
    mainLightElevation?: number;
    bloomIntensity?: number;
    bloomThreshold?: number;
    // Perfect Render settings (synced to client)
    perfectRenderEnabled?: boolean;
    envPreset?: string;
    envIntensity?: number;
    contactShadow?: boolean;
    toneMapping?: boolean;
    spotLights?: SpotLightConfig[];
    stageLights?: StageLight[];
    perfectLightScale?: number;
    liteModeDefault?: boolean;
    ledSpillIntensity?: number;
    reflectionMirror?: number;
    reflectionBlur?: number;
    reflectionMetalness?: number;
    nulls?: NullNode[];        // 機關系統:Null 空物件(舊專案無此欄位)
    rigs?: RigControl[];       // 機關系統:機關定義(舊專案無此欄位)
    createdAt?: Timestamp;
    updatedAt?: Timestamp;
}

export interface ProjectSummary {
    id: string;
    name: string;
    createdAt: Timestamp;
    updatedAt: Timestamp;
}

/**
 * Recursively strip `undefined` values from an object.
 * Firestore updateDoc() rejects any field whose value is `undefined`.
 * JSON.parse(JSON.stringify()) naturally drops `undefined` keys.
 */
function stripUndefined<T>(obj: T): T {
    return JSON.parse(JSON.stringify(obj));
}

export const ProjectService = {
    async saveClientEdits(id: string, base: ClientLists, local: ClientLists, editKey: string) {
        const ref = doc(db, 'projects', id);
        return runTransaction(db, async tx => {
            const snap = await tx.get(ref);
            const project = snap.data() as ProjectState | undefined;
            if (!project || !editKey || project.clientEditPasswordHash !== editKey) throw new EditConflict();
            const patch = clientPatch(base, local, project);
            if (patch.cues || patch.views) {
                tx.update(ref, { ...stripUndefined(patch), updatedAt: serverTimestamp() });
            }
            return clientResult(local, { cues: patch.cues ?? project.cues, views: patch.views ?? project.views });
        });
    },
    /**
     * Create a new project with a given name
     * @returns The ID of the created project
     */
    async createProject(name: string): Promise<string> {
        try {
            const projectsRef = collection(db, 'projects');
            const initialState: WithFieldValue<ProjectState> = {
                name,
                stageObjects: [],
                views: [],
                contentTextures: [],
                activeViewId: null,
                activeContentId: null,
                autoMatchLedLayout: false,
                ...NEW_PROJECT_LIGHTING,
                stageLights: [],
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            };

            const docRef = await addDoc(projectsRef, initialState);
            return docRef.id;
        } catch (error) {
            console.error('Error creating project:', error);
            throw error;
        }
    },

    /**
     * Save the current project state to Firestore
     * @returns The ID of the created document
     */
    async saveProject(state: ProjectState): Promise<string> {
        try {
            const projectsRef = collection(db, 'projects');
            const docRef = await addDoc(projectsRef, {
                ...stripUndefined(state),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            });
            return docRef.id;
        } catch (error) {
            console.error('Error saving project:', error);
            throw error;
        }
    },

    /**
     * Update an existing project
     */
    async updateProject(id: string, state: Partial<ProjectState>): Promise<void> {
        try {
            const docRef = doc(db, 'projects', id);
            await updateDoc(docRef, {
                ...stripUndefined(state),
                updatedAt: serverTimestamp(),
            });
        } catch (error) {
            console.error('Error updating project:', error);
            throw error;
        }
    },

    /**
     * Load a project state from Firestore by ID
     */
    async loadProject(id: string): Promise<ProjectState | null> {
        try {
            const docRef = doc(db, 'projects', id);
            const docSnap = await getDoc(docRef);

            if (docSnap.exists()) {
                const data = docSnap.data() as ProjectState;
                return data;
            } else {
                console.warn('No such project document!');
                return null;
            }
        } catch (error) {
            console.error('Error loading project:', error);
            throw error;
        }
    },

    /**
     * List all projects (returns summary info only)
     */
    async listProjects(): Promise<ProjectSummary[]> {
        try {
            const projectsRef = collection(db, 'projects');
            const q = query(projectsRef, orderBy('createdAt', 'desc'));
            const querySnapshot = await getDocs(q);

            const projects: ProjectSummary[] = [];
            querySnapshot.forEach((doc) => {
                const data = doc.data();
                projects.push({
                    id: doc.id,
                    name: data.name || 'Unnamed Project',
                    createdAt: data.createdAt,
                    updatedAt: data.updatedAt,
                });
            });

            return projects;
        } catch (error) {
            console.error('Error listing projects:', error);
            throw error;
        }
    },

    /**
     * Delete a project by ID
     */
    async deleteProject(id: string): Promise<void> {
        try {
            const docRef = doc(db, 'projects', id);
            await deleteDoc(docRef);
        } catch (error) {
            console.error('Error deleting project:', error);
            throw error;
        }
    }
};
