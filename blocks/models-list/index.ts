import type {
  BlockExtension,
  BlockRenderContext,
  FlowNodeData,
  ModelBranchItem,
} from '../../src/flowchart/types';
import manifest from './manifest.json';

function notifyModelsChanged(): void {
  window.dispatchEvent(new CustomEvent('nativagent:models-changed'));
}

function renderModelRows(
  listEl: HTMLElement,
  ctx: BlockRenderContext
): void {
  listEl.innerHTML = '';
  for (const key of Array.from(ctx.ports.keys())) {
    if (key.startsWith('model-')) {
      ctx.ports.delete(key);
    }
  }

  const models = (ctx.nodeData.models ??= []);

  models.forEach((model: ModelBranchItem, index: number) => {
    const row = document.createElement('div');
    row.className = 'models-list-row';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'models-list-row__input';
    input.placeholder = `Modello ${index + 1}`;
    input.value = model.name;
    input.spellcheck = false;
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => e.stopPropagation());
    input.addEventListener('input', () => {
      model.name = input.value;
      outPort.title = `Uscita ${model.name.trim() || `Modello ${index + 1}`}`;
      notifyModelsChanged();
    });

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'models-list-row__remove';
    removeBtn.title = 'Rimuovi modello';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      models.splice(index, 1);
      ctx.onRemoveAttachedPort(ctx.nodeData.id, model.id);
      renderModelRows(listEl, ctx);
      ctx.onEdgesChanged();
      notifyModelsChanged();
    });

    const outPort = ctx.createPort(
      ctx.nodeData.id,
      'out',
      `Uscita ${model.name.trim() || `Modello ${index + 1}`}`,
      model.id
    );
    ctx.ports.set(model.id, outPort);

    row.append(input, removeBtn, outPort);
    listEl.appendChild(row);
  });
}

const modelsListBlock: BlockExtension = {
  manifest,

  renderBody(ctx: BlockRenderContext) {
    if (!ctx.nodeData.models || ctx.nodeData.models.length === 0) {
      ctx.nodeData.models = [
        {
          id: `model-${Date.now().toString(36)}-1`,
          name: 'Modello 1',
        },
      ];
    }

    const bodyEl = document.createElement('div');
    bodyEl.className = 'flow-node__body flow-node__body--models-list';

    const listEl = document.createElement('div');
    listEl.className = 'models-list-rows';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'models-list-add-btn';
    addBtn.textContent = '+ Aggiungi modello';
    addBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const models = (ctx.nodeData.models ??= []);
      const nextIdx = models.length + 1;
      models.push({
        id: `model-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: `Modello ${nextIdx}`,
      });
      renderModelRows(listEl, ctx);
      ctx.onEdgesChanged();
      notifyModelsChanged();
    });

    (ctx.nodeEl as HTMLElement & { __renderModels?: () => void }).__renderModels =
      () => renderModelRows(listEl, ctx);

    renderModelRows(listEl, ctx);
    bodyEl.append(listEl, addBtn);
    return bodyEl;
  },

  onRefresh(nodeEl: HTMLElement, _nodeData: FlowNodeData) {
    (nodeEl as HTMLElement & { __renderModels?: () => void }).__renderModels?.();
  },
};

export default modelsListBlock;
