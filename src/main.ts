import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { FlowchartCanvas } from './flowchart/FlowchartCanvas';
import { WorkflowRunner } from './flowchart/workflowRunner';
import { initWindowControls } from './windowControls';

// Disabilita il menu contestuale predefinito del browser/WebView
document.addEventListener('contextmenu', (e) => {
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable)
  ) {
    return;
  }
  e.preventDefault();
});

initWindowControls();

const workspaceEl = document.getElementById('flowchart-workspace');
if (!workspaceEl) {
  throw new Error('Elemento #flowchart-workspace non trovato.');
}

export const flowchartCanvas = new FlowchartCanvas(workspaceEl);

const runDropdown = document.getElementById('run-dropdown');
const runBtn = document.getElementById('btn-run-workflow') as HTMLButtonElement | null;
const runContinuousBtn = document.getElementById('btn-run-continuous') as HTMLButtonElement | null;
const runStepBtn = document.getElementById('btn-run-step') as HTMLButtonElement | null;
const nextStepBtn = document.getElementById('btn-next-step') as HTMLButtonElement | null;
const compileBtn = document.getElementById('btn-compile-workflow') as HTMLButtonElement | null;
const toggleChatBtn = document.getElementById('btn-toggle-chat') as HTMLButtonElement | null;

const saveDropdown = document.getElementById('save-dropdown');
const saveMenuBtn = document.getElementById('btn-save-menu') as HTMLButtonElement | null;
const saveExistingBtn = document.getElementById('btn-save-existing') as HTMLButtonElement | null;
const exportBtn = document.getElementById('btn-export-project') as HTMLButtonElement | null;

function setSaveMenuOpen(open: boolean): void {
  if (open && saveExistingBtn) {
    saveExistingBtn.disabled = !flowchartCanvas.hasImportedFile();
  }
  saveDropdown?.classList.toggle('is-open', open);
  saveMenuBtn?.setAttribute('aria-expanded', String(open));
}

function setRunMenuOpen(open: boolean): void {
  runDropdown?.classList.toggle('is-open', open);
  runBtn?.setAttribute('aria-expanded', String(open));
}

const workflowRunner = new WorkflowRunner(
  flowchartCanvas,
  ({ running, mode, waitingForStep }) => {
    if (runBtn) {
      runBtn.classList.toggle('is-running', running);
      const label = runBtn.querySelector('.exec-btn__label');
      if (label) {
        label.textContent = running ? 'Stop' : 'Esegui';
      }
      runBtn.title = running ? 'Interrompi esecuzione' : 'Scegli modalità di esecuzione';
    }

    if (nextStepBtn) {
      nextStepBtn.hidden = !(running && mode === 'step-by-step');
      nextStepBtn.disabled = !waitingForStep;
    }
  }
);

toggleChatBtn?.addEventListener('click', () => {
  setRunMenuOpen(false);
  setSaveMenuOpen(false);
  void invoke('open_chat_window');
});

function getActiveChatModels(): Array<{
  id: string;
  name: string;
  subModels?: Array<{ id: string; name: string }>;
}> {
  const nodes = flowchartCanvas.getNodes();
  const promptNode =
    nodes.find((n) => n.id === 'root-user-prompt') ??
    nodes.find((n) => n.type === 'input');

  const models = promptNode?.models ?? [];
  return models
    .filter((m) => m.name.trim().length > 0)
    .map((m) => {
      const subs = (m.subModels ?? [])
        .filter((s) => s.name.trim().length > 0)
        .map((s) => ({ id: s.id, name: s.name.trim() }));
      return {
        id: m.id,
        name: m.name.trim(),
        ...(subs.length > 0 ? { subModels: subs } : {}),
      };
    });
}

function broadcastChatModels(): void {
  void emit('chat:models-list', { models: getActiveChatModels() });
}

function getActiveProjectPathState(): { enabled: boolean; path: string } {
  const nodes = flowchartCanvas.getNodes();
  const promptNode =
    nodes.find((n) => n.id === 'root-user-prompt') ??
    nodes.find((n) => n.type === 'input');
  return {
    enabled: Boolean(promptNode?.projectPathEnabled),
    path: promptNode?.projectPath ?? '',
  };
}

