import { NATIVE_BLOCKS } from './nativeBlocks';
import type { BlockExtension, RegisteredBlock } from './types';

const extensionModules = import.meta.glob<{ default?: BlockExtension }>(
  '../../blocks/*/index.ts',
  { eager: true }
);

class BlockRegistry {
  private blocks = new Map<string, RegisteredBlock>();

  constructor() {
    for (const block of NATIVE_BLOCKS) {
      this.blocks.set(block.manifest.id, block);
    }

    for (const mod of Object.values(extensionModules)) {
      const ext = mod.default;
      if (!ext?.manifest?.id) continue;
      if (this.blocks.has(ext.manifest.id)) continue;
      this.blocks.set(ext.manifest.id, { ...ext, native: false });
    }
  }

  public get(type: string): RegisteredBlock | undefined {
    return this.blocks.get(type);
  }

  public isNative(type: string): boolean {
    return this.blocks.get(type)?.native === true;
  }

  public getAll(): RegisteredBlock[] {
    return Array.from(this.blocks.values());
  }

  public getPaletteBlocks(): RegisteredBlock[] {
    return this.getAll().filter((b) => b.manifest.showInPalette !== false);
  }
}

export const blockRegistry = new BlockRegistry();
