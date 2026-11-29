import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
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

const runBtn = document.getElementById('btn-run-workflow') as HTMLButtonElement | null;
const compileBtn = document.getElementById('btn-compile-workflow') as HTMLButtonElement | null;

const workflowRunner = new WorkflowRunner(flowchartCanvas, (running) => {
  if (!runBtn) return;
  runBtn.classList.toggle('is-running', running);
  const label = runBtn.querySelector('.exec-btn__label');
  if (label) {
    label.textContent = running ? 'Stop' : 'Esegui';
  }
  runBtn.title = running ? 'Interrompi esecuzione' : 'Esegui workflow in sandbox';
});

runBtn?.addEventListener('click', () => {
  void workflowRunner.run();
});

compileBtn?.addEventListener('click', () => {
  console.info('Compilazione: funzione predisposta, in attesa di configurazione.');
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
  .getElementById('btn-import-project')
  ?.addEventListener('click', () => flowchartCanvas.importProject());

document
  .getElementById('btn-export-project')
  ?.addEventListener('click', () => flowchartCanvas.exportProject('progetto'));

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
