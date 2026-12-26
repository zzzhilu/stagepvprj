import type { StageObject } from '@/store/useStore';

// A reduced file is valid for one specific source and mesh selection.
// Imported replacements, primitives and index-based selections always keep
// their original loader. The scene graph and project data never change.
export function renderModel(o: StageObject): StageObject {
    const copy = o.renderModel;
    if (!copy || copy.source !== o.model_path || !copy.file || copy.file === o.model_path ||
        o.model_path.startsWith('__') || o.meshIndices || !o.meshNames?.length ||
        !Array.isArray(copy.meshNames) || copy.meshNames.length !== o.meshNames.length ||
        !o.meshNames.every((name, i) => copy.meshNames[i] === name)) return o;
    try {
        const base = new URL(o.model_path);
        const file = new URL(copy.file);
        if (file.protocol !== 'https:' || file.origin !== base.origin || file.username || file.password ||
            !file.pathname.toLowerCase().endsWith('.glb')) return o;
        return { ...o, model_path: copy.file };
    } catch {
        return o;
    }
}
