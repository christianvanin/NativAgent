import { getOrCreateAttachedStack } from './attachedVariables';
import type { BlockRenderContext, ModelBranchItem } from './types';

function notifyModelsChanged(): void {
  window.dispatchEvent(new CustomEvent('nativagent:models-changed'));
}

/**
 * Renders attached model pills underneath `Prompt Utente`, each with its own `out` port.
 */
export function attachModelsContainer(ctx: BlockRenderContext): void {
  const containerEl = document.createElement('div');
  containerEl.className = 'code-attached-vars models-attached-list';

  const render = (): void => {
    containerEl.innerHTML = '';
    for (const key of Array.from(ctx.ports.keys())) {
      if (key.startsWith('model-')) {
        ctx.ports.delete(key);
      }
    }

    const models: ModelBranchItem[] = ctx.nodeData.models ?? [];
    const mainOutPort = ctx.ports.get('out');
    if (mainOutPort) {
      mainOutPort.hidden = models.length > 0;
    }
    containerEl.classList.toggle('is-empty', models.length === 0);
    if (models.length === 0) return;

    models.forEach((model, index) => {
      const subModels = model.subModels ?? [];

      const row = document.createElement('div');
      row.className = 'code-attached-var models-attached-item';
      row.dataset.modelId = model.id;

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'code-attached-var__input';
      nameInput.placeholder = `Modello ${index + 1}`;
      nameInput.spellcheck = false;
      nameInput.value = model.name;
      nameInput.addEventListener('pointerdown', (e) => e.stopPropagation());
      nameInput.addEventListener('keydown', (e) => e.stopPropagation());

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'code-attached-var__remove';
      removeBtn.title = 'Rimuovi modello';
      removeBtn.textContent = '×';
      removeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ctx.onRemoveAttachedPort(ctx.nodeData.id, model.id);
        for (const sub of model.subModels ?? []) {
          ctx.onRemoveAttachedPort(ctx.nodeData.id, sub.id);
        }
        models.splice(index, 1);
        render();
        ctx.onEdgesChanged();
        notifyModelsChanged();
      });

      row.append(nameInput, removeBtn);

      const outPort = ctx.createPort(
        ctx.nodeData.id,
        'out',
        `Uscita ${model.name.trim() || `Modello ${index + 1}`}`,
        model.id
      );
      ctx.ports.set(model.id, outPort);
      row.appendChild(outPort);

      nameInput.addEventListener('input', () => {
        model.name = nameInput.value;
        outPort.title = `Uscita ${model.name.trim() || `Modello ${index + 1}`}`;
        notifyModelsChanged();
      });

      containerEl.appendChild(row);

      subModels.forEach((sub, subIdx) => {
        const subRow = document.createElement('div');
        subRow.className = 'code-attached-var models-attached-item models-attached-subitem';
        subRow.dataset.modelId = model.id;

        const subInput = document.createElement('input');
        subInput.type = 'text';
        subInput.className = 'code-attached-var__input';
        subInput.placeholder = `Variante ${subIdx + 1}`;
        subInput.spellcheck = false;
        subInput.value = sub.name;
        subInput.addEventListener('pointerdown', (e) => e.stopPropagation());
        subInput.addEventListener('keydown', (e) => e.stopPropagation());

        const subRemoveBtn = document.createElement('button');
        subRemoveBtn.type = 'button';
        subRemoveBtn.className = 'code-attached-var__remove';
        subRemoveBtn.title = 'Rimuovi sottomodello';
        subRemoveBtn.textContent = '×';
        subRemoveBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        subRemoveBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          ctx.onRemoveAttachedPort(ctx.nodeData.id, sub.id);
          subModels.splice(subIdx, 1);
          render();
          ctx.onEdgesChanged();
          notifyModelsChanged();
        });

        const subOutPort = ctx.createPort(
          ctx.nodeData.id,
          'out',
          `Uscita ${model.name.trim() || `Modello ${index + 1}`} · ${sub.name.trim() || `Variante ${subIdx + 1}`}`,
          sub.id
        );
        ctx.ports.set(sub.id, subOutPort);

        subInput.addEventListener('input', () => {
          sub.name = subInput.value;
          subOutPort.title = `Uscita ${model.name.trim() || `Modello ${index + 1}`} · ${sub.name.trim() || `Variante ${subIdx + 1}`}`;
          notifyModelsChanged();
        });

        subRow.append(subInput, subRemoveBtn, subOutPort);
        containerEl.appendChild(subRow);
      });
    });
  };

  (
    ctx.nodeEl as HTMLElement & { __renderAttachedModels?: () => void }
  ).__renderAttachedModels = render;

  render();
  getOrCreateAttachedStack(ctx.nodeEl).appendChild(containerEl);
}

export function refreshAttachedModelsView(nodeEl: HTMLElement): void {
  (
    nodeEl as HTMLElement & { __renderAttachedModels?: () => void }
  ).__renderAttachedModels?.();
}
