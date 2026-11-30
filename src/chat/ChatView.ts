export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  statusText?: string;
  state?: 'running' | 'done' | 'error';
}

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
}

export interface ChatSubModelOption {
  id: string;
  name: string;
}

export interface ChatModelOption {
  id: string;
  name: string;
  subModels?: ChatSubModelOption[];
}

export interface ChatViewCallbacks {
  onStartRunWithPrompt: (prompt: string, modelId?: string) => void;
  onStopRun: () => void;
}

const SESSIONS_STORAGE_KEY = 'nativagent.chat.sessions';
const ACTIVE_SESSION_STORAGE_KEY = 'nativagent.chat.activeId';

function splitThinkingOutput(raw: string): { answer: string; thinking: string } {
  const thinkBlocks: string[] = [];
  let remaining = raw.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner: string) => {
    const cleaned = inner.trim();
    if (cleaned) thinkBlocks.push(cleaned);
    return '';
  });

  // Alcuni modelli aprono il pensiero nel template e emettono solo il tag di chiusura </think>
  const closeMatch = /<\/think>/i.exec(remaining);
  if (closeMatch && !/<think>/i.test(remaining)) {
    const beforeClose = remaining.slice(0, closeMatch.index).trim();
    if (beforeClose) {
      thinkBlocks.unshift(beforeClose);
    }
    remaining = remaining.slice(closeMatch.index + closeMatch[0].length);
  } else {
    const openMatch = /<think>/i.exec(remaining);
    if (openMatch) {
      const afterOpen = remaining.slice(openMatch.index + openMatch[0].length).trim();
      if (afterOpen) {
        thinkBlocks.push(afterOpen);
      }
      remaining = remaining.slice(0, openMatch.index);
    }
  }

  return {
    answer: remaining.trim(),
    thinking: thinkBlocks.join('\n\n').trim(),
  };
}

/**
 * Onyx-styled AI Chat interface rendered inside the dedicated Chat desktop window.
 */
export class ChatView {
  private rootEl: HTMLElement;
  private sessionsListEl: HTMLElement;
  private threadInnerEl: HTMLElement;
  private threadScrollEl: HTMLElement;
  private textareaEl: HTMLTextAreaElement;
  private sendBtnEl: HTMLButtonElement;
  private hintEl: HTMLElement;
  private modelPickerWrapEl: HTMLElement;
  private modelPickerBtnEl: HTMLButtonElement;
  private modelPickerMenuEl: HTMLElement;

  private sessions: ChatSession[] = [];
  private activeSessionId: string;
  private activeAssistantMsgId: string | null = null;
  private availableModels: ChatModelOption[] = [];
  private selectedModelId: string | undefined = undefined;
  private isRunning = false;
  private isWaitingPrompt = false;
  private callbacks: ChatViewCallbacks;

