import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import fallbackCatalog from '../../local-models.json';
import type { FlowNodeData } from './types';

const GITHUB_MODELS_URL =
  'https://raw.githubusercontent.com/christianvanin/NativAgent/main/local-models.json';
const CUSTOM_MODELS_STORAGE_KEY = 'nativagent.localAi.customModels';

export interface CatalogModelEntry {
  name: string;
  url: string;
  description?: string;
  custom?: boolean;
}

interface CatalogJson {
  models?: CatalogModelEntry[];
}

interface InstallProgressPayload {
  nodeId: string;
  modelName: string;
  status: string;
  completed: number;
  total: number;
  percent: number;
  done: boolean;
  error?: string | null;
}

interface InstallResult {
  modelName: string;
  installed: boolean;
}

interface HfQuantOption {
  quant: string;
  modelRef: string;
  fileName: string;
  sizeBytes?: number;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = Math.round(bytes / (1024 * 1024));
  return `${mb} MB`;
}

function extractOwnerRepo(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('hf.co/')) {
    const parts = trimmed.slice('hf.co/'.length).split('/').filter(Boolean);
    if (parts.length >= 2) {
      const repo = parts[1].split(':')[0];
      return `${parts[0]}/${repo}`.toLowerCase();
    }
    return null;
  }
  const clean = trimmed
    .replace(/^https?:\/\/(www\.)?huggingface\.co\//i, '')
    .split(/[?#]/)[0];
  if (clean === trimmed && !/^huggingface\.co\//i.test(trimmed)) {
    return null;
  }
  const parts = clean.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`.toLowerCase();
  }
  return null;
}

function loadCustomModels(): CatalogModelEntry[] {
  try {
    const raw = localStorage.getItem(CUSTOM_MODELS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is CatalogModelEntry =>
          Boolean(m && typeof m === 'object' && typeof (m as CatalogModelEntry).url === 'string')
      )
      .map((m) => ({ ...m, custom: true }));
  } catch {
    return [];
  }
}

function saveCustomModels(models: CatalogModelEntry[]): void {
  try {
    const sanitized = models.map(({ name, url, description }) => ({
      name,
      url,
      description,
    }));
    localStorage.setItem(CUSTOM_MODELS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Floating side panel for choosing, installing, and adding local Hugging Face AI models.
 */
export class LocalAiPanel {
  private panelEl: HTMLElement;
  private listEl: HTMLElement;
  private statusBannerEl: HTMLElement;
  private progressWrapEl: HTMLElement;
  private progressFillEl: HTMLElement;
  private customInputEl: HTMLInputElement;
  private customErrorEl: HTMLElement;
  private quantMenuEl: HTMLElement;

  private activeNode: FlowNodeData | null = null;
  private remoteModels: CatalogModelEntry[] = [];
  private installedTags: string[] = [];
  private installingUrl: string | null = null;
  private getProjectId: () => string;
  private onModelChange: (nodeId: string) => void;
  private onCloseCallback: (nodeId: string | null) => void;

  constructor(
    workspace: HTMLElement,
    getProjectId: () => string,
    onModelChange: (nodeId: string) => void,
    onClose: (nodeId: string | null) => void
  ) {
    this.getProjectId = getProjectId;
    this.onModelChange = onModelChange;
    this.onCloseCallback = onClose;
    this.remoteModels = ((fallbackCatalog as CatalogJson).models ?? []).filter(
      (m) => Boolean(m?.url)
    );
    void this.refreshInstalledOnly();

    this.panelEl = document.createElement('aside');
    this.panelEl.className = 'code-editor-panel local-ai-panel';
    this.panelEl.setAttribute('aria-label', 'Modelli AI Locale');

    this.statusBannerEl = document.createElement('div');
    this.statusBannerEl.className = 'local-ai-panel__status';
    this.statusBannerEl.hidden = true;

    this.progressWrapEl = document.createElement('div');
    this.progressWrapEl.className = 'local-ai-progress local-ai-panel__progress';
    this.progressWrapEl.hidden = true;
    this.progressFillEl = document.createElement('div');
    this.progressFillEl.className = 'local-ai-progress__fill';
    this.progressWrapEl.appendChild(this.progressFillEl);

    this.listEl = document.createElement('div');
    this.listEl.className = 'local-ai-panel__list';
    this.listEl.addEventListener('wheel', (e) => e.stopPropagation());

    const addSection = document.createElement('div');
    addSection.className = 'local-ai-panel__add';

    const addTitle = document.createElement('div');
    addTitle.className = 'local-ai-panel__add-title';
    addTitle.textContent = 'Aggiungi modello da Hugging Face';

    const addRow = document.createElement('div');
    addRow.className = 'local-ai-input-row';

    this.customInputEl = document.createElement('input');
    this.customInputEl.type = 'text';
    this.customInputEl.className = 'local-ai-url-input';
    this.customInputEl.placeholder = 'https://huggingface.co/utente/modello-GGUF';
    this.customInputEl.spellcheck = false;
    this.customInputEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.handleAddCustomModel();
      }
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'local-ai-install-btn';
    addBtn.textContent = 'Aggiungi';
    addBtn.addEventListener('click', () => this.handleAddCustomModel());

    this.customErrorEl = document.createElement('div');
    this.customErrorEl.className = 'local-ai-panel__add-error';
    this.customErrorEl.hidden = true;

    addRow.append(this.customInputEl, addBtn);
    addSection.append(addTitle, addRow, this.customErrorEl);

    this.panelEl.append(
      this.statusBannerEl,
      this.progressWrapEl,
      this.listEl,
      addSection
    );
    this.panelEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.quantMenuEl = document.createElement('div');
    this.quantMenuEl.className = 'local-ai-quant-menu';
    this.quantMenuEl.setAttribute('role', 'menu');
    this.quantMenuEl.hidden = true;
    this.quantMenuEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.quantMenuEl.addEventListener('wheel', (e) => e.stopPropagation());
    document.body.appendChild(this.quantMenuEl);

    document.addEventListener(
      'pointerdown',
      (e) => {
        const target = e.target as HTMLElement | null;
        if (target && !this.quantMenuEl.contains(target)) {
          this.hideQuantMenu();
        }
        if (!this.isOpen()) return;
        if (!target) return;
        if (
          this.panelEl.contains(target) ||
          this.quantMenuEl.contains(target) ||
          target.closest('.flow-node')
        ) {
          return;
        }
        this.close();
      },
      true
    );
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!this.quantMenuEl.hidden) {
          this.hideQuantMenu();
          return;
        }
        if (this.isOpen()) {
          this.close();
        }
      }
    });
    workspace.appendChild(this.panelEl);
  }

  public open(nodeData: FlowNodeData): void {
    this.activeNode = nodeData;
    this.panelEl.classList.add('is-open');
    this.renderList();
    void this.refreshCatalogAndInstalled();
  }

  public close(): void {
    this.hideQuantMenu();
    const prevId = this.activeNode?.id ?? null;
    this.activeNode = null;
    this.panelEl.classList.remove('is-open');
    this.onCloseCallback(prevId);
  }

  public isOpen(): boolean {
    return this.panelEl.classList.contains('is-open');
  }

  public getActiveNodeId(): string | null {
    return this.activeNode?.id ?? null;
  }

  private setBanner(
    state: 'info' | 'installing' | 'ready' | 'error' | null,
    text = '',
    percent = 0
  ): void {
    if (!state || state === 'ready') {
      this.statusBannerEl.hidden = true;
      this.progressWrapEl.hidden = true;
      return;
    }
    if (state === 'error') {
      this.statusBannerEl.hidden = false;
      this.statusBannerEl.dataset.state = 'error';
      this.statusBannerEl.textContent = text;
      this.progressWrapEl.hidden = true;
      return;
    }
    this.statusBannerEl.hidden = true;
    this.progressWrapEl.hidden = state !== 'installing';
    this.progressFillEl.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  }

  private async refreshInstalledOnly(): Promise<void> {
    try {
      const projectId = this.getProjectId();
      const installed = await invoke<string[]>('list_local_models', {
        projectId,
      }).catch(() => [] as string[]);
      this.installedTags = installed;
      if (this.isOpen()) {
        this.renderList();
      }
    } catch {
      // Ignore pre-fetch errors
    }
  }

  private async refreshCatalogAndInstalled(): Promise<void> {
    void this.refreshInstalledOnly();
    try {
      const remote = await this.fetchGithubCatalog();
      this.remoteModels = remote;
      if (this.isOpen()) {
        this.renderList();
      }
    } catch {
      // Fallback catalog already loaded
    }
  }

  private async fetchGithubCatalog(): Promise<CatalogModelEntry[]> {
    try {
      const resp = await fetch(`${GITHUB_MODELS_URL}?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (resp.ok) {
        const json = (await resp.json()) as CatalogJson;
        if (Array.isArray(json.models) && json.models.length > 0) {
          return json.models.filter((m) => Boolean(m?.url));
        }
      }
    } catch {
      // Fallback to bundled catalog when offline
    }
    const local = (fallbackCatalog as CatalogJson).models ?? [];
    return local.filter((m) => Boolean(m?.url));
  }

  private findInstalledTagForUrl(url: string): string | null {
    const slug = extractOwnerRepo(url);
    if (!slug) return null;
    const prefix = `hf.co/${slug}`;
    return (
      this.installedTags.find((tag) => {
        const lower = tag.toLowerCase();
        return lower === prefix || lower.startsWith(`${prefix}:`);
      }) ?? null
    );
  }

  private handleAddCustomModel(): void {
    const rawUrl = this.customInputEl.value.trim();
    const slug = extractOwnerRepo(rawUrl);
    if (!slug) {
      this.customErrorEl.hidden = false;
      this.customErrorEl.textContent =
        'Inserisci un link Hugging Face valido (es. https://huggingface.co/utente/modello-GGUF).';
      return;
    }

    this.customErrorEl.hidden = true;
    const existing = loadCustomModels();
    if (!existing.some((m) => extractOwnerRepo(m.url) === slug)) {
      const displayName = slug.split('/')[1] ?? slug;
      existing.push({
        name: displayName,
        url: rawUrl,
        description: 'Modello personale da Hugging Face',
        custom: true,
      });
      saveCustomModels(existing);
    }

    this.customInputEl.value = '';
    this.renderList();
  }

  private async syncThinkingVariable(
    targetNode: FlowNodeData,
    modelName: string
  ): Promise<void> {
    const supportsThinking = await invoke<boolean>('check_model_thinking_support', {
      modelName,
      projectId: this.getProjectId(),
    }).catch(() => false);

    targetNode.attachedVariables ??= [];
    const existingIndex = targetNode.attachedVariables.findIndex(
      (v) => v.id === 'var-thinking' || v.name === 'thinking'
    );

    if (supportsThinking) {
      if (existingIndex === -1) {
        targetNode.attachedVariables.push({
          id: 'var-thinking',
          name: 'thinking',
          scope: 'local',
          mutability: 'dynamic',
          value: 'false',
        });
      }
    } else if (existingIndex !== -1) {
      targetNode.attachedVariables.splice(existingIndex, 1);
    }
  }

  private async installAndSelectModel(
    entry: CatalogModelEntry,
    hfUrlOverride?: string
  ): Promise<void> {
    if (!this.activeNode || this.installingUrl) return;
    const targetNode = this.activeNode;
    const pullTarget = hfUrlOverride ?? entry.url;

    this.installingUrl = entry.url;
    this.renderList();
    this.setBanner('installing', `Preparazione ${entry.name}...`, 0);

    const unlistenSetup = await listen<{ state: string; message: string }>(
      'ollama-setup-status',
      (event) => {
        const { state, message } = event.payload;
        if (state === 'checking' || state === 'ready') return;
        const match = message.match(/\((\d+)%\)/);
        const pct = match ? Number(match[1]) : 0;
        this.setBanner('installing', message, pct);
      }
    );

    const unlistenPull = await listen<InstallProgressPayload>(
      'local-ai-install-progress',
      (event) => {
        const p = event.payload;
        if (p.nodeId !== targetNode.id) return;
        if (p.error) {
          this.setBanner('error', p.error);
          return;
        }
        if (p.done) {
          this.setBanner('ready', `Installato e selezionato: ${p.modelName}`, 100);
          return;
        }
        const pctLabel = p.total > 0 ? ` (${p.percent}%)` : '';
        this.setBanner('installing', `${p.status}${pctLabel}`, p.percent);
      }
    );

    try {
      const res = await invoke<InstallResult>('install_hf_model', {
        hfUrl: pullTarget,
        nodeId: targetNode.id,
        projectId: this.getProjectId(),
      });
      targetNode.hfModelUrl = entry.url;
      targetNode.localModelName = res.modelName;
      targetNode.localModelDisplayName = entry.name;
      if (!this.installedTags.includes(res.modelName)) {
        this.installedTags.push(res.modelName);
      }
      await this.syncThinkingVariable(targetNode, res.modelName);
      this.onModelChange(targetNode.id);
      this.setBanner('ready', `Pronto: ${res.modelName}`, 100);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setBanner('error', msg);
    } finally {
      unlistenSetup();
      unlistenPull();
      this.installingUrl = null;
      this.renderList();
    }
  }

  private selectInstalledModel(
    entry: CatalogModelEntry,
    installedTag: string
  ): void {
    if (!this.activeNode) return;
    const targetNode = this.activeNode;
    targetNode.hfModelUrl = entry.url;
    targetNode.localModelName = installedTag;
    targetNode.localModelDisplayName = entry.name;
    this.onModelChange(targetNode.id);
    this.setBanner('ready', `Selezionato: ${installedTag}`, 100);
    this.renderList();

    void this.syncThinkingVariable(targetNode, installedTag).then(() => {
      this.onModelChange(targetNode.id);
    });
  }

  private hideQuantMenu(): void {
    this.quantMenuEl.hidden = true;
    this.quantMenuEl.innerHTML = '';
  }

  private async openQuantMenu(
    entry: CatalogModelEntry,
    clientX: number,
    clientY: number
  ): Promise<void> {
    this.quantMenuEl.innerHTML =
      '<div class="local-ai-quant-menu__loading">Caricamento quantizzazioni...</div>';
    this.quantMenuEl.hidden = false;
    this.positionQuantMenu(clientX, clientY);

    try {
      const options = await invoke<HfQuantOption[]>('list_hf_quantizations', {
        hfUrl: entry.url,
      });
      if (this.quantMenuEl.hidden) return;

      this.quantMenuEl.innerHTML = '';
      if (options.length === 0) {
        this.quantMenuEl.innerHTML =
          '<div class="local-ai-quant-menu__empty">Nessuna quantizzazione GGUF trovata</div>';
        this.positionQuantMenu(clientX, clientY);
        return;
      }

      const installedLower = new Set(
        this.installedTags.map((t) => t.toLowerCase())
      );
      const activeLower = (this.activeNode?.localModelName ?? '').toLowerCase();

      for (const opt of options) {
        const refLower = opt.modelRef.toLowerCase();
        const isInstalled = installedLower.has(refLower);
        const isCurrent = activeLower === refLower;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'local-ai-quant-menu__item';
        if (isCurrent) btn.classList.add('is-current');
        btn.disabled = Boolean(this.installingUrl);

        const labelEl = document.createElement('span');
        labelEl.className = 'local-ai-quant-menu__quant';
        labelEl.textContent = opt.quant;

        const metaEl = document.createElement('span');
        metaEl.className = 'local-ai-quant-menu__meta';
        const sizeLabel = formatBytes(opt.sizeBytes);
        if (isCurrent) {
          metaEl.textContent = sizeLabel ? `${sizeLabel} · Attiva` : 'Attiva';
        } else if (isInstalled) {
          metaEl.textContent = sizeLabel ? `${sizeLabel} · Installata` : 'Installata';
        } else {
          metaEl.textContent = sizeLabel || 'Installa';
        }

        btn.append(labelEl, metaEl);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.hideQuantMenu();
          if (isInstalled) {
            void this.selectInstalledModel(entry, opt.modelRef);
          } else {
            void this.installAndSelectModel(entry, opt.modelRef);
          }
        });

        this.quantMenuEl.appendChild(btn);
      }

      this.positionQuantMenu(clientX, clientY);
    } catch (err) {
      if (this.quantMenuEl.hidden) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.quantMenuEl.innerHTML = `<div class="local-ai-quant-menu__empty">${msg}</div>`;
      this.positionQuantMenu(clientX, clientY);
    }
  }

  private positionQuantMenu(clientX: number, clientY: number): void {
    const pad = 8;
    const width = this.quantMenuEl.offsetWidth || 220;
    const height = this.quantMenuEl.offsetHeight || 160;
    const left = Math.min(Math.max(pad, clientX), window.innerWidth - width - pad);
    const top = Math.min(Math.max(pad, clientY), window.innerHeight - height - pad);
    this.quantMenuEl.style.left = `${left}px`;
    this.quantMenuEl.style.top = `${top}px`;
  }

  private renderList(): void {
    this.listEl.innerHTML = '';

    const remote =
      this.remoteModels.length > 0
        ? this.remoteModels
        : ((fallbackCatalog as CatalogJson).models ?? []);
    const custom = loadCustomModels();

    const seenSlugs = new Set<string>();
    const allModels: CatalogModelEntry[] = [];
    for (const item of [...remote, ...custom]) {
      const slug = extractOwnerRepo(item.url) ?? item.url.toLowerCase();
      if (seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      allModels.push(item);
    }

    if (allModels.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'local-ai-panel__empty';
      empty.textContent = 'Nessun modello disponibile. Aggiungine uno qui sotto.';
      this.listEl.appendChild(empty);
      return;
    }

    for (const entry of allModels) {
      const slug = extractOwnerRepo(entry.url) ?? entry.url;
      const installedTag = this.findInstalledTagForUrl(entry.url);
      const isSelected =
        Boolean(this.activeNode?.localModelName) &&
        (this.activeNode?.localModelName === installedTag ||
          extractOwnerRepo(this.activeNode?.hfModelUrl ?? '') === slug);
      const isInstalling = this.installingUrl === entry.url;

      const card = document.createElement('div');
      card.className = 'local-ai-model-card';
      if (installedTag) card.classList.add('is-installed');
      if (isSelected) card.classList.add('is-selected');
      if (!isSelected && !this.installingUrl) {
        card.classList.add('is-clickable');
        card.addEventListener('click', () => {
          if (installedTag) {
            void this.selectInstalledModel(entry, installedTag);
          } else {
            void this.installAndSelectModel(entry);
          }
        });
      }

      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void this.openQuantMenu(entry, e.clientX, e.clientY);
      });

      const info = document.createElement('div');
      info.className = 'local-ai-model-card__info';

      const topRow = document.createElement('div');
      topRow.className = 'local-ai-model-card__top';

      const nameEl = document.createElement('span');
      nameEl.className = 'local-ai-model-card__name';
      nameEl.textContent = entry.name;

      topRow.append(nameEl);
      if (entry.custom) {
        const sourceBadge = document.createElement('span');
        sourceBadge.className = 'local-ai-model-card__tag';
        sourceBadge.textContent = 'Personale';
        topRow.append(sourceBadge);
      }

      const slugEl = document.createElement('div');
      slugEl.className = 'local-ai-model-card__slug';
      slugEl.textContent = installedTag ?? slug;

      info.append(topRow, slugEl);

      if (entry.description) {
        const descEl = document.createElement('div');
        descEl.className = 'local-ai-model-card__desc';
        descEl.textContent = entry.description;
        info.appendChild(descEl);
      }

      if (isInstalling) {
        const stateEl = document.createElement('div');
        stateEl.className = 'local-ai-model-card__state is-installing';
        stateEl.textContent = 'Download in corso...';
        info.appendChild(stateEl);
      } else if (installedTag) {
        const stateEl = document.createElement('div');
        stateEl.className = 'local-ai-model-card__state is-present';
        stateEl.textContent = 'Già presente';
        info.appendChild(stateEl);
      }

      const actions = document.createElement('div');
      actions.className = 'local-ai-model-card__actions';

      if (entry.custom) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'local-ai-model-card__remove';
        removeBtn.title = 'Rimuovi dalla lista';
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', () => {
          const updated = loadCustomModels().filter(
            (m) => extractOwnerRepo(m.url) !== slug
          );
          saveCustomModels(updated);
          this.renderList();
        });
        actions.appendChild(removeBtn);
      }

      card.append(info, actions);
      this.listEl.appendChild(card);
    }
  }
}
