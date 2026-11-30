import type { FlowNodeData } from './types';

const GO_LOGO_SVG =
  '<svg width="24" height="10" viewBox="0 0 205 76" fill="none" aria-hidden="true"><path d="M15.5 23.2c-.4 0-.5-.2-.3-.5l2.1-2.7c.2-.3.7-.5 1.1-.5h35.7c.4 0 .5.3.3.6l-1.7 2.6c-.2.3-.7.6-1 .6l-36.2-.1ZM.4 32.4c-.4 0-.5-.2-.3-.5l2.1-2.7c.2-.3.7-.5 1.1-.5h45.6c.4 0 .6.3.5.7l-.8 2.4c-.1.4-.5.6-.9.6H.4Zm23.8 9.2c-.4 0-.5-.3-.3-.6l1.4-2.5c.2-.3.6-.6 1-.6h20c.4 0 .6.3.6.7l-.2 2.4c0 .4-.4.7-.7.7l-21.8-.1ZM128.4 21.4c-6.3 1.6-10.6 2.8-16.8 4.4-1.5.4-1.6.5-2.9-1-1.5-1.7-2.6-2.8-4.7-3.8-6.3-3.1-12.4-2.2-18.1 1.5-6.8 4.4-10.3 10.9-10.2 19 .1 8 5.6 14.6 13.5 15.7 6.8.9 12.5-1.5 17-6.6.9-1.1 1.7-2.3 2.7-3.7H89.6c-2.1 0-2.6-1.3-1.9-3 1.3-3.1 3.7-8.3 5.1-10.9.3-.6 1-1.6 2.5-1.6h36.4c-.2 2.7-.2 5.4-.6 8.1-1.1 7.2-3.8 13.8-8.2 19.6-7.2 9.5-16.6 15.4-28.5 17-9.8 1.3-18.9-.6-26.9-6.6-7.4-5.6-11.6-13-12.7-22.2-1.3-10.9 1.9-20.7 8.5-29.3 7.1-9.3 16.5-15.2 28-17.3 9.4-1.7 18.4-.6 26.5 4.9 5.3 3.5 9.1 8.3 11.6 14.1.6.9.2 1.4-1 1.7ZM161.5 76.7c-9.1-.2-17.4-2.8-24.4-8.8-5.9-5.1-9.6-11.6-10.8-19.3-1.8-11.3 1.3-21.3 8.1-30.2 7.3-9.6 16.1-14.6 28-16.7 10.2-1.8 19.8-.8 28.5 5.1 7.9 5.4 12.8 12.7 14.1 22.3 1.7 13.5-2.2 24.5-11.5 33.9-6.6 6.7-14.7 10.9-24 12.8-2.7.5-5.4.6-8 .9Zm23.8-40.4c-.1-1.3-.1-2.3-.3-3.3-1.8-9.9-10.9-15.5-20.4-13.3-9.3 2.1-15.3 8-17.5 17.4-1.8 7.8 2 15.7 9.2 18.9 5.5 2.4 11 2.1 16.3-.6 7.9-4.1 12.2-10.5 12.7-19.1Z" fill="currentColor"/></svg>';

/**
 * Floating side panel for editing Go code of a selected Code Executor block.
 */
export class CodeEditorPanel {
  private panelEl: HTMLElement;
  private goBadgeEl: HTMLElement;
  private titleEl: HTMLElement;
  private varsEl: HTMLElement;
  private textareaEl: HTMLTextAreaElement;
  private activeNode: FlowNodeData | null = null;
  private onCodeChange: (nodeId: string, code: string) => void;
  private onCloseCallback: (nodeId: string | null) => void;
  private getGlobalVariables: () => FlowNodeData[];

