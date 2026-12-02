import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import './styles/theme.css';
import './styles/topbar.css';
import './styles/chat.css';
import { ChatView, type ChatModelOption } from './chat/ChatView';
import { initWindowControls } from './windowControls';

initWindowControls();

const mountEl = document.getElementById('chat-mount');
if (!mountEl) {
  throw new Error('Elemento #chat-mount non trovato.');
}

const chatView = new ChatView(mountEl, {
  onStartRunWithPrompt: (prompt, modelId) => {
    void emit('chat:submit-prompt', { prompt, modelId });
  },
  onStopRun: () => {
    void emit('chat:stop-run');
  },
  onPickProjectPath: () => {
    void invoke<string | null>('pick_project_folder')
      .then((selected) => {
        if (!selected) return;
        chatView.setProjectPath(true, selected);
        void emit('chat:set-project-path', { path: selected });
      })
      .catch(() => {
        // Ignore picker errors/cancellations
      });
  },
});

void (async () => {
  await listen<{ models: ChatModelOption[] }>('chat:models-list', (event) => {
    chatView.setModels(event.payload.models ?? []);
  });
  await listen<{ enabled: boolean; path: string }>(
    'chat:project-path',
    (event) => {
      chatView.setProjectPath(
        Boolean(event.payload.enabled),
        event.payload.path ?? ''
      );
    }
  );
  await listen<{ running: boolean }>('chat:running', (event) => {
    chatView.setRunning(event.payload.running);
  });

  await listen('chat:waiting-prompt', () => {
    chatView.setRunning(true);
    chatView.setWaitingForPrompt(true);
  });

  await listen<{ statusText: string; nodeTitle?: string }>('chat:status', (event) => {
    chatView.updateRunStatus(event.payload.statusText, event.payload.nodeTitle);
  });

  await listen<{ thinking?: string; response?: string }>('chat:stream', (event) => {
    chatView.updateLiveStream(
      event.payload.thinking ?? '',
      event.payload.response ?? ''
    );
  });

  await listen<{ output: string }>('chat:output', (event) => {
    chatView.finishRunOutput(event.payload.output);
  });

  await listen<{ error: string }>('chat:error', (event) => {
    chatView.finishRunError(event.payload.error);
  });

  await emit('chat:ready');
})();
