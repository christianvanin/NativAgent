import { blockRegistry } from './blockRegistry';
import {
  BlocksPalette,
  createBlockPreviewNode,
  DRAG_GRIP_SVG,
  getBlockIconSvg,
} from './blocksPalette';
import { CodeEditorPanel } from './codeEditorPanel';
import { LocalAiPanel } from './localAiPanel';
import { renderEdgesSvg, type PendingConnection } from './edgeRenderer';
import { buildFlowNodeElement, refreshNodeView } from './nodeFactory';
import {
  openProjectFilePicker,
  parseProject,
  PROJECT_EXTENSION,
  saveProjectFileWithPicker,
  saveProjectToHandle,
  type ProjectFileHandle,
  type ProjectFileSchema,
} from './projectFile';
import type {
  FlowEdgeData,
  FlowNodeData,
  RegisteredBlock,
  ViewportState,
} from './types';

const MINOR_GRID = 24;
const MAJOR_GRID = 120;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.5;

/**
 * Interactive pan-and-zoom flowchart canvas with a synchronized moving grid.
 */
export class FlowchartCanvas {
  private workspace: HTMLElement;
  private gridEl: HTMLElement;
  private viewportEl: HTMLElement;
  private edgesEl: SVGSVGElement;
  private nodesEl: HTMLElement;
  private coordsEl: HTMLElement | null;
  private zoomBtn: HTMLButtonElement | null;
  private palette: BlocksPalette;
  private codeEditorPanel: CodeEditorPanel;
  private localAiPanel: LocalAiPanel;

  private panX = 0;
  private panY = 0;
  private zoom = 1;

  private isPanning = false;
  private panStartClientX = 0;
  private panStartClientY = 0;
  private panStartX = 0;
  private panStartY = 0;

  private blockCounter = 0;
  private edgeCounter = 0;
  private focusedNodeId: string | null = null;
  private nodeAttachMenuEl: HTMLElement;
  private nodeAttachMenuCustomPos: { left: number; top: number } | null = null;
  private copiedNodeData: FlowNodeData | null = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private isRestoringHistory = false;
  private undoBtn: HTMLButtonElement | null;
  private redoBtn: HTMLButtonElement | null;
  private projectId: string =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `proj-${Date.now()}`;
  private nodeMenuEl: HTMLElement;
  private nodeMenuTargetId: string | null = null;
  private nodeMenuCopyBtn!: HTMLButtonElement;
  private nodeMenuDuplicateBtn!: HTMLButtonElement;
  private nodeMenuDeleteBtn!: HTMLButtonElement;

  private pendingConnection: PendingConnection | null = null;
  private hoveredTargetPort: HTMLElement | null = null;

  private nodes = new Map<
    string,
    { data: FlowNodeData; el: HTMLElement; ports: Map<string, HTMLElement> }
  >();
  private edges: FlowEdgeData[] = [];

  constructor(workspace: HTMLElement) {
    this.workspace = workspace;
    this.gridEl = this.requireElement('#canvas-grid');
    this.viewportEl = this.requireElement('#canvas-viewport');
    this.edgesEl = this.requireElement('#canvas-edges') as unknown as SVGSVGElement;
    this.nodesEl = this.requireElement('#canvas-nodes');
    this.coordsEl = workspace.querySelector('#hud-coords');
    this.zoomBtn = workspace.querySelector('#hud-zoom');
    this.undoBtn = document.getElementById('btn-undo') as HTMLButtonElement | null;
    this.redoBtn = document.getElementById('btn-redo') as HTMLButtonElement | null;

    const sidebarEl = document.getElementById('blocks-sidebar');
    if (!sidebarEl) {
      throw new Error('Missing required sidebar element: #blocks-sidebar');
    }

    this.palette = new BlocksPalette(workspace, sidebarEl, {
      screenToWorld: (x, y) => this.screenToWorld(x, y),
      getWorkspaceCenter: () => this.getWorkspaceCenter(),
      onPasteBlock: (x, y) => this.pasteCopiedNode(x, y),
      onSpawnBlock: (block, x, y, clientX, clientY) => {
        const attachTargets = this.getAttachTargets(block.manifest);
        if (attachTargets.length > 0 && clientX !== undefined && clientY !== undefined) {
          if (block.manifest.id === 'models-list') {
            for (const entry of this.nodes.values()) {
              if (!attachTargets.includes(entry.data.type)) continue;
              const hitModelId = this.findAttachedModelAt(
                entry.el,
                clientX,
                clientY
              );
              if (hitModelId) {
                this.attachSubModelToPrompt(entry.data.id, hitModelId);
                return;
              }
            }
          }

          const targetNode = this.findNodeOfTypesAt(
            attachTargets,
            clientX,
            clientY
          );
          if (targetNode) {
            this.attachBlockToNode(block, targetNode.data.id);
            return;
          }
        }

        // I blocchi `attachOnly` sono applicabili solo agganciandoli a un nodo compatibile
        if (block.manifest.attachOnly) {
          return;
        }

        this.blockCounter += 1;
        this.addNode(
          {
            id: `block-${block.manifest.id}-${this.blockCounter}`,
            type: block.manifest.id,
            title: block.manifest.name,
            x,
            y,
            deletable: true,
          },
          true
        );
      },
    });

    this.nodeAttachMenuEl = document.createElement('div');
    this.nodeAttachMenuEl.className = 'node-attach-menu';
    this.nodeAttachMenuEl.setAttribute('role', 'menu');
    this.nodeAttachMenuEl.hidden = true;
    this.nodeAttachMenuEl.addEventListener('pointerdown', (e) =>
      e.stopPropagation()
    );
    this.workspace.appendChild(this.nodeAttachMenuEl);

    this.localAiPanel = new LocalAiPanel(
      workspace,
      () => this.getProjectId(),
      (nodeId) => {
        const entry = this.nodes.get(nodeId);
        if (entry) {
          refreshNodeView(entry.el, entry.data);
          this.renderEdges();
        }
      },
      (closedId) => {
        if (closedId) {
          this.nodes.get(closedId)?.el.classList.remove('is-editing');
        }
      }
    );

    this.codeEditorPanel = new CodeEditorPanel(
      workspace,
      (nodeId, code) => {
        const entry = this.nodes.get(nodeId);
        if (entry) {
          entry.data.code = code;
          refreshNodeView(entry.el, entry.data);
          this.renderEdges();
        }
      },
      (closedId) => {
        if (closedId) {
          this.nodes.get(closedId)?.el.classList.remove('is-editing');
        }
      },
      () => {
        const globals: FlowNodeData[] = [];
        for (const n of this.getNodes()) {
          if (n.type === 'variable' && n.variableScope === 'global') {
            globals.push(n);
          } else if (n.type === 'input' && n.attachedVariables?.length) {
            for (const v of n.attachedVariables) {
              globals.push({
                id: v.id,
                type: 'variable',
                title: 'Variabile',
                x: 0,
                y: 0,
                variableName: v.name,
                variableScope: 'global',
                variableMutability: v.mutability ?? 'dynamic',
                variableValue: v.value ?? '',
              });
            }
          }
        }
        return globals;
      }
    );

    this.nodeMenuEl = this.createNodeContextMenu();

    this.bindEvents();
    this.renderViewport();
    this.updateHistoryButtons();
  }

