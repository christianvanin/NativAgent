import type { BlockRenderContext } from './types';

/**
 * Renders attached variable pills centered underneath a host block (e.g. `input` or `code-executor`).
 */
export function attachVariablesContainer(
  ctx: BlockRenderContext,
  forceGlobal = false,
  onChange?: () => void
): void {
  const attachedListEl = document.createElement('div');
  attachedListEl.className = 'code-attached-vars';

  const render = (): void => {
    attachedListEl.innerHTML = '';
    for (const key of Array.from(ctx.ports.keys())) {
      if (key.startsWith('var-')) {
        ctx.ports.delete(key);
      }
    }

    const vars = ctx.nodeData.attachedVariables ?? [];
    attachedListEl.classList.toggle('is-empty', vars.length === 0);

    vars.forEach((variable, index) => {
      if (forceGlobal) {
        variable.scope = 'global';
      } else {
        variable.scope ??= 'local';
      }
      variable.mutability ??= 'dynamic';
      variable.value ??= '';

      const row = document.createElement('div');
      row.className = 'code-attached-var';
      row.classList.toggle('is-global-var', variable.scope === 'global');
      row.classList.toggle('is-static-var', variable.mutability === 'static');

      let inPort: HTMLElement | null = null;
      if (!forceGlobal && variable.mutability !== 'static') {
        inPort = ctx.createPort(
          ctx.nodeData.id,
          'in',
          `Input ${variable.name || 'variabile'} (${variable.scope}, ${variable.mutability})`,
          variable.id
        );
        ctx.ports.set(variable.id, inPort);
      }

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'code-attached-var__input';
      nameInput.placeholder = 'nome variabile';
      nameInput.spellcheck = false;
      nameInput.value = variable.name;
      nameInput.addEventListener('pointerdown', (e) => e.stopPropagation());
      nameInput.addEventListener('input', () => {
        variable.name = nameInput.value.replace(/[^a-zA-Z0-9_]/g, '');
        if (nameInput.value !== variable.name) {
          nameInput.value = variable.name;
        }
        if (inPort) {
          inPort.title = `Input ${variable.name || 'variabile'} (${variable.scope}, ${variable.mutability})`;
        }
        onChange?.();
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'code-attached-var__remove';
      removeBtn.title = 'Rimuovi variabile';
      removeBtn.textContent = '×';
      removeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      removeBtn.addEventListener('click', () => {
        vars.splice(index, 1);
        ctx.onRemoveAttachedPort(ctx.nodeData.id, variable.id);
        render();
        onChange?.();
        ctx.onEdgesChanged();
      });

      if (inPort) {
        row.append(inPort, nameInput, removeBtn);
      } else {
        row.append(nameInput, removeBtn);
      }
      attachedListEl.appendChild(row);
    });
  };

  (ctx.nodeEl as HTMLElement & { __renderAttached?: () => void }).__renderAttached =
    render;

  render();
  getOrCreateAttachedStack(ctx.nodeEl).appendChild(attachedListEl);
}

export function getOrCreateAttachedStack(nodeEl: HTMLElement): HTMLElement {
  let stack = nodeEl.querySelector<HTMLElement>(':scope > .node-attached-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.className = 'node-attached-stack';
    nodeEl.appendChild(stack);
  }
  return stack;
}

export function refreshAttachedVariablesView(nodeEl: HTMLElement): void {
  (nodeEl as HTMLElement & { __renderAttached?: () => void }).__renderAttached?.();
}
