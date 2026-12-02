import { blockRegistry } from './blockRegistry';
import type { RegisteredBlock } from './types';

export interface BlocksPaletteCallbacks {
  screenToWorld: (clientX: number, clientY: number) => { x: number; y: number };
  getWorkspaceCenter: () => { x: number; y: number };
  onPasteBlock?: (worldX: number, worldY: number) => void;
  onSpawnBlock: (
    block: RegisteredBlock,
    worldX: number,
    worldY: number,
    clientX?: number,
    clientY?: number
  ) => void;
}

const BLOCKS_LIST_CLASS = 'blocks-tree__item';

const BLOCK_ICONS: Record<string, string> = {
  if: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="4" cy="4" r="1.75" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="4" r="1.75" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="12.5" r="1.75" stroke="currentColor" stroke-width="1.4"/><path d="M4 5.75V8a2 2 0 0 0 2 2h2m4-4.25V8a2 2 0 0 1-2 2H8v.75" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  output:
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2.25" y="3" width="11.5" height="10" rx="2" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 6.5 7.5 8 5.5 9.5M8.5 9.5h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  'code-executor':
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3.5 7 12.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  variable:
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.25 3C4.01 3 3.5 3.67 3.5 4.75v2c0 .65-.45 1.25-1.25 1.25.8 0 1.25.6 1.25 1.25v2c0 1.08.51 1.75 1.75 1.75M10.75 3c1.24 0 1.75.67 1.75 1.75v2c0 .65.45 1.25 1.25 1.25-.8 0-1.25.6-1.25 1.25v2c0 1.08-.51 1.75-1.75 1.75" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  'local-ai':
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="2" stroke="currentColor" stroke-width="1.4"/><path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/></svg>',
  'json-forge':
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 2.5C4.2 2.5 3.7 3.2 3.7 4.3v2.1c0 .7-.4 1.3-1.2 1.6.8.3 1.2.9 1.2 1.6v2.1c0 1.1.5 1.8 1.8 1.8M10.5 2.5c1.3 0 1.8.7 1.8 1.8v2.1c0 .7.4 1.3 1.2 1.6-.8.3-1.2.9-1.2 1.6v2.1c0 1.1-.5 1.8-1.8 1.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/></svg>',
  text:
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4h10M8 4v8.5M5.5 12.5h5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  'models-list':
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4.5h10M3 8h7M3 11.5h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="12.5" cy="8" r="1.5" fill="currentColor"/></svg>',
  'project-path':
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5H12.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  skill:
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M9.5 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V5.5L9.5 2Z" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.5 2v3.5H13M5.5 8.5h5M5.5 11h3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
};

const DEFAULT_BLOCK_ICON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2" stroke="currentColor" stroke-width="1.4"/></svg>';

export function getBlockIconSvg(blockId: string): string {
  return BLOCK_ICONS[blockId] ?? DEFAULT_BLOCK_ICON;
}

export const DRAG_GRIP_SVG =
  '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="4" r="1.1"/><circle cx="10.5" cy="4" r="1.1"/><circle cx="5.5" cy="8" r="1.1"/><circle cx="10.5" cy="8" r="1.1"/><circle cx="5.5" cy="12" r="1.1"/><circle cx="10.5" cy="12" r="1.1"/></svg>';

export function createBlockPreviewNode(block: RegisteredBlock): HTMLElement {
  const previewNode = document.createElement('div');
  previewNode.className = `flow-node flow-node--${block.manifest.id} blocks-panel__preview-node`;
  previewNode.style.width = `${block.manifest.width ?? 190}px`;

  const previewHeader = document.createElement('div');
  previewHeader.className = 'flow-node__header';
  const previewTitle = document.createElement('span');
  previewTitle.className = 'flow-node__title';
  previewTitle.textContent = block.manifest.name;
  previewHeader.appendChild(previewTitle);
  previewNode.appendChild(previewHeader);

  if (block.manifest.ports.in) {
    const previewIn = document.createElement('div');
    previewIn.className = 'flow-node__port flow-node__port--in';
    previewNode.appendChild(previewIn);
  }

  if (block.manifest.ports.out) {
    const previewOut = document.createElement('div');
    previewOut.className = 'flow-node__port flow-node__port--out';
    previewNode.appendChild(previewOut);
  }

  return previewNode;
}