  private captureSnapshot(): string {
    return JSON.stringify({
      nodes: this.getNodes().map((n) => ({
        ...n,
        attachedVariables: n.attachedVariables?.map((v) => ({ ...v })),
      })),
      edges: this.edges.map((e) => ({ ...e })),
    });
  }

  private recordHistory(snapshotBefore?: string): void {
    if (this.isRestoringHistory) return;
    const snap = snapshotBefore ?? this.captureSnapshot();
    if (this.undoStack[this.undoStack.length - 1] === snap) return;
    this.undoStack.push(snap);
    if (this.undoStack.length > 50) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.updateHistoryButtons();
  }

  private updateHistoryButtons(): void {
    if (this.undoBtn) {
      this.undoBtn.disabled = this.undoStack.length === 0;
    }
    if (this.redoBtn) {
      this.redoBtn.disabled = this.redoStack.length === 0;
    }
  }

  private restoreSnapshot(snapshotJson: string): void {
    this.isRestoringHistory = true;
    try {
      const parsed = JSON.parse(snapshotJson) as {
        nodes: FlowNodeData[];
        edges: FlowEdgeData[];
      };

      const activeEditorId = this.codeEditorPanel.getActiveNodeId();
      this.nodesEl.innerHTML = '';
      this.nodes.clear();
      this.edges = [];

      for (const nodeData of parsed.nodes) {
        this.addNode(nodeData, false);
      }

      this.edges = parsed.edges;
      this.renderEdges();

      if (activeEditorId) {
        const stillExists = this.nodes.get(activeEditorId);
        if (stillExists) {
          stillExists.el.classList.add('is-editing');
          this.codeEditorPanel.open(stillExists.data);
        } else {
          this.codeEditorPanel.close();
        }
      }
    } finally {
      this.isRestoringHistory = false;
      this.updateHistoryButtons();
    }
  }

