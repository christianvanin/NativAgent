import { getCurrentWindow } from '@tauri-apps/api/window';

function isMacOSPlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? navigator.userAgent;
  return /mac/i.test(platform);
}

/**
 * Initializes cross-platform custom window controls (minimize, maximize/restore, close)
 * and keeps maximized state in sync across Windows, macOS, and Linux.
 */
export function initWindowControls(): void {
  const appEl = document.getElementById('app');
  const controlsEl = document.getElementById('window-controls');
  const leftEl = document.querySelector<HTMLElement>('.top-bar__left');
  const minBtn = document.getElementById('win-minimize');
  const maxBtn = document.getElementById('win-maximize');
  const closeBtn = document.getElementById('win-close');

  if (isMacOSPlatform()) {
    document.body.classList.add('platform-macos');
    if (controlsEl && leftEl) {
      // Order on macOS: Close, Minimize, Maximize on the left side
      if (closeBtn && minBtn && maxBtn) {
        controlsEl.append(closeBtn, minBtn, maxBtn);
      }
      leftEl.prepend(controlsEl);
    }
  }

  if (!('__TAURI_INTERNALS__' in window)) {
    return;
  }

  const appWindow = getCurrentWindow();

  const syncMaximizedState = async (): Promise<void> => {
    try {
      const maximized = await appWindow.isMaximized();
      maxBtn?.classList.toggle('is-maximized', maximized);
      appEl?.classList.toggle('is-maximized', maximized);
      if (maxBtn) {
        const label = maximized ? 'Ripristina' : 'Ingrandisci';
        maxBtn.setAttribute('title', label);
        maxBtn.setAttribute('aria-label', label);
      }
    } catch {
      // Ignore if window state is unavailable during teardown
    }
  };

  minBtn?.addEventListener('click', () => {
    void appWindow.minimize();
  });

  maxBtn?.addEventListener('click', async () => {
    await appWindow.toggleMaximize();
    await syncMaximizedState();
  });

  closeBtn?.addEventListener('click', () => {
    void appWindow.close();
  });

  void syncMaximizedState();
  void appWindow.onResized(() => {
    void syncMaximizedState();
  });
}
