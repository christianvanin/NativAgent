import {
  attachVariablesContainer,
  refreshAttachedVariablesView,
} from '../../src/flowchart/attachedVariables';
import type {
  BlockExtension,
  BlockRenderContext,
  FlowNodeData,
} from '../../src/flowchart/types';
import manifest from './manifest.json';

function updatePreview(nodeEl: HTMLElement, text: string): void {
  const previewEl = nodeEl.querySelector<HTMLElement>('.flow-node__code-preview');
  if (!previewEl) return;
  const trimmed = text.trim();
  previewEl.textContent = trimmed || 'Clicca per scrivere testo...';
  previewEl.classList.toggle('is-empty', trimmed.length === 0);
}

const textBlock: BlockExtension = {
  manifest,

  renderBody(ctx: BlockRenderContext) {
    ctx.nodeData.code ??= '';
    ctx.nodeData.attachedVariables ??= [];

    const wrapperEl = document.createElement('div');
    wrapperEl.className = 'flow-node__body flow-node__body--code';

    const previewEl = document.createElement('pre');
    previewEl.className = 'flow-node__code-preview';
    const trimmed = ctx.nodeData.code.trim();
    previewEl.textContent = trimmed || 'Clicca per scrivere testo...';
    previewEl.classList.toggle('is-empty', trimmed.length === 0);
    previewEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    previewEl.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.onOpenEditor(ctx.nodeData.id);
    });

    attachVariablesContainer(ctx, false);
    wrapperEl.appendChild(previewEl);
    return wrapperEl;
  },

  onClick(nodeData: FlowNodeData, { openCodeEditor }) {
    openCodeEditor(nodeData.id);
  },

  onRefresh(nodeEl: HTMLElement, nodeData: FlowNodeData) {
    updatePreview(nodeEl, nodeData.code ?? '');
    refreshAttachedVariablesView(nodeEl);
  },
};

export default textBlock;
