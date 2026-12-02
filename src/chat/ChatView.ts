export interface ChatStepItem {
  label: string;
  state: 'running' | 'done';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  statusText?: string;
  state?: 'running' | 'done' | 'error';
  createdAt?: number;
  startedAt?: number;
  durationMs?: number;
  steps?: ChatStepItem[];
  liveThinking?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  projectPath?: string;
  updatedAt?: number;
  pinned?: boolean;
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
  onPickProjectPath?: () => void;
}

const SESSIONS_STORAGE_KEY = 'nativagent.chat.sessions';
const ACTIVE_SESSION_STORAGE_KEY = 'nativagent.chat.activeId';

function formatPublishedDate(timestamp?: number): string {
  if (!timestamp) return '';
  try {
    return new Intl.DateTimeFormat('it-IT', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

function formatDuration(ms?: number): string {
  if (ms === undefined || ms < 0) return '';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 1) return '< 1s';
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatRelativeAge(timestamp?: number): string {
  if (!timestamp) return '';
  const diffMs = Math.max(0, Date.now() - timestamp);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function getProjectGroupInfo(projectPath?: string): {
  key: string;
  label: string;
  path: string;
} {
  const trimmed = projectPath?.trim() ?? '';
  if (!trimmed) {
    return { key: '__noproject__', label: 'noproject', path: '' };
  }
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  const label = parts[parts.length - 1] ?? trimmed;
  return { key: trimmed, label, path: trimmed };
}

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
  private composerContextEl: HTMLElement;
  private projectPathBtnEl: HTMLButtonElement;
  private projectPathLabelEl: HTMLElement;
  private modelPickerWrapEl: HTMLElement;
  private modelPickerBtnEl: HTMLButtonElement;
  private modelPickerMenuEl: HTMLElement;

  private sessions: ChatSession[] = [];
  private activeSessionId: string;
  private activeAssistantMsgId: string | null = null;
  private liveTimerInterval: number | null = null;
  private availableModels: ChatModelOption[] = [];
  private selectedModelId: string | undefined = undefined;
  private currentProjectPathEnabled = false;
  private currentProjectPath = '';
  private collapsedGroups = new Set<string>();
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

    this.composerContextEl = document.createElement('div');
    this.composerContextEl.className = 'chat-composer__context';
    this.composerContextEl.hidden = true;

    this.projectPathBtnEl = document.createElement('button');
    this.projectPathBtnEl.type = 'button';
    this.projectPathBtnEl.className = 'chat-composer__context-btn';
    this.projectPathBtnEl.title = 'Seleziona cartella o file';
    this.projectPathBtnEl.innerHTML = `
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5H12.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"/>
      </svg>
    `;

    this.projectPathLabelEl = document.createElement('span');
    this.projectPathLabelEl.textContent = 'Scegli progetto...';
    this.projectPathBtnEl.appendChild(this.projectPathLabelEl);
    this.projectPathBtnEl.addEventListener('click', () => {
      this.callbacks.onPickProjectPath?.();
    });
    this.composerContextEl.appendChild(this.projectPathBtnEl);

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
    composer.append(this.composerContextEl, this.textareaEl, footer);
    composerWrap.appendChild(composer);

    mainEl.append(this.threadScrollEl, composerWrap);
    this.rootEl.append(sidebarEl, mainEl);
    mountEl.appendChild(this.rootEl);

    const toggleSidebarBtn = document.getElementById('btn-toggle-sidebar');
    toggleSidebarBtn?.addEventListener('click', () => {
      this.rootEl.classList.toggle('is-sidebar-collapsed');
    });

    this.updateSendButtonIcon();
    this.renderSessions();
    this.renderMessages();
    this.textareaEl.focus();
  }

  public setProjectPath(enabled: boolean, path: string): void {
    this.currentProjectPathEnabled = enabled;
    this.currentProjectPath = path;
    this.composerContextEl.hidden = !enabled;
    const trimmed = path.trim();

    const active = this.getActiveSession();
    if (active && active.messages.length === 0) {
      active.projectPath = enabled && trimmed ? trimmed : undefined;
      this.saveSessions();
      this.renderSessions();
    }

    if (!trimmed) {
      this.projectPathLabelEl.textContent = 'Scegli progetto...';
      this.projectPathBtnEl.title = 'Seleziona cartella o file';
      return;
    }
    const parts = trimmed.split(/[\\/]+/).filter(Boolean);
    const folderName = parts[parts.length - 1] ?? trimmed;
    this.projectPathLabelEl.textContent = folderName;
    this.projectPathBtnEl.title = trimmed;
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
      this.stopLiveTimer();
      this.hintEl.textContent = 'Invio per eseguire · Shift+Invio per andare a capo';
    } else {
      this.startLiveTimer();
    }
    this.updateSendButtonIcon();
  }

  private startLiveTimer(): void {
    if (this.liveTimerInterval !== null) return;
    this.liveTimerInterval = window.setInterval(() => {
      const msg = this.getActiveAssistantMessage();
      if (!msg || !msg.startedAt) return;
      const timerEl = this.threadInnerEl.querySelector<HTMLElement>(
        `[data-live-timer-id="${msg.id}"]`
      );
      if (timerEl) {
        timerEl.textContent = formatDuration(Math.max(0, Date.now() - msg.startedAt));
      }
    }, 500);
  }

  private stopLiveTimer(): void {
    if (this.liveTimerInterval !== null) {
      window.clearInterval(this.liveTimerInterval);
      this.liveTimerInterval = null;
    }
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

  public updateRunStatus(statusText: string, nodeTitle?: string): void {
    const msg = this.getActiveAssistantMessage();
    if (!msg) return;
    msg.statusText = statusText;
    if (nodeTitle) {
      const steps = (msg.steps ??= []);
      for (const s of steps) {
        s.state = 'done';
      }
      steps.push({ label: nodeTitle, state: 'running' });
    }
    this.saveSessions();
    this.renderMessages();
  }

  public updateLiveStream(thinking: string, response: string): void {
    const msg = this.getActiveAssistantMessage();
    if (!msg) return;
    const parsed = response ? splitThinkingOutput(response) : { answer: '', thinking: '' };
    const nextThinking = thinking.trim() || parsed.thinking;
    msg.liveThinking = nextThinking;

    const thinkingEl = this.threadInnerEl.querySelector<HTMLElement>(
      `[data-live-thinking-id="${msg.id}"]`
    );
    if (thinkingEl) {
      thinkingEl.textContent = nextThinking;
      thinkingEl.hidden = !nextThinking;
      this.threadScrollEl.scrollTop = this.threadScrollEl.scrollHeight;
    } else if (nextThinking) {
      this.renderMessages();
    }
  }

  public finishRunOutput(outputText: string): void {
    const msg = this.getActiveAssistantMessage();
    if (!msg) return;
    const now = Date.now();
    msg.content = outputText;
    msg.statusText = 'Completato';
    msg.state = 'done';
    msg.createdAt = now;
    msg.durationMs = msg.startedAt ? Math.max(0, now - msg.startedAt) : undefined;
    for (const s of msg.steps ?? []) {
      s.state = 'done';
    }
    this.stopLiveTimer();
    this.activeAssistantMsgId = null;
    this.saveSessions();
    this.renderMessages();
  }

  public finishRunError(errorText: string): void {
    const msg = this.getActiveAssistantMessage();
    if (!msg) return;
    const now = Date.now();
    msg.content = errorText;
    msg.statusText = 'Errore';
    msg.state = 'error';
    msg.createdAt = now;
    msg.durationMs = msg.startedAt ? Math.max(0, now - msg.startedAt) : undefined;
    for (const s of msg.steps ?? []) {
      s.state = 'done';
    }
    this.stopLiveTimer();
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

  private createNewSession(explicitProjectPath?: string): void {
    const resolvedPath =
      explicitProjectPath !== undefined
        ? explicitProjectPath.trim() || undefined
        : this.currentProjectPathEnabled && this.currentProjectPath.trim()
          ? this.currentProjectPath.trim()
          : undefined;
    const now = Date.now();
    const session: ChatSession = {
      id: `chat-${now}`,
      title: 'Nuova Chat',
      messages: [],
      projectPath: resolvedPath,
      updatedAt: now,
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
    const now = Date.now();
    session.updatedAt = now;
    if (session.messages.length === 0) {
      const cleanTitle = promptText.trim().replace(/\s+/g, ' ');
      session.title =
        cleanTitle.length > 32 ? `${cleanTitle.slice(0, 32)}…` : cleanTitle || 'Nuova Chat';
      session.projectPath =
        this.currentProjectPathEnabled && this.currentProjectPath.trim()
          ? this.currentProjectPath.trim()
          : session.projectPath;
    }
    session.messages.push({
      id: `msg-u-${now}`,
      role: 'user',
      content: promptText,
      createdAt: now,
    });

    const assistantId = `msg-a-${now}-${Math.random().toString(36).slice(2, 6)}`;
    this.activeAssistantMsgId = assistantId;
    session.messages.push({
      id: assistantId,
      role: 'assistant',
      content: '',
      statusText: 'Avvio esecuzione workflow...',
      state: 'running',
      createdAt: now,
      startedAt: now,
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
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
    }
  }

  private renderSessions(): void {
    this.sessionsListEl.innerHTML = '';

    const groups = new Map<
      string,
      { label: string; path: string; sessions: ChatSession[] }
    >();

    for (const session of this.sessions) {
      const info = getProjectGroupInfo(session.projectPath);
      let group = groups.get(info.key);
      if (!group) {
        group = { label: info.label, path: info.path, sessions: [] };
        groups.set(info.key, group);
      }
      group.sessions.push(session);
    }

    const sortedGroups = Array.from(groups.entries()).sort(([keyA], [keyB]) => {
      if (keyA === '__noproject__') return 1;
      if (keyB === '__noproject__') return -1;
      return 0;
    });

    for (const [groupKey, group] of sortedGroups) {
      const groupEl = document.createElement('div');
      groupEl.className = 'chat-project-group';

      const headerEl = document.createElement('div');
      headerEl.className = 'chat-project-group__header';
      if (group.path) {
        headerEl.title = group.path;
      }

      const headerLeft = document.createElement('button');
      headerLeft.type = 'button';
      headerLeft.className = 'chat-project-group__toggle';
      headerLeft.innerHTML = `
        <svg class="chat-project-group__icon" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5H12.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"/>
        </svg>
        <span class="chat-project-group__name"></span>
      `;
      const nameSpan = headerLeft.querySelector('.chat-project-group__name');
      if (nameSpan) nameSpan.textContent = group.label;

      headerLeft.addEventListener('click', () => {
        if (this.collapsedGroups.has(groupKey)) {
          this.collapsedGroups.delete(groupKey);
        } else {
          this.collapsedGroups.add(groupKey);
        }
        this.renderSessions();
      });

      const addInGroupBtn = document.createElement('button');
      addInGroupBtn.type = 'button';
      addInGroupBtn.className = 'chat-project-group__add';
      addInGroupBtn.title = `Nuova chat in ${group.label}`;
      addInGroupBtn.setAttribute('aria-label', `Nuova chat in ${group.label}`);
      addInGroupBtn.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>';
      addInGroupBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.collapsedGroups.delete(groupKey);
        this.createNewSession(group.path);
      });

      headerEl.append(headerLeft, addInGroupBtn);
      groupEl.appendChild(headerEl);

      const listEl = document.createElement('div');
      listEl.className = 'chat-project-group__list';
      listEl.hidden = this.collapsedGroups.has(groupKey);

      const sortedSessions = [...group.sessions].sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) {
          return a.pinned ? -1 : 1;
        }
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      });

      for (const session of sortedSessions) {
        const row = document.createElement('div');
        row.className = 'chat-session-row';
        if (session.id === this.activeSessionId) {
          row.classList.add('is-active');
        }
        if (session.pinned) {
          row.classList.add('is-pinned');
        }

        const title = document.createElement('span');
        title.className = 'chat-session-row__title';
        title.textContent = session.title;

        const ageText = formatRelativeAge(session.updatedAt);
        const metaEl = document.createElement('span');
        metaEl.className = 'chat-session-row__meta';
        metaEl.textContent = ageText;

        const actionsEl = document.createElement('div');
        actionsEl.className = 'chat-session-row__actions';

        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'chat-session-row__action-btn';
        if (session.pinned) pinBtn.classList.add('is-pinned');
        pinBtn.title = session.pinned ? 'Rimuovi fissaggio' : 'Fissa in alto';
        pinBtn.setAttribute('aria-label', pinBtn.title);
        pinBtn.innerHTML =
          '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5 13.5 6.5l-2 1-2.5 2.5.5 2.5-1.5 1.5-2.5-2.5-3 3-.5-.5 3-3L2.5 8 4 6.5l2.5.5L9 4.5l.5-2Z"/></svg>';
        pinBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          session.pinned = !session.pinned;
          this.saveSessions();
          this.renderSessions();
        });

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'chat-session-row__action-btn is-delete';
        deleteBtn.title = 'Elimina chat';
        deleteBtn.setAttribute('aria-label', 'Elimina chat');
        deleteBtn.innerHTML =
          '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4h11M6 4V2.5h4V4M4.5 4l.6 9a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-9"/></svg>';
        deleteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.deleteSession(session.id);
        });

        actionsEl.append(pinBtn, deleteBtn);
        row.append(title, metaEl, actionsEl);
        row.addEventListener('click', () => {
          this.activeSessionId = session.id;
          this.saveSessions();
          this.renderSessions();
          this.renderMessages();
        });

        listEl.appendChild(row);
      }

      groupEl.appendChild(listEl);
      this.sessionsListEl.appendChild(groupEl);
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

        const copyIconSvg =
          '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M3.5 10.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5"/></svg>';
        const checkIconSvg =
          '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>';

        if (showStatus) {
          const progressDetails = document.createElement('details');
          progressDetails.className = 'chat-msg__progress';
          progressDetails.open = true;

          const summary = document.createElement('summary');
          summary.className = 'chat-msg__progress-summary';

          const statusLeft = document.createElement('span');
          statusLeft.className = 'chat-msg__status';

          const dot = document.createElement('span');
          dot.className = `chat-msg__dot is-${msg.state ?? 'running'}`;

          const label = document.createElement('span');
          label.className = 'chat-msg__status-label';
          label.textContent = msg.statusText ?? '';

          statusLeft.append(dot, label);

          const statusRight = document.createElement('span');
          statusRight.className = 'chat-msg__progress-right';

          const timerSpan = document.createElement('span');
          timerSpan.className = 'chat-msg__live-timer';
          timerSpan.dataset.liveTimerId = msg.id;
          timerSpan.textContent = msg.startedAt
            ? formatDuration(Math.max(0, Date.now() - msg.startedAt))
            : '0s';

          statusRight.innerHTML =
            '<svg class="chat-msg__progress-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M4.5 3 7.5 6l-3 3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          statusRight.prepend(timerSpan);

          summary.append(statusLeft, statusRight);
          progressDetails.appendChild(summary);

          const progressBody = document.createElement('div');
          progressBody.className = 'chat-msg__progress-body';

          if (msg.steps && msg.steps.length > 0) {
            const stepsList = document.createElement('div');
            stepsList.className = 'chat-msg__steps';
            for (const step of msg.steps) {
              const stepRow = document.createElement('div');
              stepRow.className = `chat-msg__step is-${step.state}`;
              const stepIcon = document.createElement('span');
              stepIcon.className = 'chat-msg__step-icon';
              stepIcon.textContent = step.state === 'done' ? '✓' : '●';
              const stepLabel = document.createElement('span');
              stepLabel.textContent = step.label;
              stepRow.append(stepIcon, stepLabel);
              stepsList.appendChild(stepRow);
            }
            progressBody.appendChild(stepsList);
          }

          const liveThinkEl = document.createElement('div');
          liveThinkEl.className = 'chat-msg__live-thinking';
          liveThinkEl.dataset.liveThinkingId = msg.id;
          const liveThinkText = msg.liveThinking?.trim() ?? '';
          liveThinkEl.textContent = liveThinkText;
          liveThinkEl.hidden = !liveThinkText;
          progressBody.appendChild(liveThinkEl);

          progressDetails.appendChild(progressBody);
          card.appendChild(progressDetails);
        } else {
          const durationLabel = formatDuration(msg.durationMs);
          if (durationLabel) {
            const durationEl = document.createElement('div');
            durationEl.className = 'chat-msg__duration';
            durationEl.textContent = `Worked for ${durationLabel}`;
            card.appendChild(durationEl);
          }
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
            summary.textContent = 'Thinking';

            const thinkingBody = document.createElement('div');
            thinkingBody.className = 'chat-msg__thinking-body';
            thinkingBody.textContent = parsedOutput.thinking;

            thinkingDetails.append(summary, thinkingBody);
            card.appendChild(thinkingDetails);
          }
        }

        const publishedLabel = formatPublishedDate(msg.createdAt);
        if (msg.state !== 'running' && (showCopy || publishedLabel)) {
          const footerRow = document.createElement('div');
          footerRow.className = 'chat-msg__footer';

          if (showCopy) {
            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'chat-msg__copy-btn';
            copyBtn.title = 'Copia risposta';
            copyBtn.setAttribute('aria-label', 'Copia risposta');
            copyBtn.innerHTML = copyIconSvg;
            copyBtn.addEventListener('click', () => {
              void navigator.clipboard?.writeText(visibleAnswer);
              copyBtn.innerHTML = checkIconSvg;
              copyBtn.classList.add('is-copied');
              window.setTimeout(() => {
                copyBtn.innerHTML = copyIconSvg;
                copyBtn.classList.remove('is-copied');
              }, 1400);
            });
            footerRow.appendChild(copyBtn);
          }

          if (publishedLabel) {
            const dateEl = document.createElement('span');
            dateEl.className = 'chat-msg__timestamp';
            dateEl.textContent = publishedLabel;
            footerRow.appendChild(dateEl);
          }

          card.appendChild(footerRow);
        }

        wrap.appendChild(card);
      }

      this.threadInnerEl.appendChild(wrap);
    }

    this.threadScrollEl.scrollTop = this.threadScrollEl.scrollHeight;
  }
}
