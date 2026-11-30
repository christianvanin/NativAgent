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
});

void (async () => {
  await listen<{ models: ChatModelOption[] }>('chat:models-list', (event) => {
    chatView.setModels(event.payload.models ?? []);
  });
  await listen<{ running: boolean }>('chat:running', (event) => {
    chatView.setRunning(event.payload.running);
  });

  await listen('chat:waiting-prompt', () => {
    chatView.setRunning(true);
    chatView.setWaitingForPrompt(true);
  });

  await listen<{ statusText: string }>('chat:status', (event) => {
    chatView.updateRunStatus(event.payload.statusText);
  });

  await listen<{ output: string }>('chat:output', (event) => {
    chatView.finishRunOutput(event.payload.output);
  });

  await listen<{ error: string }>('chat:error', (event) => {
    chatView.finishRunError(event.payload.error);
  });

  await emit('chat:ready');
})();