  constructor(
    workspace: HTMLElement,
    onCodeChange: (nodeId: string, code: string) => void,
    onClose: (nodeId: string | null) => void,
    getGlobalVariables: () => FlowNodeData[]
  ) {
    this.onCodeChange = onCodeChange;
    this.onCloseCallback = onClose;
    this.getGlobalVariables = getGlobalVariables;

    this.panelEl = document.createElement('aside');
    this.panelEl.className = 'code-editor-panel';
    this.panelEl.setAttribute('aria-label', 'Editor codice Go');

    const header = document.createElement('div');
    header.className = 'code-editor-panel__header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'code-editor-panel__title-group';
    this.goBadgeEl = document.createElement('span');
    this.goBadgeEl.className = 'code-editor-panel__go';
    this.goBadgeEl.innerHTML = GO_LOGO_SVG;
    this.titleEl = document.createElement('span');
    this.titleEl.className = 'code-editor-panel__title';
    this.titleEl.textContent = 'Code Executor';
    titleGroup.append(this.goBadgeEl, this.titleEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'blocks-panel__close';
    closeBtn.title = 'Chiudi editor';
    closeBtn.setAttribute('aria-label', 'Chiudi editor');
    closeBtn.innerHTML =
      '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>';
    closeBtn.addEventListener('click', () => this.close());

    header.append(titleGroup, closeBtn);

    this.varsEl = document.createElement('div');
    this.varsEl.className = 'code-editor-panel__vars';

    this.textareaEl = document.createElement('textarea');
    this.textareaEl.className = 'code-editor-panel__textarea';
    this.textareaEl.spellcheck = false;
    this.textareaEl.placeholder = '// Scrivi il tuo codice Go qui...';

    this.textareaEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.textareaEl.addEventListener('wheel', (e) => e.stopPropagation());
    this.textareaEl.addEventListener('input', () => {
      if (!this.activeNode) return;
      this.activeNode.code = this.textareaEl.value;
      this.onCodeChange(this.activeNode.id, this.textareaEl.value);
    });
    this.textareaEl.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = this.textareaEl.selectionStart;
        const end = this.textareaEl.selectionEnd;
        this.textareaEl.value =
          this.textareaEl.value.slice(0, start) +
          '  ' +
          this.textareaEl.value.slice(end);
        this.textareaEl.selectionStart = this.textareaEl.selectionEnd = start + 2;
        if (this.activeNode) {
          this.activeNode.code = this.textareaEl.value;
          this.onCodeChange(this.activeNode.id, this.textareaEl.value);
        }
      }
    });

    this.panelEl.append(header, this.varsEl, this.textareaEl);
    this.panelEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    workspace.appendChild(this.panelEl);
  }

  public open(nodeData: FlowNodeData): void {
    this.activeNode = nodeData;
    const isText = nodeData.type === 'text';
    this.goBadgeEl.hidden = isText;
    this.titleEl.textContent = isText ? 'Testo' : 'Code Executor';
    this.textareaEl.placeholder = isText
      ? 'Scrivi il tuo testo qui... (usa {{variabile}} per inserire variabili)'
      : '// Scrivi il tuo codice Go qui...';
    this.textareaEl.value = nodeData.code ?? '';
    this.refreshVariables();
    this.panelEl.classList.add('is-open');
    this.textareaEl.focus();
  }

  public refreshVariables(): void {
    if (!this.activeNode) return;
    this.varsEl.innerHTML = '';

    const localVars = this.activeNode.attachedVariables ?? [];
    const globalVars = this.getGlobalVariables();
    this.varsEl.classList.toggle(
      'is-empty',
      localVars.length === 0 && globalVars.length === 0
    );

    for (const v of localVars) {
      this.appendVarChip(v.name || 'var', 'locale');
    }

    for (const g of globalVars) {
      const name = g.variableName?.trim() || 'globalVar';
      const mutLabel =
        g.variableMutability === 'static' ? 'globale · statica' : 'globale · dinamica';
      this.appendVarChip(name, mutLabel, true);
    }
  }

  private appendVarChip(name: string, badge: string, isGlobal = false): void {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `code-editor-panel__var-chip${isGlobal ? ' is-global' : ''}`;
    chip.textContent = isGlobal ? `@${name}` : name;
    chip.title = `${badge} — Clicca per inserire ${name} nel codice`;
    chip.addEventListener('click', () => {
      const insertText = this.activeNode?.type === 'text' ? `{{${name}}}` : name;
      const start = this.textareaEl.selectionStart;
      const end = this.textareaEl.selectionEnd;
      this.textareaEl.value =
        this.textareaEl.value.slice(0, start) +
        insertText +
        this.textareaEl.value.slice(end);
      this.textareaEl.selectionStart = this.textareaEl.selectionEnd =
        start + insertText.length;
      this.textareaEl.focus();
      if (this.activeNode) {
        this.activeNode.code = this.textareaEl.value;
        this.onCodeChange(this.activeNode.id, this.textareaEl.value);
      }
    });
    this.varsEl.appendChild(chip);
  }

  public getActiveNodeId(): string | null {
    return this.activeNode?.id ?? null;
  }

  public close(): void {
    const prevId = this.activeNode?.id ?? null;
    this.activeNode = null;
    this.panelEl.classList.remove('is-open');
    this.onCloseCallback(prevId);
  }
}