  public undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(this.captureSnapshot());
    this.restoreSnapshot(prev);
  }

  public redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.captureSnapshot());
    this.restoreSnapshot(next);
  }

  private activeFileHandle: ProjectFileHandle | null = null;
  private isImportedFromDisk = false;

  public getProjectId(): string {
    return this.projectId;
  }

  public hasImportedFile(): boolean {
    return this.isImportedFromDisk;
  }

  public async saveCurrentProject(projectName = 'progetto'): Promise<void> {
    if (!this.isImportedFromDisk) return;
    if (this.activeFileHandle) {
      await saveProjectToHandle(
        this.activeFileHandle,
        this.getViewport(),
        this.getNodes(),
        this.edges,
        projectName,
        this.projectId
      );
      return;
    }
    const handle = await saveProjectFileWithPicker(
      this.getViewport(),
      this.getNodes(),
      this.edges,
      projectName,
      this.projectId
    );
    if (handle) {
      this.activeFileHandle = handle;
    }
  }

  public async exportProject(projectName = 'progetto'): Promise<void> {
    const handle = await saveProjectFileWithPicker(
      this.getViewport(),
      this.getNodes(),
      this.edges,
      projectName,
      this.projectId
    );
    if (handle) {
      this.activeFileHandle = handle;
      this.isImportedFromDisk = true;
    }
  }

  public newProject(): void {
    this.isRestoringHistory = true;
    try {
      this.localAiPanel.close();
      this.codeEditorPanel.close();
      this.nodesEl.innerHTML = '';
      this.nodes.clear();
      this.edges = [];
      this.undoStack = [];
      this.redoStack = [];
      this.blockCounter = 0;
      this.edgeCounter = 0;
      this.activeFileHandle = null;
      this.isImportedFromDisk = false;
      this.projectId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `proj-${Date.now()}`;

      this.panX = 0;
      this.panY = 0;
      this.zoom = 1;
      this.renderViewport();
      this.renderEdges();

      const center = this.getWorkspaceCenter();
      this.addNode(
        {
          id: 'root-user-prompt',
          type: 'input',
          title: 'Prompt Utente',
          x: center.x,
          y: center.y,
          deletable: false,
        },
        true
      );
    } finally {
      this.isRestoringHistory = false;
      this.updateHistoryButtons();
    }
  }

  public importProject(): void {
    void openProjectFilePicker(
      (project, handle) => {
        this.activeFileHandle = handle;
        this.isImportedFromDisk = true;
        this.loadProject(project);
      },
      (err) => console.error(err)
    );
  }

  public loadProject(project: ProjectFileSchema): void {
    this.recordHistory();
    this.isRestoringHistory = true;
    try {
      this.localAiPanel.close();
      this.codeEditorPanel.close();
      this.nodesEl.innerHTML = '';
      this.nodes.clear();
      this.edges = [];
      if (project.project?.id) {
        this.projectId = project.project.id;
      }

      this.panX = project.viewport.panX;
      this.panY = project.viewport.panY;
      this.zoom = project.viewport.zoom;
      this.renderViewport();

      for (const nodeData of project.graph.nodes) {
        this.addNode(nodeData, false);
      }

      this.edges = project.graph.edges;
      this.renderEdges();
    } finally {
      this.isRestoringHistory = false;
      this.updateHistoryButtons();
    }
  }

  private createNodeContextMenu(): HTMLElement {
    const menu = document.createElement('div');
    menu.className = 'canvas-context-menu node-context-menu';
    menu.setAttribute('role', 'menu');

    this.nodeMenuCopyBtn = document.createElement('button');
    this.nodeMenuCopyBtn.type = 'button';
    this.nodeMenuCopyBtn.className = 'canvas-context-menu__item';
    this.nodeMenuCopyBtn.setAttribute('role', 'menuitem');
    this.nodeMenuCopyBtn.textContent = 'Copia';
    this.nodeMenuCopyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.nodeMenuTargetId) {
        this.copyNode(this.nodeMenuTargetId);
      }
      this.hideNodeContextMenu();
    });

    this.nodeMenuDuplicateBtn = document.createElement('button');
    this.nodeMenuDuplicateBtn.type = 'button';
    this.nodeMenuDuplicateBtn.className = 'canvas-context-menu__item';
    this.nodeMenuDuplicateBtn.setAttribute('role', 'menuitem');
    this.nodeMenuDuplicateBtn.textContent = 'Duplica';
    this.nodeMenuDuplicateBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.nodeMenuTargetId) {
        this.duplicateNode(this.nodeMenuTargetId);
      }
      this.hideNodeContextMenu();
    });

    this.nodeMenuDeleteBtn = document.createElement('button');
    this.nodeMenuDeleteBtn.type = 'button';
    this.nodeMenuDeleteBtn.className =
      'canvas-context-menu__item canvas-context-menu__item--danger';
    this.nodeMenuDeleteBtn.setAttribute('role', 'menuitem');
    this.nodeMenuDeleteBtn.textContent = 'Elimina';
    this.nodeMenuDeleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.nodeMenuTargetId) {
        this.removeNode(this.nodeMenuTargetId);
      }
      this.hideNodeContextMenu();
    });

    menu.append(
      this.nodeMenuCopyBtn,
      this.nodeMenuDuplicateBtn,
      this.nodeMenuDeleteBtn
    );
    this.workspace.appendChild(menu);
    return menu;
  }

  private openNodeContextMenu(nodeId: string, clientX: number, clientY: number): void {
    const entry = this.nodes.get(nodeId);
    if (!entry) return;

    this.palette.hideContextMenu();
    this.nodeMenuTargetId = nodeId;

    const isLocked = entry.data.deletable === false;
    this.nodeMenuDuplicateBtn.disabled = isLocked;
    this.nodeMenuDeleteBtn.disabled = isLocked;

    const rect = this.workspace.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;

    this.nodeMenuEl.classList.add('is-open');
    const maxX = Math.max(8, rect.width - this.nodeMenuEl.offsetWidth - 8);
    const maxY = Math.max(8, rect.height - this.nodeMenuEl.offsetHeight - 8);
    this.nodeMenuEl.style.left = `${Math.min(Math.max(8, localX), maxX)}px`;
    this.nodeMenuEl.style.top = `${Math.min(Math.max(8, localY), maxY)}px`;
  }

  private hideNodeContextMenu(): void {
    this.nodeMenuEl.classList.remove('is-open');
    this.nodeMenuTargetId = null;
  }

  private cloneNodePayload(
    source: FlowNodeData,
    x: number,
    y: number
  ): FlowNodeData {
    this.blockCounter += 1;
    const clonedVars = source.attachedVariables?.map((v) => {
      this.blockCounter += 1;
      return { ...v, id: `var-${this.blockCounter}` };
    });

    return {
      ...source,
      id: `block-${source.type}-${this.blockCounter}`,
      x,
      y,
      deletable: true,
      attachedVariables: clonedVars,
    };
  }

  public copyNode(nodeId: string): void {
    const entry = this.nodes.get(nodeId);
    if (!entry) return;
    this.copiedNodeData = {
      ...entry.data,
      attachedVariables: entry.data.attachedVariables?.map((v) => ({ ...v })),
    };
    this.palette.setCanPaste(true);
  }

  public duplicateNode(nodeId: string): void {
    const entry = this.nodes.get(nodeId);
    if (!entry || entry.data.deletable === false) return;
    const clone = this.cloneNodePayload(
      entry.data,
      entry.data.x + 32,
      entry.data.y + 32
    );
    this.addNode(clone, false);
  }

  public pasteCopiedNode(worldX?: number, worldY?: number): void {
    if (!this.copiedNodeData) return;
    const target =
      worldX !== undefined && worldY !== undefined
        ? { x: worldX, y: worldY }
        : {
            x: this.copiedNodeData.x + 32,
            y: this.copiedNodeData.y + 32,
          };
    const clone = this.cloneNodePayload(this.copiedNodeData, target.x, target.y);
    this.addNode(clone, worldX !== undefined && worldY !== undefined);
  }

  private requireElement(selector: string): HTMLElement {
    const el = this.workspace.querySelector<HTMLElement>(selector);
    if (!el) {
      throw new Error(`Missing required canvas element: ${selector}`);
    }
    return el;
  }

  private bindEvents(): void {
    this.workspace.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.workspace.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', () => this.onPointerUp());
    window.addEventListener('pointercancel', () => this.onPointerUp());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.palette.hideContextMenu();
        this.hideNodeContextMenu();
        this.codeEditorPanel.close();
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        const active = document.activeElement as HTMLElement | null;
        if (
          active &&
          (active.tagName === 'INPUT' ||
            active.tagName === 'TEXTAREA' ||
            active.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        this.undo();
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' ||
          (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        const active = document.activeElement as HTMLElement | null;
        if (
          active &&
          (active.tagName === 'INPUT' ||
            active.tagName === 'TEXTAREA' ||
            active.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        this.redo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        const active = document.activeElement as HTMLElement | null;
        if (
          active &&
          (active.tagName === 'INPUT' ||
            active.tagName === 'TEXTAREA' ||
            active.isContentEditable)
        ) {
          return;
        }
        if (this.copiedNodeData) {
          e.preventDefault();
          this.pasteCopiedNode();
        }
      }
    });
    window.addEventListener('pointerdown', (e) => {
      const target = e.target as Node | null;
      if (!this.palette.containsTarget(target)) {
        this.palette.hideContextMenu();
      }
      if (target && !this.nodeMenuEl.contains(target)) {
        this.hideNodeContextMenu();
      }
    });
    this.workspace.addEventListener('wheel', (e) => this.onWheel(e), {
      passive: false,
    });
    this.workspace.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
      }
    });
    this.workspace.addEventListener('drop', async (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (!file || !file.name.toLowerCase().endsWith(PROJECT_EXTENSION)) return;
      e.preventDefault();
      try {
        const text = await file.text();
        this.loadProject(parseProject(text));
      } catch (err) {
        console.error(err);
      }
    });
    this.zoomBtn?.addEventListener('click', () => this.resetView());
    this.undoBtn?.addEventListener('click', () => this.undo());
    this.redoBtn?.addEventListener('click', () => this.redo());
  }

  private onContextMenu(e: MouseEvent): void {
    const targetEl = e.target as HTMLElement | null;
    const nodeEl = targetEl?.closest<HTMLElement>('.flow-node');
    if (nodeEl?.dataset.nodeId) {
      e.preventDefault();
      e.stopPropagation();
      this.openNodeContextMenu(nodeEl.dataset.nodeId, e.clientX, e.clientY);
      return;
    }

    if (e.target !== this.workspace && e.target !== this.gridEl) {
      return;
    }
    e.preventDefault();
    this.hideNodeContextMenu();
    this.palette.openContextMenu(e.clientX, e.clientY);
  }

  private onPointerDown(e: PointerEvent): void {
    const active = document.activeElement as HTMLElement | null;
    if (
      active &&
      (active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT') &&
      !active.contains(e.target as Node | null)
    ) {
      active.blur();
    }

    const isMiddleClick = e.button === 1;
    const isEmptyBackground =
      e.button === 0 &&
      (e.target === this.workspace || e.target === this.gridEl);

    if (!isMiddleClick && !isEmptyBackground) return;

    if (isEmptyBackground) {
      this.setFocusedNode(null);
    }

    e.preventDefault();
    this.isPanning = true;
    this.panStartClientX = e.clientX;
    this.panStartClientY = e.clientY;
    this.panStartX = this.panX;
    this.panStartY = this.panY;
    this.workspace.classList.add('is-panning');
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.pendingConnection) {
      const world = this.screenToWorld(e.clientX, e.clientY);
      this.pendingConnection.currentX = world.x;
      this.pendingConnection.currentY = world.y;
      this.updateHoveredTargetPort(e.clientX, e.clientY);
      this.renderEdges();
      return;
    }

    if (!this.isPanning) return;

    this.panX = this.panStartX + (e.clientX - this.panStartClientX);
    this.panY = this.panStartY + (e.clientY - this.panStartClientY);
    this.renderViewport();
  }

  private onPointerUp(): void {
    if (this.pendingConnection) {
      this.finishConnection();
    }

    if (!this.isPanning) return;
    this.isPanning = false;
    this.workspace.classList.remove('is-panning');
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.palette.hideContextMenu();

    const rect = this.workspace.getBoundingClientRect();
    const cursorX = e.clientX - rect.left;
    const cursorY = e.clientY - rect.top;

    const zoomFactor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * zoomFactor));
    if (nextZoom === this.zoom) return;

    const worldX = (cursorX - this.panX) / this.zoom;
    const worldY = (cursorY - this.panY) / this.zoom;

    this.zoom = nextZoom;
    this.panX = cursorX - worldX * this.zoom;
    this.panY = cursorY - worldY * this.zoom;
    this.renderViewport();
  }

  private renderViewport(): void {
    this.viewportEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;

    const majorSize = MAJOR_GRID * this.zoom;
    const minorSize = MINOR_GRID * this.zoom;
    this.gridEl.style.backgroundSize = `${majorSize}px ${majorSize}px, ${majorSize}px ${majorSize}px, ${minorSize}px ${minorSize}px, ${minorSize}px ${minorSize}px`;
    this.gridEl.style.backgroundPosition = `${this.panX}px ${this.panY}px`;

    if (this.coordsEl) {
      this.coordsEl.textContent = `X: ${Math.round(-this.panX)} · Y: ${Math.round(-this.panY)}`;
    }
    this.positionNodeAttachMenu();
    if (this.zoomBtn) {
      this.zoomBtn.textContent = `${Math.round(this.zoom * 100)}%`;
    }
  }

  public resetView(): void {
    this.panX = 0;
    this.panY = 0;
    this.zoom = 1;
    this.renderViewport();
  }

  public getViewport(): ViewportState {
    return { panX: this.panX, panY: this.panY, zoom: this.zoom };
  }

  public getWorkspaceCenter(): { x: number; y: number } {
    return {
      x: (this.workspace.clientWidth / 2 - this.panX) / this.zoom,
      y: (this.workspace.clientHeight / 2 - this.panY) / this.zoom,
    };
  }

  public addNode(data: FlowNodeData, centerOnPoint = false): HTMLElement {
    // Do not push initial root node creation before user actions
    const shouldRecord = !this.isRestoringHistory && this.nodes.size > 0;
    const before = shouldRecord ? this.captureSnapshot() : undefined;

    const nodeData: FlowNodeData = { deletable: true, ...data };

    const { nodeEl, headerEl, ports } = buildFlowNodeElement(nodeData, {
      createPort: (nodeId, portType, title, portId) =>
        this.createPort(nodeId, portType, title, portId),
      onEdgesChanged: () => this.renderEdges(),
      onRemoveAttachedPort: (nodeId, varId) => {
        this.edges = this.edges.filter(
          (e) =>
            !(e.targetNodeId === nodeId && e.targetPort === varId) &&
            !(e.sourceNodeId === nodeId && e.sourcePort === varId)
        );
        if (this.codeEditorPanel.getActiveNodeId() === nodeId) {
          this.codeEditorPanel.refreshVariables();
        }
      },
      onOpenEditor: (nodeId) => this.openCodeEditor(nodeId),
      getGlobalVariables: (excludeNodeId) => {
        const list: { name: string; source: string }[] = [];
        const seen = new Set<string>();
        for (const n of this.getNodes()) {
          if (n.id === excludeNodeId) continue;
          if (n.type === 'input' && n.attachedVariables?.length) {
            for (const v of n.attachedVariables) {
              const name = v.name.trim();
              if (name && !seen.has(name)) {
                seen.add(name);
                list.push({ name, source: 'Prompt Utente' });
              }
            }
          } else if (n.type === 'variable' && n.variableScope === 'global') {
            const name = (n.variableName ?? '').trim();
            if (name && !seen.has(name)) {
              seen.add(name);
              list.push({ name, source: 'Globale' });
            }
          }
        }
        return list;
      },
    });

    this.nodesEl.appendChild(nodeEl);

    if (centerOnPoint) {
      nodeData.x -= nodeEl.offsetWidth / 2;
      nodeData.y -= nodeEl.offsetHeight / 2;
    }

    nodeEl.style.transform = `translate(${nodeData.x}px, ${nodeData.y}px)`;
    this.enableNodeDrag(nodeEl, headerEl, nodeData);
    this.nodes.set(nodeData.id, { data: nodeData, el: nodeEl, ports });

    if (before) {
      this.recordHistory(before);
    }

    return nodeEl;
  }

  public removeNode(id: string): boolean {
    const entry = this.nodes.get(id);
    if (!entry || entry.data.deletable === false) {
      return false;
    }
    const before = this.captureSnapshot();
    if (this.localAiPanel.getActiveNodeId() === id) {
      this.localAiPanel.close();
    }
    if (this.codeEditorPanel.getActiveNodeId() === id) {
      this.codeEditorPanel.close();
    }
    entry.el.remove();
    this.nodes.delete(id);
    if (this.focusedNodeId === id) {
      this.setFocusedNode(null);
    }
    this.edges = this.edges.filter(
      (e) => e.sourceNodeId !== id && e.targetNodeId !== id
    );
    this.renderEdges();
    this.recordHistory(before);
    window.dispatchEvent(new CustomEvent('nativagent:models-changed'));
    return true;
  }

  public getNodes(): FlowNodeData[] {
    return Array.from(this.nodes.values(), (entry) => entry.data);
  }

  public getEdges(): FlowEdgeData[] {
    return [...this.edges];
  }

  public setNodeExecutionState(
    nodeId: string,
    state: 'running' | 'executed' | 'error' | null
  ): void {
    const entry = this.nodes.get(nodeId);
    if (!entry) return;
    entry.el.classList.remove('is-running', 'is-executed', 'is-error');
    if (state) {
      entry.el.classList.add(`is-${state}`);
    }
  }

  public setActiveEdge(edgeId: string | null): void {
    this.edgesEl.querySelectorAll('.canvas-edge.is-active').forEach((el) => {
      el.classList.remove('is-active');
    });
    if (!edgeId) return;
    const target = this.edgesEl.querySelector(
      `.canvas-edge[data-edge-id="${edgeId}"]`
    );
    target?.classList.add('is-active');
  }

  public clearExecutionState(): void {
    for (const entry of this.nodes.values()) {
      entry.el.classList.remove('is-running', 'is-executed', 'is-error');
    }
    this.setActiveEdge(null);
  }

  public addEdge(
    sourceNodeId: string,
    targetNodeId: string,
    sourcePort = 'out',
    targetPort = 'in'
  ): FlowEdgeData | null {
    if (sourceNodeId === targetNodeId) return null;
    const sourceEntry = this.nodes.get(sourceNodeId);
    const targetEntry = this.nodes.get(targetNodeId);
    if (
      targetEntry?.data.type === 'models-list' &&
      sourceEntry?.data.type !== 'input'
    ) {
      return null;
    }
    const exists = this.edges.some(
      (e) =>
        e.sourceNodeId === sourceNodeId &&
        e.targetNodeId === targetNodeId &&
        e.sourcePort === sourcePort &&
        e.targetPort === targetPort
    );
    if (exists) return null;

    const before = this.captureSnapshot();
    this.edgeCounter += 1;
    const edge: FlowEdgeData = {
      id: `edge-${this.edgeCounter}`,
      sourceNodeId,
      sourcePort,
      targetNodeId,
      targetPort,
    };
    this.edges.push(edge);
    this.renderEdges();
    this.recordHistory(before);
    return edge;
  }

  public removeEdge(edgeId: string): void {
    const before = this.captureSnapshot();
    this.edges = this.edges.filter((e) => e.id !== edgeId);
    this.renderEdges();
    this.recordHistory(before);
  }

  private createPort(
    nodeId: string,
    portType: 'in' | 'out',
    title: string,
    portId: string
  ): HTMLElement {
    const portEl = document.createElement('div');
    portEl.className = `flow-node__port flow-node__port--${portType}`;
    portEl.title = title;
    portEl.dataset.port = portType;
    portEl.dataset.portId = portId;
    portEl.dataset.nodeId = nodeId;

    portEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      const pos = this.getPortWorldCenter(portEl);
      this.pendingConnection = {
        fromNodeId: nodeId,
        fromPort: portType,
        fromPortId: portId,
        startX: pos.x,
        startY: pos.y,
        currentX: pos.x,
        currentY: pos.y,
      };
      this.workspace.classList.add('is-connecting');
      this.renderEdges();
    });

    return portEl;
  }

  private screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.workspace.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.panX) / this.zoom,
      y: (clientY - rect.top - this.panY) / this.zoom,
    };
  }

  private getPortWorldCenter(portEl: HTMLElement): { x: number; y: number } {
    const wsRect = this.workspace.getBoundingClientRect();
    const portRect = portEl.getBoundingClientRect();
    const screenX = portRect.left + portRect.width / 2 - wsRect.left;
    const screenY = portRect.top + portRect.height / 2 - wsRect.top;
    return {
      x: (screenX - this.panX) / this.zoom,
      y: (screenY - this.panY) / this.zoom,
    };
  }

  private updateHoveredTargetPort(clientX: number, clientY: number): void {
    if (!this.pendingConnection) return;

    const expectedPort = this.pendingConnection.fromPort === 'out' ? 'in' : 'out';
    const elUnderCursor = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const portEl = elUnderCursor?.closest<HTMLElement>('.flow-node__port') ?? null;

    const isCompatible =
      portEl !== null &&
      portEl.dataset.port === expectedPort &&
      portEl.dataset.nodeId !== this.pendingConnection.fromNodeId;

    if (this.hoveredTargetPort && this.hoveredTargetPort !== portEl) {
      this.hoveredTargetPort.classList.remove('is-target-hover');
      this.hoveredTargetPort = null;
    }

    if (isCompatible && portEl) {
      portEl.classList.add('is-target-hover');
      this.hoveredTargetPort = portEl;
    }
  }

  private finishConnection(): void {
    if (!this.pendingConnection) return;

    if (this.hoveredTargetPort) {
      const targetNodeId = this.hoveredTargetPort.dataset.nodeId;
      const targetPortId = this.hoveredTargetPort.dataset.portId;
      if (targetNodeId && targetPortId) {
        const isFromOut = this.pendingConnection.fromPort === 'out';
        this.addEdge(
          isFromOut ? this.pendingConnection.fromNodeId : targetNodeId,
          isFromOut ? targetNodeId : this.pendingConnection.fromNodeId,
          isFromOut ? this.pendingConnection.fromPortId : targetPortId,
          isFromOut ? targetPortId : this.pendingConnection.fromPortId
        );
      }
      this.hoveredTargetPort.classList.remove('is-target-hover');
      this.hoveredTargetPort = null;
    }

    this.pendingConnection = null;
    this.workspace.classList.remove('is-connecting');
    this.renderEdges();
  }

  private renderEdges(): void {
    renderEdgesSvg(
      this.edgesEl,
      this.edges,
      this.pendingConnection,
      (nodeId, portId) => {
        const portEl = this.nodes.get(nodeId)?.ports.get(portId);
        return portEl ? this.getPortWorldCenter(portEl) : null;
      },
      (edgeId) => this.removeEdge(edgeId)
    );
  }

  private getAttachTargets(manifest: {
    attachTargetType?: string;
    attachTargetTypes?: string[];
  }): string[] {
    if (manifest.attachTargetTypes?.length) return manifest.attachTargetTypes;
    return manifest.attachTargetType ? [manifest.attachTargetType] : [];
  }

  private findAttachedModelAt(
    nodeEl: HTMLElement,
    clientX: number,
    clientY: number
  ): string | undefined {
    const items = nodeEl.querySelectorAll<HTMLElement>('[data-model-id]');
    for (const item of items) {
      const r = item.getBoundingClientRect();
      if (
        clientX >= r.left &&
        clientX <= r.right &&
        clientY >= r.top &&
        clientY <= r.bottom
      ) {
        return item.dataset.modelId;
      }
    }
    return undefined;
  }

  private findNodeOfTypesAt(
    targetTypes: string[],
    clientX: number,
    clientY: number,
    excludeNodeId?: string
  ): { data: FlowNodeData; el: HTMLElement } | null {
    for (const entry of this.nodes.values()) {
      if (!targetTypes.includes(entry.data.type)) continue;
      if (entry.data.id === excludeNodeId) continue;
      const rect = entry.el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return entry;
      }
    }
    return null;
  }

  private clearAttachHighlights(): void {
    this.nodes.forEach((entry) => {
      entry.el.classList.remove('is-attach-target');
    });
  }

  private attachBlockToNode(block: RegisteredBlock, targetNodeId: string): void {
    const targetEntry = this.nodes.get(targetNodeId);
    if (!targetEntry) return;
    if (block.manifest.id === 'models-list') {
      this.attachModelToPrompt(targetNodeId);
      return;
    }
    if (block.manifest.id === 'project-path') {
      this.attachProjectPathToPrompt(targetNodeId);
      return;
    }
    this.attachVariableToTarget(targetNodeId, {
      name: '',
      scope: targetEntry.data.type === 'input' ? 'global' : 'local',
      mutability: 'dynamic',
      value: '',
    });
  }

  private setFocusedNode(nodeId: string | null): void {
    if (this.focusedNodeId !== nodeId) {
      this.nodeAttachMenuCustomPos = null;
    }
    this.focusedNodeId = nodeId;
    this.nodes.forEach((entry, id) => {
      entry.el.classList.toggle('is-focused', id === nodeId);
    });
    this.renderNodeAttachMenu();
  }

  private renderNodeAttachMenu(): void {
    this.nodeAttachMenuEl.innerHTML = '';
    if (!this.focusedNodeId) {
      this.nodeAttachMenuEl.hidden = true;
      return;
    }

    const entry = this.nodes.get(this.focusedNodeId);
    if (!entry) {
      this.nodeAttachMenuEl.hidden = true;
      return;
    }

    const attachables = blockRegistry.getAttachableBlocksFor(entry.data.type);
    if (attachables.length === 0) {
      this.nodeAttachMenuEl.hidden = true;
      return;
    }

    const header = document.createElement('div');
    header.className = 'node-attach-menu__header';
    header.textContent = `Aggiungi a ${entry.data.title}`;
    this.enableAttachMenuDrag(header);
    this.nodeAttachMenuEl.appendChild(header);

    for (const block of attachables) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'node-attach-menu__item';
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = `
        <span class="blocks-tree__icon blocks-tree__icon--${block.manifest.id}" aria-hidden="true">${getBlockIconSvg(block.manifest.id)}</span>
        <span class="node-attach-menu__label">${block.manifest.name}</span>
        <span class="blocks-tree__grip" aria-hidden="true">${DRAG_GRIP_SVG}</span>
      `;
      this.enableAttachMenuItemDrag(btn, block, entry);
      this.nodeAttachMenuEl.appendChild(btn);
    }

    this.nodeAttachMenuEl.hidden = false;
    this.positionNodeAttachMenu();
  }

  private enableAttachMenuItemDrag(
    btn: HTMLElement,
    block: RegisteredBlock,
    targetEntry: { data: FlowNodeData; el: HTMLElement }
  ): void {
    let active = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let ghostEl: HTMLElement | null = null;

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      active = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!active) return;
      if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) > 4) {
        moved = true;
        ghostEl = createBlockPreviewNode(block);
        ghostEl.classList.add('blocks-panel__drag-ghost');
        document.body.appendChild(ghostEl);
        document.body.classList.add('is-dragging-palette-block');
      }
      if (moved && ghostEl) {
        ghostEl.style.left = `${e.clientX}px`;
        ghostEl.style.top = `${e.clientY}px`;
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (!active) return;
      active = false;

      if (ghostEl) {
        ghostEl.remove();
        ghostEl = null;
        document.body.classList.remove('is-dragging-palette-block');
      }

      if (!moved) return;

      if (block.manifest.id === 'models-list') {
        const hitModelId = this.findAttachedModelAt(
          targetEntry.el,
          e.clientX,
          e.clientY
        );
        if (hitModelId) {
          this.attachSubModelToPrompt(targetEntry.data.id, hitModelId);
          this.positionNodeAttachMenu();
          return;
        }
      }

      const rect = targetEntry.el.getBoundingClientRect();
      const insideNode =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (insideNode) {
        this.attachBlockToNode(block, targetEntry.data.id);
        this.positionNodeAttachMenu();
      }
    });
  }

  private enableAttachMenuDrag(headerEl: HTMLElement): void {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;

    headerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      originLeft = parseFloat(this.nodeAttachMenuEl.style.left) || 0;
      originTop = parseFloat(this.nodeAttachMenuEl.style.top) || 0;
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const wsRect = this.workspace.getBoundingClientRect();
      const menuWidth = this.nodeAttachMenuEl.offsetWidth || 200;
      const menuHeight = this.nodeAttachMenuEl.offsetHeight || 140;
      const left = Math.max(
        8,
        Math.min(originLeft + (e.clientX - startX), wsRect.width - menuWidth - 8)
      );
      const top = Math.max(
        8,
        Math.min(originTop + (e.clientY - startY), wsRect.height - menuHeight - 8)
      );
      this.nodeAttachMenuCustomPos = { left, top };
      this.nodeAttachMenuEl.style.left = `${left}px`;
      this.nodeAttachMenuEl.style.top = `${top}px`;
    });

    window.addEventListener('pointerup', () => {
      dragging = false;
    });
  }

  private positionNodeAttachMenu(): void {
    if (this.nodeAttachMenuEl.hidden || !this.focusedNodeId) return;
    const entry = this.nodes.get(this.focusedNodeId);
    if (!entry) {
      this.nodeAttachMenuEl.hidden = true;
      return;
    }

    const wsRect = this.workspace.getBoundingClientRect();
    const menuWidth = this.nodeAttachMenuEl.offsetWidth || 200;
    const menuHeight = this.nodeAttachMenuEl.offsetHeight || 140;

    if (this.nodeAttachMenuCustomPos) {
      const left = Math.max(
        8,
        Math.min(this.nodeAttachMenuCustomPos.left, wsRect.width - menuWidth - 8)
      );
      const top = Math.max(
        8,
        Math.min(this.nodeAttachMenuCustomPos.top, wsRect.height - menuHeight - 8)
      );
      this.nodeAttachMenuEl.style.left = `${left}px`;
      this.nodeAttachMenuEl.style.top = `${top}px`;
      return;
    }

    const nodeRect = entry.el.getBoundingClientRect();
    const stackEl = entry.el.querySelector<HTMLElement>(':scope > .node-attached-stack');
    const stackRect =
      stackEl && getComputedStyle(stackEl).display !== 'none'
        ? stackEl.getBoundingClientRect()
        : null;

    const rightEdge = Math.max(nodeRect.right, stackRect?.right ?? nodeRect.right);
    const leftEdge = Math.min(nodeRect.left, stackRect?.left ?? nodeRect.left);

    let left = rightEdge - wsRect.left + 18;
    if (left + menuWidth > wsRect.width - 10) {
      left = leftEdge - wsRect.left - menuWidth - 18;
    }
    left = Math.max(8, Math.min(left, wsRect.width - menuWidth - 8));

    let top = nodeRect.top - wsRect.top;
    top = Math.max(8, Math.min(top, wsRect.height - menuHeight - 8));

    this.nodeAttachMenuEl.style.left = `${left}px`;
    this.nodeAttachMenuEl.style.top = `${top}px`;
  }

  private attachModelToPrompt(targetNodeId: string): void {
    const targetEntry = this.nodes.get(targetNodeId);
    if (!targetEntry) return;
    const before = this.captureSnapshot();
    const models = (targetEntry.data.models ??= []);
    if (models.length === 0) {
      this.edges = this.edges.filter(
        (e) => !(e.sourceNodeId === targetNodeId && e.sourcePort === 'out')
      );
    }
    const nextIdx = models.length + 1;
    models.push({
      id: `model-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: `Modello ${nextIdx}`,
    });
    refreshNodeView(targetEntry.el, targetEntry.data);
    this.renderEdges();
    this.recordHistory(before);
    window.dispatchEvent(new CustomEvent('nativagent:models-changed'));
  }

  private attachSubModelToPrompt(targetNodeId: string, modelId?: string): void {
    const targetEntry = this.nodes.get(targetNodeId);
    if (!targetEntry) return;
    const models = targetEntry.data.models ?? [];
    if (models.length === 0) return;

    const targetModel =
      (modelId ? models.find((m) => m.id === modelId) : undefined) ??
      models[models.length - 1];
    if (!targetModel) return;

    const before = this.captureSnapshot();
    if (!targetModel.subModels) {
      targetModel.subModels = [];
    }

    const nextSubIdx = targetModel.subModels.length + 1;
    targetModel.subModels.push({
      id: `model-sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: `Variante ${nextSubIdx}`,
    });
    refreshNodeView(targetEntry.el, targetEntry.data);
    this.renderEdges();
    this.recordHistory(before);
    window.dispatchEvent(new CustomEvent('nativagent:models-changed'));
  }

  private attachProjectPathToPrompt(targetNodeId: string): void {
    const targetEntry = this.nodes.get(targetNodeId);
    if (!targetEntry) return;
    if (targetEntry.data.projectPathEnabled) return;
    const before = this.captureSnapshot();
    targetEntry.data.projectPathEnabled = true;
    targetEntry.data.projectPath ??= '';
    refreshNodeView(targetEntry.el, targetEntry.data);
    this.renderEdges();
    this.recordHistory(before);
    window.dispatchEvent(new CustomEvent('nativagent:project-path-changed'));
  }

  public setPromptProjectPath(path: string): void {
    const promptEntry =
      this.nodes.get('root-user-prompt') ??
      Array.from(this.nodes.values()).find((e) => e.data.type === 'input');
    if (!promptEntry) return;
    promptEntry.data.projectPath = path;
    refreshNodeView(promptEntry.el, promptEntry.data);
    window.dispatchEvent(new CustomEvent('nativagent:project-path-changed'));
  }

  private attachVariableToTarget(
    targetNodeId: string,
    varInit: {
      name: string;
      scope?: FlowNodeData['variableScope'];
      mutability?: FlowNodeData['variableMutability'];
      value?: string;
    },
    sourceVarNodeId?: string
  ): void {
    const targetEntry = this.nodes.get(targetNodeId);
    if (!targetEntry) return;

    const before = this.captureSnapshot();

    this.blockCounter += 1;
    const varId = `var-${this.blockCounter}`;
    const isInputHost = targetEntry.data.type === 'input';
    const isIfHost = targetEntry.data.type === 'if';
    const newVar = {
      id: varId,
      name: varInit.name || `var${(targetEntry.data.attachedVariables?.length ?? 0) + 1}`,
      scope: isInputHost ? ('global' as const) : (varInit.scope ?? 'local'),
      mutability: varInit.mutability ?? 'dynamic',
      value: varInit.value ?? '',
    };

    if (isIfHost) {
      targetEntry.data.attachedVariables = [newVar];
    } else {
      const vars = (targetEntry.data.attachedVariables ??= []);
      vars.push(newVar);
    }

    if (sourceVarNodeId) {
      this.edges = this.edges
        .filter((e) => e.sourceNodeId !== sourceVarNodeId)
        .map((e) =>
          e.targetNodeId === sourceVarNodeId
            ? { ...e, targetNodeId, targetPort: varId }
            : e
        );
      this.isRestoringHistory = true;
      this.removeNode(sourceVarNodeId);
      this.isRestoringHistory = false;
    }

    refreshNodeView(targetEntry.el, targetEntry.data);
    if (this.codeEditorPanel.getActiveNodeId() === targetNodeId) {
      this.codeEditorPanel.refreshVariables();
    }
    this.renderEdges();
    this.recordHistory(before);
  }

  private openCodeEditor(nodeId: string): void {
    const entry = this.nodes.get(nodeId);
    if (!entry) return;
    this.nodes.forEach((n) => n.el.classList.remove('is-editing'));
    entry.el.classList.add('is-editing');
    if (entry.data.type === 'local-ai') {
      this.codeEditorPanel.close();
      this.localAiPanel.open(entry.data);
    } else {
      this.localAiPanel.close();
      this.codeEditorPanel.open(entry.data);
    }
  }

  private enableNodeDrag(
    nodeEl: HTMLElement,
    handleEl: HTMLElement,
    data: FlowNodeData
  ): void {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;

    let dragSnapshot: string | undefined;

    nodeEl.addEventListener('pointerdown', (e) => {
      if (e.button === 0) {
        this.setFocusedNode(data.id);
      }
    });

    handleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      this.setFocusedNode(data.id);
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      originX = data.x;
      originY = data.y;
      dragSnapshot = this.captureSnapshot();
      nodeEl.classList.add('is-dragging');
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      data.x = originX + (e.clientX - startX) / this.zoom;
      data.y = originY + (e.clientY - startY) / this.zoom;
      nodeEl.style.transform = `translate(${data.x}px, ${data.y}px)`;
      this.renderEdges();
      this.positionNodeAttachMenu();

      const manifest = blockRegistry.get(data.type)?.manifest;
      const attachTargets = manifest ? this.getAttachTargets(manifest) : [];
      if (attachTargets.length > 0) {
        this.clearAttachHighlights();
        const targetNode = this.findNodeOfTypesAt(
          attachTargets,
          e.clientX,
          e.clientY,
          data.id
        );
        targetNode?.el.classList.add('is-attach-target');
        nodeEl.classList.toggle('is-will-attach', targetNode !== null);
      }

      if (data.deletable !== false) {
        const overPanel = this.palette.isPointInsidePanel(e.clientX, e.clientY);
        this.palette.setDeleteHighlight(overPanel);
        nodeEl.classList.toggle('is-will-delete', overPanel);
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      nodeEl.classList.remove('is-dragging', 'is-will-delete', 'is-will-attach');
      this.clearAttachHighlights();
      this.palette.setDeleteHighlight(false);

      const def = blockRegistry.get(data.type);
      if (
        def?.onClick &&
        Math.hypot(e.clientX - startX, e.clientY - startY) <= 4
      ) {
        def.onClick(data, { openCodeEditor: (id) => this.openCodeEditor(id) });
        return;
      }

      if (
        data.deletable !== false &&
        this.palette.isPointInsidePanel(e.clientX, e.clientY)
      ) {
        this.removeNode(data.id);
        return;
      }

      const attachTargets = def ? this.getAttachTargets(def.manifest) : [];
      if (attachTargets.length > 0) {
        const targetNode = this.findNodeOfTypesAt(
          attachTargets,
          e.clientX,
          e.clientY,
          data.id
        );
        if (targetNode) {
          this.attachVariableToTarget(
            targetNode.data.id,
            {
              name: data.variableName ?? '',
              scope:
                targetNode.data.type === 'input' ? 'global' : data.variableScope,
              mutability: data.variableMutability,
              value: data.variableValue,
            },
            data.id
          );
          return;
        }
      }

      if (dragSnapshot && (data.x !== originX || data.y !== originY)) {
        this.recordHistory(dragSnapshot);
      }
      dragSnapshot = undefined;
    });
  }
}