/**
 * Fixed left Explorer-style sidebar listing all available blocks with search and drag-and-drop.
 */
export class BlocksPalette {
  private workspace: HTMLElement;
  private contextMenuEl: HTMLElement;
  private pasteMenuBtn!: HTMLButtonElement;
  private sidebarEl: HTMLElement;
  private searchInputEl!: HTMLInputElement;
  private listEl!: HTMLElement;
  private emptyEl!: HTMLElement;
  private callbacks: BlocksPaletteCallbacks;

  private contextWorldX = 0;
  private contextWorldY = 0;

  constructor(
    workspace: HTMLElement,
    sidebarEl: HTMLElement,
    callbacks: BlocksPaletteCallbacks
  ) {
    this.workspace = workspace;
    this.sidebarEl = sidebarEl;
    this.callbacks = callbacks;
    this.contextMenuEl = this.createContextMenu();
    this.buildSidebar();
  }

  public openContextMenu(clientX: number, clientY: number): void {
    if (this.pasteMenuBtn.style.display === 'none') {
      this.hideContextMenu();
      return;
    }

    const rect = this.workspace.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;

    const world = this.callbacks.screenToWorld(clientX, clientY);
    this.contextWorldX = world.x;
    this.contextWorldY = world.y;

    this.contextMenuEl.classList.add('is-open');

    const maxX = Math.max(8, rect.width - this.contextMenuEl.offsetWidth - 8);
    const maxY = Math.max(8, rect.height - this.contextMenuEl.offsetHeight - 8);
    this.contextMenuEl.style.left = `${Math.min(Math.max(8, localX), maxX)}px`;
    this.contextMenuEl.style.top = `${Math.min(Math.max(8, localY), maxY)}px`;
  }

  public hideContextMenu(): void {
    this.contextMenuEl.classList.remove('is-open');
  }

  public containsTarget(target: Node | null): boolean {
    return target !== null && this.contextMenuEl.contains(target);
  }

  public isPointInsidePanel(clientX: number, clientY: number): boolean {
    const rect = this.sidebarEl.getBoundingClientRect();
    return (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    );
  }

  public setDeleteHighlight(active: boolean): void {
    this.sidebarEl.classList.toggle('is-delete-target', active);
  }

  public setCanPaste(canPaste: boolean): void {
    this.pasteMenuBtn.style.display = canPaste ? 'flex' : 'none';
  }

