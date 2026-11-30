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

function formatJsonPreview(nodeData: FlowNodeData): string {
  const vars = (nodeData.attachedVariables ?? []).filter((v) => v.name.trim());
  if (vars.length === 0) {
    return '{ }';
  }
  const entries = vars.map((v) => `  "${v.name.trim()}": <input>`);
  return `{\n${entries.join(',\n')}\n}`;
}

function updatePreview(nodeEl: HTMLElement, nodeData: FlowNodeData): void {
  const previewEl = nodeEl.querySelector<HTMLElement>('.json-forge-preview');
  if (!previewEl) return;
  const vars = (nodeData.attachedVariables ?? []).filter((v) => v.name.trim());
  previewEl.textContent = formatJsonPreview(nodeData);
  previewEl.classList.toggle('is-empty', vars.length === 0);
}

const jsonForgeBlock: BlockExtension = {
  manifest,

  renderBody(ctx: BlockRenderContext) {
    ctx.nodeData.attachedVariables ??= [];

    const bodyEl = document.createElement('div');
    bodyEl.className = 'flow-node__body flow-node__body--json-forge';

    const previewEl = document.createElement('pre');
    previewEl.className = 'json-forge-preview';
    previewEl.textContent = formatJsonPreview(ctx.nodeData);
    previewEl.classList.toggle(
      'is-empty',
      ctx.nodeData.attachedVariables.filter((v) => v.name.trim()).length === 0
    );

    attachVariablesContainer(ctx, false, () =>
      updatePreview(ctx.nodeEl, ctx.nodeData)
    );
    bodyEl.appendChild(previewEl);
    return bodyEl;
  },

  onRefresh(nodeEl: HTMLElement, nodeData: FlowNodeData) {
    refreshAttachedVariablesView(nodeEl);
    updatePreview(nodeEl, nodeData);
  },
};

export default jsonForgeBlock;
