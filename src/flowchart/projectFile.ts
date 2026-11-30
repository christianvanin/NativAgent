import type { FlowEdgeData, FlowNodeData, ViewportState } from './types';

export const PROJECT_EXTENSION = '.nagent';
export const PROJECT_FORMAT_VERSION = '1.0.0';

export interface ProjectFileSchema {
  formatVersion: string;
  project: {
    id: string;
    name: string;
    createdAt: string;
    updatedAt: string;
  };
  viewport: ViewportState;
  graph: {
    nodes: FlowNodeData[];
    edges: FlowEdgeData[];
  };
}

export function serializeProject(
  viewport: ViewportState,
  nodes: FlowNodeData[],
  edges: FlowEdgeData[],
  projectName = 'nativagent-project',
  projectId?: string
): string {
  const now = new Date().toISOString();
  const payload: ProjectFileSchema = {
    formatVersion: PROJECT_FORMAT_VERSION,
    project: {
      id: projectId || (crypto.randomUUID ? crypto.randomUUID() : `proj-${Date.now()}`),
      name: projectName,
      createdAt: now,
      updatedAt: now,
    },
    viewport: { ...viewport },
    graph: {
      nodes: nodes.map((n) => ({
        ...n,
        attachedVariables: n.attachedVariables?.map((v) => ({ ...v })),
      })),
      edges: edges.map((e) => ({ ...e })),
    },
  };

  return JSON.stringify(payload, null, 2);
}

export function parseProject(rawText: string): ProjectFileSchema {
  const data = JSON.parse(rawText) as Partial<ProjectFileSchema>;
  if (
    !data ||
    typeof data.formatVersion !== 'string' ||
    !data.graph ||
    !Array.isArray(data.graph.nodes) ||
    !Array.isArray(data.graph.edges)
  ) {
    throw new Error('File progetto .nagent non valido.');
  }

  return {
    formatVersion: data.formatVersion,
    project: {
      id: data.project?.id ?? `proj-${Date.now()}`,
      name: data.project?.name ?? 'Progetto importato',
      createdAt: data.project?.createdAt ?? new Date().toISOString(),
      updatedAt: data.project?.updatedAt ?? new Date().toISOString(),
    },
    viewport: {
      panX: data.viewport?.panX ?? 0,
      panY: data.viewport?.panY ?? 0,
      zoom: data.viewport?.zoom ?? 1,
    },
    graph: {
      nodes: data.graph.nodes,
      edges: data.graph.edges,
    },
  };
}

export interface ProjectFileHandle {
  name: string;
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

interface PickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<ProjectFileHandle>;
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<Array<ProjectFileHandle & { getFile: () => Promise<File> }>>;
}

export async function saveProjectToHandle(
  handle: ProjectFileHandle,
  viewport: ViewportState,
  nodes: FlowNodeData[],
  edges: FlowEdgeData[],
  fallbackName = 'progetto',
  projectId?: string
): Promise<void> {
  const baseName = handle.name.replace(new RegExp(`${PROJECT_EXTENSION}$`, 'i'), '');
  const content = serializeProject(viewport, nodes, edges, baseName || fallbackName, projectId);
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

export async function saveProjectFileWithPicker(
  viewport: ViewportState,
  nodes: FlowNodeData[],
  edges: FlowEdgeData[],
  defaultName = 'progetto',
  projectId?: string
): Promise<ProjectFileHandle | null> {
  const win = window as PickerWindow;
  const suggested = defaultName.endsWith(PROJECT_EXTENSION)
    ? defaultName
    : `${defaultName}${PROJECT_EXTENSION}`;

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: suggested,
        types: [
          {
            description: 'Progetto NativAgent',
            accept: { 'application/x-nativagent': [PROJECT_EXTENSION] },
          },
        ],
      });
      await saveProjectToHandle(handle, viewport, nodes, edges, defaultName, projectId);
      return handle;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return null;
      }
    }
  }

  // Fallback per ambienti senza File System Access API
  const entered = window.prompt('Nome del progetto:', defaultName);
  if (entered === null) return null;
  const cleanName = entered.trim() || defaultName;
  const content = serializeProject(viewport, nodes, edges, cleanName, projectId);
  const safeName = cleanName.endsWith(PROJECT_EXTENSION)
    ? cleanName
    : `${cleanName}${PROJECT_EXTENSION}`;

  const blob = new Blob([content], { type: 'application/x-nativagent' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return null;
}

export async function openProjectFilePicker(
  onLoaded: (project: ProjectFileSchema, handle: ProjectFileHandle | null) => void,
  onError?: (err: unknown) => void
): Promise<void> {
  const win = window as PickerWindow;

  if (typeof win.showOpenFilePicker === 'function') {
    try {
      const [handle] = await win.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'Progetto NativAgent',
            accept: { 'application/x-nativagent': [PROJECT_EXTENSION, '.json'] },
          },
        ],
      });
      if (!handle) return;
      const file = await handle.getFile();
      const text = await file.text();
      const parsed = parseProject(text);
      onLoaded(parsed, handle);
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      onError?.(err);
      return;
    }
  }

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = `${PROJECT_EXTENSION},application/json`;

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseProject(text);
      onLoaded(parsed, null);
    } catch (err) {
      onError?.(err);
    }
  });

  input.click();
}