  constructor(mountEl: HTMLElement, callbacks: ChatViewCallbacks) {
    this.callbacks = callbacks;
    this.sessions = this.loadSessions();
    if (this.sessions.length === 0) {
      this.sessions.push({
        id: `chat-${Date.now()}`,
        title: 'Nuova Chat',
        messages: [],
      });
    }

    const savedActive = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    this.activeSessionId =
      savedActive && this.sessions.some((s) => s.id === savedActive)
        ? savedActive
        : this.sessions[0].id;

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'chat-window-layout';

    // Sidebar
    const sidebarEl = document.createElement('aside');
    sidebarEl.className = 'chat-sidebar';

    const actionsEl = document.createElement('div');
    actionsEl.className = 'chat-sidebar__actions';

    const newChatBtn = document.createElement('button');
    newChatBtn.type = 'button';
    newChatBtn.className = 'chat-sidebar__btn';
    newChatBtn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg><span>Nuova Chat</span>';
    newChatBtn.addEventListener('click', () => this.createNewSession());

    actionsEl.appendChild(newChatBtn);

    const sectionLabel = document.createElement('div');
    sectionLabel.className = 'chat-sidebar__section-label';
    sectionLabel.textContent = 'Conversazioni';

    this.sessionsListEl = document.createElement('div');
    this.sessionsListEl.className = 'chat-sidebar__list';

    sidebarEl.append(actionsEl, sectionLabel, this.sessionsListEl);

    // Main chat area
    const mainEl = document.createElement('div');
    mainEl.className = 'chat-main';

    this.threadScrollEl = document.createElement('div');
    this.threadScrollEl.className = 'chat-thread';

    this.threadInnerEl = document.createElement('div');
    this.threadInnerEl.className = 'chat-thread__inner';
    this.threadScrollEl.appendChild(this.threadInnerEl);

    const composerWrap = document.createElement('div');
    composerWrap.className = 'chat-composer-wrap';

    const composer = document.createElement('div');
    composer.className = 'chat-composer';

    this.textareaEl = document.createElement('textarea');
    this.textareaEl.className = 'chat-composer__input';
    this.textareaEl.rows = 1;
    this.textareaEl.placeholder = 'Scrivi un prompt per eseguire il workflow...';
    this.textareaEl.addEventListener('input', () => this.autoResizeTextarea());
    this.textareaEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.handleSubmit();
      }
    });

    const footer = document.createElement('div');
    footer.className = 'chat-composer__footer';

    const footerLeft = document.createElement('div');
    footerLeft.className = 'chat-composer__left';

    this.modelPickerWrapEl = document.createElement('div');
    this.modelPickerWrapEl.className = 'chat-model-picker';
    this.modelPickerWrapEl.hidden = true;

    this.modelPickerBtnEl = document.createElement('button');
    this.modelPickerBtnEl.type = 'button';
    this.modelPickerBtnEl.className = 'chat-model-picker__btn';
    this.modelPickerBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.modelPickerMenuEl.hidden = !this.modelPickerMenuEl.hidden;
    });

    this.modelPickerMenuEl = document.createElement('div');
    this.modelPickerMenuEl.className = 'chat-model-picker__menu';
    this.modelPickerMenuEl.hidden = true;
    this.modelPickerMenuEl.addEventListener('pointerdown', (e) =>
      e.stopPropagation()
    );

    this.modelPickerWrapEl.append(this.modelPickerBtnEl, this.modelPickerMenuEl);

    document.addEventListener('pointerdown', (e) => {
      const target = e.target as Node | null;
      if (target && !this.modelPickerWrapEl.contains(target)) {
        this.modelPickerMenuEl.hidden = true;
      }
    });

    this.hintEl = document.createElement('span');
    this.hintEl.className = 'chat-composer__hint';
    this.hintEl.textContent = 'Invio per eseguire · Shift+Invio per andare a capo';

    footerLeft.append(this.modelPickerWrapEl, this.hintEl);

    const composerActions = document.createElement('div');
    composerActions.className = 'chat-composer__actions';

    this.sendBtnEl = document.createElement('button');
    this.sendBtnEl.type = 'button';
    this.sendBtnEl.className = 'chat-send-btn';
    this.sendBtnEl.title = 'Invia prompt';
    this.sendBtnEl.addEventListener('click', () => {
      if (this.isRunning && !this.isWaitingPrompt) {
        this.callbacks.onStopRun();
      } else {
        this.handleSubmit();
      }
    });

    composerActions.appendChild(this.sendBtnEl);
    footer.append(footerLeft, composerActions);
    composer.append(this.textareaEl, footer);
    composerWrap.appendChild(composer);

    mainEl.append(this.threadScrollEl, composerWrap);
    this.rootEl.append(sidebarEl, mainEl);
    mountEl.appendChild(this.rootEl);

    this.updateSendButtonIcon();
    this.renderSessions();
    this.renderMessages();
    this.textareaEl.focus();
  }

  public setModels(models: ChatModelOption[]): void {
    this.availableModels = models;
    if (models.length === 0) {
      this.selectedModelId = undefined;
      this.modelPickerWrapEl.hidden = true;
      this.modelPickerMenuEl.hidden = true;
      this.hintEl.hidden = false;
      return;
    }

    const allValidIds = new Set<string>();
    for (const m of models) {
      if (m.subModels && m.subModels.length > 0) {
        for (const s of m.subModels) allValidIds.add(s.id);
      } else {
        allValidIds.add(m.id);
      }
    }

    if (!this.selectedModelId || !allValidIds.has(this.selectedModelId)) {
      const first = models[0];
      this.selectedModelId =
        first.subModels && first.subModels.length > 0
          ? first.subModels[0].id
          : first.id;
    }

    this.modelPickerWrapEl.hidden = false;
    this.hintEl.hidden = true;
    this.renderModelPicker();
  }

  private resolveSelectedModel(): {
    parent: ChatModelOption;
    sub?: ChatSubModelOption;
    activeId: string;
  } | null {
    for (const m of this.availableModels) {
      if (m.subModels && m.subModels.length > 0) {
        const sub = m.subModels.find((s) => s.id === this.selectedModelId);
        if (sub) {
          return { parent: m, sub, activeId: sub.id };
        }
      } else if (m.id === this.selectedModelId) {
        return { parent: m, activeId: m.id };
      }
    }
    const first = this.availableModels[0];
    if (!first) return null;
    if (first.subModels && first.subModels.length > 0) {
      return {
        parent: first,
        sub: first.subModels[0],
        activeId: first.subModels[0].id,
      };
    }
    return { parent: first, activeId: first.id };
  }

  private renderModelPicker(): void {
    const resolved = this.resolveSelectedModel();
    if (!resolved) return;

    this.modelPickerBtnEl.innerHTML = `
      <span class="chat-model-picker__label"></span>
      <span class="chat-model-picker__sublabel"></span>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path d="M3 4.5 6 7.5l3-3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
    const labelEl = this.modelPickerBtnEl.querySelector('.chat-model-picker__label');
    const subLabelEl = this.modelPickerBtnEl.querySelector<HTMLElement>(
      '.chat-model-picker__sublabel'
    );
    if (labelEl) {
      labelEl.textContent = resolved.parent.name;
    }
    if (subLabelEl) {
      subLabelEl.textContent = resolved.sub?.name ?? '';
      subLabelEl.hidden = !resolved.sub;
    }

    this.modelPickerMenuEl.innerHTML = '';

    const listEl = document.createElement('div');
    listEl.className = 'chat-model-picker__list';

    const headerEl = document.createElement('div');
    headerEl.className = 'chat-model-picker__section';
    headerEl.textContent = 'Model';
    listEl.appendChild(headerEl);

    const submenuEl = document.createElement('div');
    submenuEl.className = 'chat-model-picker__submenu';
    submenuEl.hidden = true;

    let closeSubmenuTimer: number | null = null;
    const cancelSubmenuClose = (): void => {
      if (closeSubmenuTimer !== null) {
        window.clearTimeout(closeSubmenuTimer);
        closeSubmenuTimer = null;
      }
    };
    const scheduleSubmenuClose = (): void => {
      cancelSubmenuClose();
      closeSubmenuTimer = window.setTimeout(() => {
        submenuEl.hidden = true;
      }, 120);
    };

    submenuEl.addEventListener('mouseenter', cancelSubmenuClose);
    submenuEl.addEventListener('mouseleave', scheduleSubmenuClose);

    const openSubmenuFor = (
      model: ChatModelOption,
      anchorRow: HTMLElement
    ): void => {
      const subs = model.subModels ?? [];
      if (subs.length === 0) {
        submenuEl.hidden = true;
        return;
      }

      cancelSubmenuClose();
      submenuEl.innerHTML = '';

      const subHeader = document.createElement('div');
      subHeader.className = 'chat-model-picker__section';
      subHeader.textContent = model.name;
      submenuEl.appendChild(subHeader);

      for (const sub of subs) {
        const subBtn = document.createElement('button');
        subBtn.type = 'button';
        subBtn.className = 'chat-model-picker__subitem';
        const isSubSelected = sub.id === resolved.activeId;
        if (isSubSelected) {
          subBtn.classList.add('is-selected');
        }

        const subName = document.createElement('span');
        subName.textContent = sub.name;
        subBtn.appendChild(subName);

        if (isSubSelected) {
          const check = document.createElement('span');
          check.className = 'chat-model-picker__check';
          check.textContent = '✓';
          subBtn.appendChild(check);
        }

        subBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.selectedModelId = sub.id;
          this.modelPickerMenuEl.hidden = true;
          this.renderModelPicker();
        });
        submenuEl.appendChild(subBtn);
      }

      const menuRect = this.modelPickerMenuEl.getBoundingClientRect();
      const rowRect = anchorRow.getBoundingClientRect();
      submenuEl.style.top = `${Math.max(0, rowRect.top - menuRect.top)}px`;
      submenuEl.hidden = false;
    };

    for (const model of this.availableModels) {
      const subs = model.subModels ?? [];
      const hasSubs = subs.length > 0;
      const isSelected = model.id === resolved.parent.id;

      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'chat-model-picker__item';
      if (isSelected) {
        item.classList.add('is-selected');
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = 'chat-model-picker__item-name';
      nameSpan.textContent = model.name;
      item.appendChild(nameSpan);

      if (hasSubs) {
        const activeSub =
          subs.find((s) => s.id === resolved.activeId) ?? subs[0];
        const hintSpan = document.createElement('span');
        hintSpan.className = 'chat-model-picker__item-sub';
        hintSpan.textContent = activeSub?.name ?? '';
        item.appendChild(hintSpan);

        item.addEventListener('mouseenter', () => openSubmenuFor(model, item));
        item.addEventListener('mouseleave', scheduleSubmenuClose);
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          if (activeSub) {
            this.selectedModelId = activeSub.id;
            this.modelPickerMenuEl.hidden = true;
            this.renderModelPicker();
          }
        });
      } else {
        item.addEventListener('mouseenter', () => {
          submenuEl.hidden = true;
        });
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          this.selectedModelId = model.id;
          this.modelPickerMenuEl.hidden = true;
          this.renderModelPicker();
        });
      }

      listEl.appendChild(item);
    }

    this.modelPickerMenuEl.append(listEl, submenuEl);
  }

  public setRunning(running: boolean): void {
    this.isRunning = running;
    if (!running) {
      this.isWaitingPrompt = false;
      this.hintEl.textContent = 'Invio per eseguire · Shift+Invio per andare a capo';
    }
    this.updateSendButtonIcon();
  }

  public setWaitingForPrompt(waiting: boolean): void {
    this.isWaitingPrompt = waiting;
    this.hintEl.textContent = waiting
      ? 'In attesa del prompt per avviare il flusso...'
      : 'Invio per eseguire · Shift+Invio per andare a capo';
    if (waiting) {
      this.textareaEl.focus();
    }
    this.updateSendButtonIcon();
  }

  public updateRunStatus(statusText: string): void {
    const msg = this.getActiveAssistantMessage();
    if (!msg) return;
    msg.statusText = statusText;
    this.saveSessions();
    this.renderMessages();
  }

  public finishRunOutput(outputText: string): void {
    const msg = this.getActiveAssistantMessage();
    if (!msg) return;
    msg.content = outputText;
    msg.statusText = 'Completato';
    msg.state = 'done';
    this.activeAssistantMsgId = null;
    this.saveSessions();
    this.renderMessages();
  }

  public finishRunError(errorText: string): void {
    const msg = this.getActiveAssistantMessage();
    if (!msg) return;
    msg.content = errorText;
    msg.statusText = 'Errore';
    msg.state = 'error';
    this.activeAssistantMsgId = null;
    this.saveSessions();
    this.renderMessages();
  }

  private loadSessions(): ChatSession[] {
    try {
      const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (s): s is ChatSession =>
          Boolean(s && typeof s === 'object' && typeof (s as ChatSession).id === 'string')
      );
    } catch {
      return [];
    }
  }

  private saveSessions(): void {
    try {
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(this.sessions));
      localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, this.activeSessionId);
    } catch {
      // Ignore storage quota errors
    }
  }

  private getActiveSession(): ChatSession {
    return (
      this.sessions.find((s) => s.id === this.activeSessionId) ??
      this.sessions[0]
    );
  }

  private getActiveAssistantMessage(): ChatMessage | undefined {
    if (!this.activeAssistantMsgId) return undefined;
    return this.getActiveSession().messages.find(
      (m) => m.id === this.activeAssistantMsgId
    );
  }

  private createNewSession(): void {
    const session: ChatSession = {
      id: `chat-${Date.now()}`,
      title: 'Nuova Chat',
      messages: [],
    };
    this.sessions.unshift(session);
    this.activeSessionId = session.id;
    this.activeAssistantMsgId = null;
    this.saveSessions();
    this.renderSessions();
    this.renderMessages();
    this.textareaEl.focus();
  }

  private deleteSession(sessionId: string): void {
    const index = this.sessions.findIndex((s) => s.id === sessionId);
    if (index === -1) return;

    this.sessions.splice(index, 1);
    if (this.sessions.length === 0) {
      const fresh: ChatSession = {
        id: `chat-${Date.now()}`,
        title: 'Nuova Chat',
        messages: [],
      };
      this.sessions.push(fresh);
      this.activeSessionId = fresh.id;
      this.activeAssistantMsgId = null;
    } else if (this.activeSessionId === sessionId) {
      const nextIndex = Math.min(index, this.sessions.length - 1);
      this.activeSessionId = this.sessions[nextIndex].id;
      this.activeAssistantMsgId = null;
    }

    this.saveSessions();
    this.renderSessions();
    this.renderMessages();
  }

  private appendUserAndStartAssistant(promptText: string): void {
    const session = this.getActiveSession();
    if (session.messages.length === 0) {
      const cleanTitle = promptText.trim().replace(/\s+/g, ' ');
      session.title =
        cleanTitle.length > 32 ? `${cleanTitle.slice(0, 32)}…` : cleanTitle || 'Nuova Chat';
    }

    session.messages.push({
      id: `msg-u-${Date.now()}`,
      role: 'user',
      content: promptText,
    });

    const assistantId = `msg-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.activeAssistantMsgId = assistantId;
    session.messages.push({
      id: assistantId,
      role: 'assistant',
      content: '',
      statusText: 'Avvio esecuzione workflow...',
      state: 'running',
    });

    this.saveSessions();
    this.renderSessions();
    this.renderMessages();
  }

  private handleSubmit(): void {
    const text = this.textareaEl.value.trim();
    if (!text) return;
    if (this.isRunning && !this.isWaitingPrompt) return;

    this.textareaEl.value = '';
    this.autoResizeTextarea();
    this.isWaitingPrompt = false;
    this.hintEl.textContent = 'Invio per eseguire · Shift+Invio per andare a capo';

    this.appendUserAndStartAssistant(text);
    this.callbacks.onStartRunWithPrompt(text, this.selectedModelId);
    this.updateSendButtonIcon();
  }

  private autoResizeTextarea(): void {
    this.textareaEl.style.height = 'auto';
    this.textareaEl.style.height = `${Math.min(this.textareaEl.scrollHeight, 180)}px`;
  }

  private updateSendButtonIcon(): void {
    if (this.isRunning && !this.isWaitingPrompt) {
      this.sendBtnEl.classList.add('is-stop');
      this.sendBtnEl.title = 'Interrompi esecuzione';
      this.sendBtnEl.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5"/></svg>';
    } else {
      this.sendBtnEl.classList.remove('is-stop');
      this.sendBtnEl.title = 'Invia prompt';
      this.sendBtnEl.innerHTML =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
    }
  }

  private renderSessions(): void {
    this.sessionsListEl.innerHTML = '';
    for (const session of this.sessions) {
      const row = document.createElement('div');
      row.className = 'chat-session-row';
      if (session.id === this.activeSessionId) {
        row.classList.add('is-active');
      }

      const title = document.createElement('span');
      title.className = 'chat-session-row__title';
      title.textContent = session.title;

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'chat-session-row__delete';
      deleteBtn.title = 'Elimina chat';
      deleteBtn.setAttribute('aria-label', 'Elimina chat');
      deleteBtn.innerHTML =
        '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.deleteSession(session.id);
      });

      row.append(title, deleteBtn);
      row.addEventListener('click', () => {
        this.activeSessionId = session.id;
        this.saveSessions();
        this.renderSessions();
        this.renderMessages();
      });

      this.sessionsListEl.appendChild(row);
    }
  }

  private renderMessages(): void {
    this.threadInnerEl.innerHTML = '';
    const session = this.getActiveSession();

    if (session.messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'chat-empty';
      empty.innerHTML = `
        <h2 class="chat-empty__title">Come posso aiutarti oggi?</h2>
      `;
      this.threadInnerEl.appendChild(empty);
      return;
    }

    for (const msg of session.messages) {
      const wrap = document.createElement('div');
      wrap.className = `chat-msg chat-msg--${msg.role}`;

      if (msg.role === 'user') {
        const bubble = document.createElement('div');
        bubble.className = 'chat-msg__bubble--user';
        bubble.textContent = msg.content;
        wrap.appendChild(bubble);
      } else {
        const card = document.createElement('div');
        card.className = 'chat-msg__card';

        const parsedOutput =
          msg.content && msg.state !== 'error'
            ? splitThinkingOutput(msg.content)
            : { answer: msg.content, thinking: '' };
        const visibleAnswer = parsedOutput.answer || parsedOutput.thinking;

        const showStatus = msg.state !== 'done';
        const showCopy = Boolean(visibleAnswer && msg.state !== 'error');

        const createCopyBtn = (floating: boolean): HTMLButtonElement => {
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = floating
            ? 'chat-msg__copy-btn is-floating'
            : 'chat-msg__copy-btn';
          copyBtn.textContent = 'Copia';
          copyBtn.addEventListener('click', () => {
            void navigator.clipboard?.writeText(visibleAnswer);
            copyBtn.textContent = 'Copiato!';
            window.setTimeout(() => {
              copyBtn.textContent = 'Copia';
            }, 1400);
          });
          return copyBtn;
        };

        if (showStatus) {
          const headerRow = document.createElement('div');
          headerRow.className = 'chat-msg__header';

          const statusRow = document.createElement('div');
          statusRow.className = 'chat-msg__status';

          const dot = document.createElement('span');
          dot.className = `chat-msg__dot is-${msg.state ?? 'running'}`;

          const label = document.createElement('span');
          label.textContent = msg.statusText ?? '';

          statusRow.append(dot, label);
          headerRow.appendChild(statusRow);

          if (showCopy) {
            headerRow.appendChild(createCopyBtn(false));
          }

          card.appendChild(headerRow);
        } else if (showCopy) {
          card.classList.add('has-floating-copy');
          card.appendChild(createCopyBtn(true));
        }

        if (msg.content) {
          const outEl = document.createElement('div');
          outEl.className = 'chat-msg__output';
          if (msg.state === 'error') {
            outEl.classList.add('is-error');
            outEl.textContent = msg.content;
          } else {
            const trimmed = visibleAnswer.trim();
            if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
              try {
                const formatted = JSON.stringify(JSON.parse(trimmed), null, 2);
                outEl.classList.add('is-json');
                outEl.textContent = formatted;
              } catch {
                outEl.textContent = visibleAnswer;
              }
            } else {
              outEl.textContent = visibleAnswer;
            }
          }
          card.appendChild(outEl);

          if (parsedOutput.thinking && parsedOutput.answer) {
            const thinkingDetails = document.createElement('details');
            thinkingDetails.className = 'chat-msg__thinking';

            const summary = document.createElement('summary');
            summary.className = 'chat-msg__thinking-toggle';
            summary.innerHTML = `
              <svg class="chat-msg__thinking-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <path d="M4.5 3 7.5 6l-3 3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <span>Pensiero</span>
            `;

            const thinkingBody = document.createElement('div');
            thinkingBody.className = 'chat-msg__thinking-body';
            thinkingBody.textContent = parsedOutput.thinking;

            thinkingDetails.append(summary, thinkingBody);
            card.appendChild(thinkingDetails);
          }
        }

        wrap.appendChild(card);
      }

      this.threadInnerEl.appendChild(wrap);
    }

    this.threadScrollEl.scrollTop = this.threadScrollEl.scrollHeight;
  }
}