  private createContextMenu(): HTMLElement {
    const menu = document.createElement('div');
    menu.className = 'canvas-context-menu';
    menu.setAttribute('role', 'menu');

    this.pasteMenuBtn = document.createElement('button');
    this.pasteMenuBtn.type = 'button';
    this.pasteMenuBtn.className = 'canvas-context-menu__item';
    this.pasteMenuBtn.setAttribute('role', 'menuitem');
    this.pasteMenuBtn.textContent = 'Incolla';
    this.pasteMenuBtn.style.display = 'none';
    this.pasteMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onPasteBlock?.(this.contextWorldX, this.contextWorldY);
      this.hideContextMenu();
    });

    menu.append(this.pasteMenuBtn);
    this.workspace.appendChild(menu);
    return menu;
  }

  private buildSidebar(): void {
    this.sidebarEl.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'blocks-panel__header';

    const title = document.createElement('span');
    title.className = 'blocks-panel__title';
    title.textContent = 'BLOCCHI';
    header.appendChild(title);

    const searchWrap = document.createElement('div');
    searchWrap.className = 'blocks-panel__search';
    searchWrap.innerHTML =
      '<svg class="blocks-panel__search-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="4.75" stroke="currentColor" stroke-width="1.4"/><path d="M10.75 10.75 13.75 13.75" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

    this.searchInputEl = document.createElement('input');
    this.searchInputEl.type = 'search';
    this.searchInputEl.className = 'blocks-panel__search-input';
    this.searchInputEl.placeholder = 'Cerca blocchi...';
    this.searchInputEl.setAttribute('aria-label', 'Cerca blocchi');
    this.searchInputEl.addEventListener('input', () => {
      this.renderBlocksList(this.searchInputEl.value);
    });
    searchWrap.appendChild(this.searchInputEl);

    this.listEl = document.createElement('div');
    this.listEl.className = 'blocks-panel__list';

    this.emptyEl = document.createElement('div');
    this.emptyEl.className = 'blocks-panel__empty';
    this.emptyEl.textContent = 'Nessun blocco trovato';

    this.renderBlocksList('');
    this.sidebarEl.append(header, searchWrap, this.listEl);
  }

  private renderBlocksList(query: string): void {
    const q = query.trim().toLowerCase();
    this.listEl.innerHTML = '';

    const blocks = blockRegistry.getPaletteBlocks().filter((block) => {
      if (!q) return true;
      return (
        block.manifest.name.toLowerCase().includes(q) ||
        block.manifest.description.toLowerCase().includes(q) ||
        block.manifest.category.toLowerCase().includes(q)
      );
    });

    if (blocks.length === 0) {
      this.listEl.appendChild(this.emptyEl);
      return;
    }

    for (const block of blocks) {
      const rowBtn = document.createElement('button');
      rowBtn.type = 'button';
      rowBtn.className = BLOCKS_LIST_CLASS;
      rowBtn.title = block.manifest.description || block.manifest.name;

      const iconSvg = BLOCK_ICONS[block.manifest.id] ?? DEFAULT_BLOCK_ICON;

      rowBtn.innerHTML = `
        <span class="blocks-tree__icon blocks-tree__icon--${block.manifest.id}" aria-hidden="true">${iconSvg}</span>
        <span class="blocks-tree__meta">
          <span class="blocks-tree__label">${block.manifest.name}</span>
        </span>
        <span class="blocks-tree__grip" aria-hidden="true">${DRAG_GRIP_SVG}</span>
      `;

      const previewNode = createBlockPreviewNode(block);
      this.enablePaletteItemDrag(rowBtn, previewNode, block);
      this.listEl.appendChild(rowBtn);
    }
  }

  private enablePaletteItemDrag(
    itemBtn: HTMLElement,
    previewNode: HTMLElement,
    block: RegisteredBlock
  ): void {
    let active = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let ghostEl: HTMLElement | null = null;

    itemBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      active = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!active) return;

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 4) {
        moved = true;
        ghostEl = previewNode.cloneNode(true) as HTMLElement;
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

      if (moved) {
        const wsRect = this.workspace.getBoundingClientRect();
        const insideWorkspace =
          e.clientX >= wsRect.left &&
          e.clientX <= wsRect.right &&
          e.clientY >= wsRect.top &&
          e.clientY <= wsRect.bottom;

        if (insideWorkspace && !this.isPointInsidePanel(e.clientX, e.clientY)) {
          const world = this.callbacks.screenToWorld(e.clientX, e.clientY);
          this.callbacks.onSpawnBlock(block, world.x, world.y, e.clientX, e.clientY);
        }
      } else {
        const center =
          this.contextWorldX !== 0 || this.contextWorldY !== 0
            ? { x: this.contextWorldX, y: this.contextWorldY }
            : this.callbacks.getWorkspaceCenter();
        this.callbacks.onSpawnBlock(block, center.x, center.y);
      }
    });
  }
}
