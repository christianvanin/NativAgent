import { invoke } from '@tauri-apps/api/core';
import { getOrCreateAttachedStack } from '../../src/flowchart/attachedVariables';
import type { BlockExtension, BlockRenderContext } from '../../src/flowchart/types';
import manifest from './manifest.json';

export const PROJECT_PATH_PORT_ID = 'project-path';

function notifyProjectPathChanged(): void {
  window.dispatchEvent(new CustomEvent('nativagent:project-path-changed'));
}

/**
 * Renders the attached Project Path pill underneath `Prompt Utente`, with a folder/file picker and `out` port.
 */
export function attachProjectPathContainer(ctx: BlockRenderContext): void {
  const containerEl = document.createElement('div');
  containerEl.className = 'code-attached-vars project-path-attached-list';

  const render = (): void => {
    containerEl.innerHTML = '';
    ctx.ports.delete(PROJECT_PATH_PORT_ID);

    const enabled = Boolean(ctx.nodeData.projectPathEnabled);
    containerEl.classList.toggle('is-empty', !enabled);
    if (!enabled) return;

    const row = document.createElement('div');
    row.className = 'code-attached-var project-path-attached-item';

    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.className = 'project-path-pick-btn';
    pickBtn.title = 'Scegli cartella o file dal PC';
    pickBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5H12.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"/></svg>';
    pickBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    pickBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void invoke<string | null>('pick_project_folder')
        .then((selected) => {
          if (!selected) return;
          ctx.nodeData.projectPath = selected;
          pathInput.value = selected;
          pathInput.title = selected;
          notifyProjectPathChanged();
        })
        .catch(() => {
          // Ignore picker cancellation/errors outside Tauri
        });
    });

    const pathInput = document.createElement('input');
    pathInput.type = 'text';
    pathInput.className = 'code-attached-var__input';
    pathInput.placeholder = 'Percorso progetto...';
    pathInput.spellcheck = false;
    pathInput.value = ctx.nodeData.projectPath ?? '';
    pathInput.title = ctx.nodeData.projectPath ?? '';
    pathInput.addEventListener('pointerdown', (e) => e.stopPropagation());
    pathInput.addEventListener('keydown', (e) => e.stopPropagation());
    pathInput.addEventListener('input', () => {
      ctx.nodeData.projectPath = pathInput.value;
      pathInput.title = pathInput.value;
      notifyProjectPathChanged();
    });

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'code-attached-var__remove';
    removeBtn.title = 'Rimuovi Project Path';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.nodeData.projectPathEnabled = false;
      ctx.onRemoveAttachedPort(ctx.nodeData.id, PROJECT_PATH_PORT_ID);
      render();
      ctx.onEdgesChanged();
      notifyProjectPathChanged();
    });

    const outPort = ctx.createPort(
      ctx.nodeData.id,
      'out',
      'Uscita Project Path',
      PROJECT_PATH_PORT_ID
    );
    ctx.ports.set(PROJECT_PATH_PORT_ID, outPort);

    row.append(pickBtn, pathInput, removeBtn, outPort);
    containerEl.appendChild(row);
  };

  (
    ctx.nodeEl as HTMLElement & { __renderAttachedProjectPath?: () => void }
  ).__renderAttachedProjectPath = render;

  render();
  getOrCreateAttachedStack(ctx.nodeEl).appendChild(containerEl);
}

export function refreshAttachedProjectPathView(nodeEl: HTMLElement): void {
  (
    nodeEl as HTMLElement & { __renderAttachedProjectPath?: () => void }
  ).__renderAttachedProjectPath?.();
}

const projectPathBlock: BlockExtension = {
  manifest,
};

export default projectPathBlock;
