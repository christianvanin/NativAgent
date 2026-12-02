import { invoke } from '@tauri-apps/api/core';
import type {
  BlockExtension,
  BlockRenderContext,
  FlowNodeData,
} from '../../src/flowchart/types';
import manifest from './manifest.json';

function formatSkillLabel(path?: string): string {
  const trimmed = path?.trim() ?? '';
  if (!trimmed) return 'Scegli file skill...';
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}

function updateSkillView(nodeEl: HTMLElement, nodeData: FlowNodeData): void {
  const labelEl = nodeEl.querySelector<HTMLElement>('.skill-picker-label');
  const btnEl = nodeEl.querySelector<HTMLElement>('.skill-picker-btn');
  if (!labelEl || !btnEl) return;
  const trimmed = nodeData.skillPath?.trim() ?? '';
  labelEl.textContent = formatSkillLabel(trimmed);
  btnEl.title = trimmed || 'Seleziona un file skill (.skill, .md, .txt)';
  btnEl.classList.toggle('is-empty', trimmed.length === 0);
}

const skillBlock: BlockExtension = {
  manifest,

  renderBody(ctx: BlockRenderContext) {
    ctx.nodeData.skillPath ??= '';

    const bodyEl = document.createElement('div');
    bodyEl.className = 'flow-node__body flow-node__body--skill';

    const btnEl = document.createElement('button');
    btnEl.type = 'button';
    btnEl.className = 'skill-picker-btn';
    btnEl.innerHTML = `
      <svg class="skill-picker-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M9.5 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V5.5L9.5 2Z"/>
        <path d="M9.5 2v3.5H13"/>
      </svg>
      <span class="skill-picker-label"></span>
    `;

    btnEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    btnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      void invoke<string | null>('pick_skill_file')
        .then((selected) => {
          if (!selected) return;
          ctx.nodeData.skillPath = selected;
          updateSkillView(ctx.nodeEl, ctx.nodeData);
        })
        .catch(() => {
          // Ignore outside Tauri
        });
    });

    bodyEl.appendChild(btnEl);
    // Defer initial label update until appended or set immediately
    const labelEl = btnEl.querySelector<HTMLElement>('.skill-picker-label');
    if (labelEl) {
      const trimmed = ctx.nodeData.skillPath.trim();
      labelEl.textContent = formatSkillLabel(trimmed);
      btnEl.title = trimmed || 'Seleziona un file skill (.skill, .md, .txt)';
      btnEl.classList.toggle('is-empty', trimmed.length === 0);
    }

    return bodyEl;
  },

  onRefresh(nodeEl: HTMLElement, nodeData: FlowNodeData) {
    updateSkillView(nodeEl, nodeData);
  },
};

export default skillBlock;
