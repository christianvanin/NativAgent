import type {
  BlockExtension,
  BlockRenderContext,
  VariableMutability,
  VariableScope,
} from '../../src/flowchart/types';
import manifest from './manifest.json';

const GEAR_ICON_SVG =
  '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" stroke="currentColor" stroke-width="1.4"/><path d="M13.1 9.6a1.1 1.1 0 0 0 .22 1.21l.04.04a1.33 1.33 0 1 1-1.88 1.88l-.04-.04a1.1 1.1 0 0 0-1.21-.22 1.1 1.1 0 0 0-.67 1.01V13.6a1.33 1.33 0 1 1-2.66 0v-.06a1.1 1.1 0 0 0-.72-1.01 1.1 1.1 0 0 0-1.21.22l-.04.04a1.33 1.33 0 1 1-1.88-1.88l.04-.04a1.1 1.1 0 0 0 .22-1.21 1.1 1.1 0 0 0-1.01-.67H2.4a1.33 1.33 0 1 1 0-2.66h.06a1.1 1.1 0 0 0 1.01-.72 1.1 1.1 0 0 0-.22-1.21l-.04-.04a1.33 1.33 0 1 1 1.88-1.88l.04.04a1.1 1.1 0 0 0 1.21.22h.05a1.1 1.1 0 0 0 .67-1.01V2.4a1.33 1.33 0 1 1 2.66 0v.06a1.1 1.1 0 0 0 .67 1.01 1.1 1.1 0 0 0 1.21-.22l.04-.04a1.33 1.33 0 1 1 1.88 1.88l-.04.04a1.1 1.1 0 0 0-.22 1.21v.05a1.1 1.1 0 0 0 1.01.67h.12a1.33 1.33 0 1 1 0 2.66h-.06a1.1 1.1 0 0 0-1.01.67Z" stroke="currentColor" stroke-width="1.25"/></svg>';

function createTogglePill<T extends string>(
  options: { value: T; label: string; title: string }[],
  current: T,
  onChange: (next: T) => void
): HTMLElement {
  const group = document.createElement('div');
  group.className = 'var-toggle-group';

  const buttons = options.map((opt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'var-toggle-btn';
    btn.textContent = opt.label;
    btn.title = opt.title;
    btn.classList.toggle('is-active', opt.value === current);
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('click', () => {
      onChange(opt.value);
      buttons.forEach((b, i) =>
        b.classList.toggle('is-active', options[i].value === opt.value)
      );
    });
    group.appendChild(btn);
    return btn;
  });

  return group;
}

