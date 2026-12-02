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

function formatModelLabel(nodeData: FlowNodeData): string {
  const displayName = nodeData.localModelDisplayName?.trim();
  if (displayName) return displayName;
  const trimmed = nodeData.localModelName?.trim() ?? '';
  if (!trimmed) return 'Clicca per scegliere un modello...';
  const withoutHost = trimmed.replace(/^hf\.co\//i, '');
  const repoPart = withoutHost.includes('/') ? withoutHost.split('/')[1] : withoutHost;
  return repoPart.replace(/:[^:]+$/, '').replace(/-GGUF$/i, '');
}

function updateSummaryView(nodeEl: HTMLElement, nodeData: FlowNodeData): void {
  const summaryEl = nodeEl.querySelector<HTMLElement>('.local-ai-summary');
  if (!summaryEl) return;
  const modelName = nodeData.localModelName?.trim() ?? '';
  summaryEl.textContent = formatModelLabel(nodeData);
  summaryEl.classList.toggle('is-empty', modelName.length === 0);
}

const localAiBlock: BlockExtension = {
  manifest,

  renderBody(ctx: BlockRenderContext) {
    ctx.nodeData.hfModelUrl ??= '';
    ctx.nodeData.localModelName ??= '';
    ctx.nodeData.attachedVariables ??= [];

    if (
      !ctx.nodeData.attachedVariables.some(
        (v) => v.id === 'var-skill' || v.name === 'skill'
      )
    ) {
      ctx.nodeData.attachedVariables.push({
        id: 'var-skill',
        name: 'skill',
        scope: 'local',
        mutability: 'dynamic',
        value: '',
      });
    }

    const bodyEl = document.createElement('div');
    bodyEl.className = 'flow-node__body flow-node__body--local-ai';

    const summaryEl = document.createElement('div');
    summaryEl.className = 'local-ai-summary';
    const modelName = ctx.nodeData.localModelName.trim();
    summaryEl.textContent = formatModelLabel(ctx.nodeData);
    summaryEl.classList.toggle('is-empty', modelName.length === 0);

    summaryEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    summaryEl.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.onOpenEditor(ctx.nodeData.id);
    });

    attachVariablesContainer(ctx, false);
    bodyEl.appendChild(summaryEl);
    return bodyEl;
  },

  onClick(nodeData: FlowNodeData, { openCodeEditor }) {
    openCodeEditor(nodeData.id);
  },

  onRefresh(nodeEl: HTMLElement, nodeData: FlowNodeData) {
    updateSummaryView(nodeEl, nodeData);
    refreshAttachedVariablesView(nodeEl);
  },
};

export default localAiBlock;