function broadcastProjectPath(): void {
  void emit('chat:project-path', getActiveProjectPathState());
}

window.addEventListener('nativagent:models-changed', broadcastChatModels);
window.addEventListener('nativagent:project-path-changed', broadcastProjectPath);

void listen('chat:ready', () => {
  broadcastChatModels();
  broadcastProjectPath();
});

void listen<{ path: string }>('chat:set-project-path', (event) => {
  flowchartCanvas.setPromptProjectPath(event.payload.path ?? '');
});

void listen<{ prompt: string; modelId?: string }>(
  'chat:submit-prompt',
  (event) => {
    if (!workflowRunner.isRunning()) {
      void workflowRunner.run(
        'continuous',
        event.payload.prompt,
        event.payload.modelId
      );
    }
  }
);

void listen('chat:stop-run', () => {
  workflowRunner.stop();
});

runBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setSaveMenuOpen(false);
  if (workflowRunner.isRunning()) {
    setRunMenuOpen(false);
    workflowRunner.stop();
    return;
  }
  const isOpen = runDropdown?.classList.contains('is-open') ?? false;
  setRunMenuOpen(!isOpen);
});

saveMenuBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setRunMenuOpen(false);
  const isOpen = saveDropdown?.classList.contains('is-open') ?? false;
  setSaveMenuOpen(!isOpen);
});

saveExistingBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setSaveMenuOpen(false);
  if (flowchartCanvas.hasImportedFile()) {
    void flowchartCanvas.saveCurrentProject('progetto');
  }
});

exportBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setSaveMenuOpen(false);
  void flowchartCanvas.exportProject('progetto');
});

runContinuousBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setRunMenuOpen(false);
  void workflowRunner.run('continuous');
});

runStepBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setRunMenuOpen(false);
  void workflowRunner.run('step-by-step');
});

nextStepBtn?.addEventListener('click', () => {
  workflowRunner.nextStep();
});

document.addEventListener('pointerdown', (e) => {
  const target = e.target as Node | null;
  if (target && runDropdown && !runDropdown.contains(target)) {
    setRunMenuOpen(false);
  }
  if (target && saveDropdown && !saveDropdown.contains(target)) {
    setSaveMenuOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setRunMenuOpen(false);
    setSaveMenuOpen(false);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (flowchartCanvas.hasImportedFile()) {
      void flowchartCanvas.saveCurrentProject('progetto');
    } else {
      void flowchartCanvas.exportProject('progetto');
    }
  } else if (e.key === 'F10' && nextStepBtn && !nextStepBtn.hidden && !nextStepBtn.disabled) {
    e.preventDefault();
    workflowRunner.nextStep();
  }
});

let toastTimer: number | null = null;
function showToastNotice(message: string): void {
  let toast = document.getElementById('app-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'app-toast';
    toast.className = 'app-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('is-visible');
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toast?.classList.remove('is-visible');
    toastTimer = null;
  }, 2400);
}

compileBtn?.addEventListener('click', () => {
  showToastNotice('Tasto work in progress');
});

// Controllo e installazione automatica di Go nei dati dell'app all'avvio
void (async () => {
  try {
    await listen<{ state: string; message: string }>('go-setup-status', (event) => {
      const { state, message } = event.payload;
      if (state === 'error') {
        console.error(`[Go Setup] ${message}`);
      } else {
        console.info(`[Go Setup] ${message}`);
      }
    });

    await invoke<string>('ensure_go_runtime');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('__TAURI_INTERNALS__')) {
      console.error(`Setup Go non riuscito: ${msg}`);
    }
  }
})();

document
  .getElementById('btn-new-project')
  ?.addEventListener('click', () => {
    setSaveMenuOpen(false);
    setRunMenuOpen(false);
    flowchartCanvas.newProject();
  });

document
  .getElementById('btn-import-project')
  ?.addEventListener('click', () => flowchartCanvas.importProject());

// Nodo iniziale "Prompt Utente" centrato e non eliminabile
const center = flowchartCanvas.getWorkspaceCenter();
flowchartCanvas.addNode(
  {
    id: 'root-user-prompt',
    type: 'input',
    title: 'Prompt Utente',
    x: center.x,
    y: center.y,
    deletable: false,
  },
  true
);