const variableBlock: BlockExtension = {
  manifest,

  renderBody(ctx: BlockRenderContext) {
    ctx.nodeData.variableName ??= '';
    ctx.nodeData.variableScope ??= 'local';
    ctx.nodeData.variableMutability ??= 'dynamic';
    ctx.nodeData.variableValue ??= '';

    const bodyEl = document.createElement('div');
    bodyEl.className = 'flow-node__body flow-node__body--variable';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'flow-node__var-input';
    nameInput.placeholder = 'nome variabile';
    nameInput.spellcheck = false;
    nameInput.value = ctx.nodeData.variableName;

    nameInput.addEventListener('pointerdown', (e) => e.stopPropagation());
    nameInput.addEventListener('input', () => {
      ctx.nodeData.variableName = nameInput.value.replace(/[^a-zA-Z0-9_]/g, '');
      if (nameInput.value !== ctx.nodeData.variableName) {
        nameInput.value = ctx.nodeData.variableName;
      }
    });

    // Mini menu separato per le impostazioni
    const drawerEl = document.createElement('div');
    drawerEl.className = 'var-settings-drawer';
    drawerEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    const scopeToggle = createTogglePill<VariableScope>(
      [
        {
          value: 'local',
          label: 'Locale',
          title: 'Richiede collegamento con linea',
        },
        {
          value: 'global',
          label: 'Globale',
          title: 'Accessibile in tutto il progetto senza collegamenti',
        },
      ],
      ctx.nodeData.variableScope,
      (scope) => {
        ctx.nodeData.variableScope = scope;
        ctx.nodeEl.classList.toggle('is-global-var', scope === 'global');
        syncScopeFields();
      }
    );

    const mutabilityToggle = createTogglePill<VariableMutability>(
      [
        {
          value: 'dynamic',
          label: 'Dinamica',
          title: 'Modificabile / sovrascrivibile da Code Executor',
        },
        {
          value: 'static',
          label: 'Statica',
          title: 'Valore fisso non modificabile',
        },
      ],
      ctx.nodeData.variableMutability,
      (mutability) => {
        ctx.nodeData.variableMutability = mutability;
        ctx.nodeEl.classList.toggle('is-static-var', mutability === 'static');
        if (mutability === 'static') {
          ctx.onRemoveAttachedPort(ctx.nodeData.id, 'in');
          ctx.onEdgesChanged();
        }
      }
    );

    const valueInput = document.createElement('input');
    valueInput.type = 'text';
    valueInput.className = 'flow-node__var-input flow-node__var-value';
    valueInput.placeholder = 'valore default';
    valueInput.value = ctx.nodeData.variableValue;
    valueInput.addEventListener('pointerdown', (e) => e.stopPropagation());
    valueInput.addEventListener('input', () => {
      ctx.nodeData.variableValue = valueInput.value;
    });

    // Menu a tendina personalizzato in tema con il programma
    const globalDropdown = document.createElement('div');
    globalDropdown.className = 'var-global-dropdown';

    const globalTrigger = document.createElement('button');
    globalTrigger.type = 'button';
    globalTrigger.className = 'var-global-trigger';
    globalTrigger.innerHTML =
      '<span class="var-global-trigger__text">Scegli variabile globale...</span><svg class="var-global-trigger__chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.5 6.5 8 10l3.5-3.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    const globalMenu = document.createElement('div');
    globalMenu.className = 'var-global-menu';
    globalMenu.setAttribute('role', 'listbox');

    globalTrigger.addEventListener('pointerdown', (e) => e.stopPropagation());
    globalMenu.addEventListener('pointerdown', (e) => e.stopPropagation());
    globalTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      globalDropdown.classList.toggle('is-open');
    });

    globalDropdown.append(globalTrigger, globalMenu);

    const updateTriggerText = (text: string): void => {
      const span = globalTrigger.querySelector('.var-global-trigger__text');
      if (span) span.textContent = text;
    };

    const refreshGlobalOptions = (): void => {
      const globals = ctx.getGlobalVariables(ctx.nodeData.id);
      globalMenu.innerHTML = '';

      if (globals.length === 0) {
        updateTriggerText('Nessuna variabile globale');
        const emptyItem = document.createElement('div');
        emptyItem.className = 'var-global-empty';
        emptyItem.textContent = 'Nessuna variabile globale';
        globalMenu.appendChild(emptyItem);
        return;
      }

      const selected = globals.find((g) => g.name === ctx.nodeData.variableName);
      updateTriggerText(
        selected ? `${selected.name} (${selected.source})` : 'Scegli variabile globale...'
      );

      for (const g of globals) {
        const optBtn = document.createElement('button');
        optBtn.type = 'button';
        optBtn.className = 'var-global-option';
        optBtn.setAttribute('role', 'option');
        optBtn.classList.toggle(
          'is-selected',
          ctx.nodeData.variableName === g.name
        );
        optBtn.innerHTML = `<span class="var-global-option__name">${g.name}</span><span class="var-global-option__source">${g.source}</span>`;
        optBtn.addEventListener('click', () => {
          ctx.nodeData.variableName = g.name;
          nameInput.value = g.name;
          updateTriggerText(`${g.name} (${g.source})`);
          globalDropdown.classList.remove('is-open');
          refreshGlobalOptions();
        });
        globalMenu.appendChild(optBtn);
      }
    };

    const syncScopeFields = (): void => {
      const isGlobal = ctx.nodeData.variableScope === 'global';
      valueInput.style.display = isGlobal ? 'none' : 'block';
      globalDropdown.style.display = isGlobal ? 'block' : 'none';
      globalDropdown.classList.remove('is-open');
      if (isGlobal) {
        refreshGlobalOptions();
      }
    };

    drawerEl.append(scopeToggle, mutabilityToggle, valueInput, globalDropdown);

    // Rotellina impostazioni in basso sul blocco
    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'var-settings-btn';
    settingsBtn.title = 'Impostazioni variabile';
    settingsBtn.setAttribute('aria-label', 'Impostazioni variabile');
    settingsBtn.innerHTML = GEAR_ICON_SVG;
    settingsBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = drawerEl.classList.toggle('is-open');
      settingsBtn.classList.toggle('is-open', open);
      if (open) {
        syncScopeFields();
      }
    });

    window.addEventListener('pointerdown', (e) => {
      const target = e.target as Node;
      if (!globalDropdown.contains(target)) {
        globalDropdown.classList.remove('is-open');
      }
      if (
        drawerEl.classList.contains('is-open') &&
        !drawerEl.contains(target) &&
        !settingsBtn.contains(target)
      ) {
        drawerEl.classList.remove('is-open');
        settingsBtn.classList.remove('is-open');
      }
    });

    ctx.nodeEl.classList.toggle(
      'is-global-var',
      ctx.nodeData.variableScope === 'global'
    );
    ctx.nodeEl.classList.toggle(
      'is-static-var',
      ctx.nodeData.variableMutability === 'static'
    );
    syncScopeFields();

    bodyEl.appendChild(nameInput);
    ctx.nodeEl.append(settingsBtn, drawerEl);
    return bodyEl;
  },
};

export default variableBlock;
