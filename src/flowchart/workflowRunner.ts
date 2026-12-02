import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import type { FlowchartCanvas } from './FlowchartCanvas';
import type { FlowEdgeData, FlowNodeData } from './types';

export type ExecutionMode = 'continuous' | 'step-by-step';

export interface RunnerState {
  running: boolean;
  mode: ExecutionMode;
  waitingForStep: boolean;
}

interface SandboxResult {
  success: boolean;
  goAvailable: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

const STEP_DELAY_MS = 320;
const PROMPT_POLL_MS = 150;
const MAX_STEPS = 200;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Esecuzione interrotta', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Esecuzione interrotta', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isTruthyPayload(value: string): boolean {
  const norm = value.trim().toLowerCase();
  return norm !== '' && norm !== 'false' && norm !== '0' && norm !== 'null';
}

/**
 * Executes a flowchart in sandbox mode (continuous or step-by-step),
 * highlighting active nodes/edges on the canvas and streaming logs
 * to the native OS terminal window.
 */
export class WorkflowRunner {
  private canvas: FlowchartCanvas;
  private abortController: AbortController | null = null;
  private stepResolver: (() => void) | null = null;
  private currentMode: ExecutionMode = 'continuous';
  private onStateChange?: (state: RunnerState) => void;

  constructor(
    canvas: FlowchartCanvas,
    onStateChange?: (state: RunnerState) => void
  ) {
    this.canvas = canvas;
    this.onStateChange = onStateChange;
  }

  public isRunning(): boolean {
    return this.abortController !== null;
  }

  public nextStep(): void {
    if (!this.stepResolver) return;
    const resolve = this.stepResolver;
    this.stepResolver = null;
    this.emitState(true, false);
    resolve();
  }

  public stop(): void {
    if (!this.abortController) return;
    this.abortController.abort();
    this.stepResolver = null;
  }

  private emitState(running: boolean, waitingForStep: boolean): void {
    this.onStateChange?.({
      running,
      mode: this.currentMode,
      waitingForStep,
    });
  }

  public async run(
    mode: ExecutionMode = 'continuous',
    initialPrompt?: string,
    initialModelId?: string
  ): Promise<void> {
    if (this.abortController) {
      this.stop();
      return;
    }

    const nodes = this.canvas.getNodes();
    const edges = this.canvas.getEdges();
    const nodeMap = new Map<string, FlowNodeData>(nodes.map((n) => [n.id, n]));

    const startNode =
      nodeMap.get('root-user-prompt') ?? nodes.find((n) => n.type === 'input');

    this.canvas.clearExecutionState();

    if (!startNode) {
      console.error('Nessun blocco "Prompt Utente" trovato nel workflow.');
      return;
    }

    const controller = new AbortController();
    this.abortController = controller;
    this.currentMode = mode;
    this.emitState(true, false);
    void emit('chat:running', { running: true });

    let sessionId: string | null = null;
    let currentNode: FlowNodeData | undefined = startNode;
    let steps = 0;
    let finalOutput: string | null = null;
    let lastPayload = '';

    try {
      this.canvas.setNodeExecutionState(startNode.id, 'running');

      let promptValue: string;
      let selectedModelId = initialModelId;
      if (initialPrompt !== undefined) {
        promptValue = initialPrompt;
      } else {
        const chatInput = await this.waitForChatPrompt(controller.signal);
        promptValue = chatInput.prompt;
        selectedModelId = chatInput.modelId;
      }
      const variables = this.collectInitialVariables(nodes, edges);
      const nodeOutputs = new Map<string, string>();
      const portBuffer = new Map<string, string>();
      const readyQueue: FlowNodeData[] = [];
      const pendingWaiting = new Set<string>();

      const modeLabel = mode === 'step-by-step' ? 'step-by-step' : 'continua';
      await this.log(
        sessionId,
        `[INFO] Avvio esecuzione multi-flusso (modalità ${modeLabel})`
      );

      // Flussi iniziali indipendenti: nodi Testo e Variabili senza ingressi + Prompt Utente
      for (const n of nodes) {
        if (n.id === startNode.id) continue;
        if (n.type !== 'text' && n.type !== 'variable') continue;
        const hasIncoming = edges.some((e) => e.targetNodeId === n.id);
        if (hasIncoming) continue;
        if (
          n.type === 'variable' &&
          !(n.variableValue?.trim()) &&
          !edges.some((e) => e.sourceNodeId === n.id)
        ) {
          continue;
        }
        readyQueue.push(n);
      }
      readyQueue.push(startNode);

      while (readyQueue.length > 0) {
        if (controller.signal.aborted) {
          throw new DOMException('Esecuzione interrotta', 'AbortError');
        }

        const candidate = readyQueue.shift()!;
        const readiness = this.checkNodeReadiness(
          candidate,
          edges,
          nodeOutputs,
          portBuffer,
          variables
        );
        if (!readiness.ready) {
          pendingWaiting.add(candidate.id);
          continue;
        }

        currentNode = candidate;
        steps += 1;
        if (steps > MAX_STEPS) {
          throw new Error(
            `Limite massimo di ${MAX_STEPS} passaggi superato (possibile ciclo).`
          );
        }

        let currentPayload =
          currentNode.id === startNode.id
            ? promptValue.trim()
            : (portBuffer.get(`${currentNode.id}:in`) ?? '');

        this.canvas.setNodeExecutionState(currentNode.id, 'running');
        void emit('chat:status', {
          statusText: `Esecuzione: ${currentNode.title}...`,
          nodeTitle: currentNode.title,
          nodeType: currentNode.type,
        });
        await this.log(
          sessionId,
          `[STEP ${steps}] ${currentNode.title} (${currentNode.type})`
        );

        if (mode === 'continuous') {
          await sleep(STEP_DELAY_MS, controller.signal);
        }

        const { branchPort } = await this.executeNode(
          sessionId,
          currentNode,
          nodeMap,
          edges,
          variables,
          nodeOutputs,
          portBuffer,
          currentPayload,
          (nextPayload) => {
            currentPayload = nextPayload;
          },
          selectedModelId
        );
        nodeOutputs.set(currentNode.id, currentPayload);
        lastPayload = currentPayload;
        if (currentNode.type === 'output') {
          finalOutput = currentPayload;
        }

        // Reset delle porte in ingresso del blocco appena eseguito
        this.resetNodePorts(currentNode.id, portBuffer);
        pendingWaiting.delete(currentNode.id);

        // Logica a riempimento: alimenta tutti i collegamenti in uscita e accoda i blocchi pronti
        const triggeredEdge = await this.fillOutgoingPorts(
          sessionId,
          currentNode,
          currentPayload,
          branchPort,
          nodeMap,
          edges,
          variables,
          nodeOutputs,
          portBuffer,
          readyQueue,
          pendingWaiting
        );

        if (readyQueue.length === 0 && pendingWaiting.size > 0) {
          let promoted = false;
          for (const waitingId of Array.from(pendingWaiting)) {
            const waitingNode = nodeMap.get(waitingId);
            if (!waitingNode) continue;
            const st = this.checkNodeReadiness(
              waitingNode,
              edges,
              nodeOutputs,
              portBuffer,
              variables
            );
            if (st.ready) {
              pendingWaiting.delete(waitingId);
              readyQueue.push(waitingNode);
              promoted = true;
              break;
            }
          }

          if (!promoted) {
            for (const waitingId of Array.from(pendingWaiting)) {
              const waitingNode = nodeMap.get(waitingId);
              if (!waitingNode) continue;
              const hasMainInEdge = edges.some(
                (e) => e.targetNodeId === waitingNode.id && e.targetPort === 'in'
              );
              const mainInReady =
                !hasMainInEdge || portBuffer.has(`${waitingNode.id}:in`);
              if (!mainInReady) continue;

              const st = this.checkNodeReadiness(
                waitingNode,
                edges,
                nodeOutputs,
                portBuffer,
                variables
              );
              await this.log(
                sessionId,
                `  [INFO] ${waitingNode.title}: proseguo senza rami opzionali non attivi (${st.missing.join(', ')})`
              );
              pendingWaiting.delete(waitingId);
              readyQueue.push(waitingNode);
              break;
            }
          }
        }

        const nextPreviewNode = readyQueue[0];
        if (!nextPreviewNode) {
          this.canvas.setNodeExecutionState(currentNode.id, 'executed');
          this.canvas.setActiveEdge(null);
          break;
        }

        this.canvas.setActiveEdge(triggeredEdge?.id ?? null);

        if (mode === 'step-by-step') {
          await this.log(
            sessionId,
            `[PAUSA] Premi "Prossimo step" (F10) per passare a: ${nextPreviewNode.title}`
          );
          await this.waitForUserStep(controller.signal);
        } else {
          await sleep(140, controller.signal);
        }

        this.canvas.setNodeExecutionState(currentNode.id, 'executed');
      }

      if (pendingWaiting.size > 0) {
        for (const waitingId of pendingWaiting) {
          const waitingNode = nodeMap.get(waitingId);
          if (!waitingNode) continue;
          const status = this.checkNodeReadiness(
            waitingNode,
            edges,
            nodeOutputs,
            portBuffer,
            variables
          );
          if (!status.ready) {
            await this.log(
              sessionId,
              `[ATTESA] ${waitingNode.title} non eseguito: mancano (${status.missing.join(', ')})`
            );
          }
        }
      }

      await this.log(sessionId, `[OK] Esecuzione completata in ${steps} passaggi.`);
      void emit('chat:output', { output: finalOutput ?? lastPayload });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (sessionId) {
          await this.log(sessionId, `[ERR] Esecuzione interrotta dall'utente.`);
        }
        void emit('chat:error', { error: "Esecuzione interrotta dall'utente." });
      } else {
        if (currentNode) {
          this.canvas.setNodeExecutionState(currentNode.id, 'error');
        }
        const message = err instanceof Error ? err.message : String(err);
        if (sessionId) {
          await this.log(sessionId, `[ERR] ${message}`);
        } else {
          console.error(message);
        }
        void emit('chat:error', { error: message });
      }
    } finally {
      if (sessionId) {
        await invoke('finish_os_terminal_session', { sessionId }).catch(() => {});
      }
      void emit('chat:running', { running: false });
      this.canvas.setActiveEdge(null);
      this.stepResolver = null;
      this.abortController = null;
      this.emitState(false, false);
    }
  }

  private waitForUserStep(signal: AbortSignal): Promise<void> {
    this.emitState(true, true);
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        this.emitState(true, false);
        reject(new DOMException('Esecuzione interrotta', 'AbortError'));
        return;
      }

      const onAbort = () => {
        this.stepResolver = null;
        this.emitState(true, false);
        reject(new DOMException('Esecuzione interrotta', 'AbortError'));
      };

      signal.addEventListener('abort', onAbort, { once: true });
      this.stepResolver = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
    });
  }

  private async waitForChatPrompt(
    signal: AbortSignal
  ): Promise<{ prompt: string; modelId?: string }> {
    await invoke('open_chat_window');
    void emit('chat:waiting-prompt');

    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('Esecuzione interrotta', 'AbortError'));
        return;
      }

      let unlistenSubmit: (() => void) | null = null;
      let unlistenReady: (() => void) | null = null;

      const cleanup = () => {
        signal.removeEventListener('abort', onAbort);
        unlistenSubmit?.();
        unlistenReady?.();
      };

      const onAbort = () => {
        cleanup();
        reject(new DOMException('Esecuzione interrotta', 'AbortError'));
      };

      signal.addEventListener('abort', onAbort, { once: true });

      void listen('chat:ready', () => {
        void emit('chat:waiting-prompt');
      }).then((fn) => {
        if (signal.aborted) {
          fn();
        } else {
          unlistenReady = fn;
        }
      });

      void listen<{ prompt: string; modelId?: string }>(
        'chat:submit-prompt',
        (event) => {
          cleanup();
          resolve({
            prompt: event.payload.prompt,
            modelId: event.payload.modelId,
          });
        }
      ).then((fn) => {
        if (signal.aborted) {
          fn();
        } else {
          unlistenSubmit = fn;
        }
      });
    });
  }

  private async waitForPrompt(
    sessionId: string,
    signal: AbortSignal
  ): Promise<string> {
    while (!signal.aborted) {
      const value = await invoke<string | null>('poll_os_terminal_prompt', {
        sessionId,
      });
      if (value !== null) {
        return value;
      }
      await sleep(PROMPT_POLL_MS, signal);
    }
    throw new DOMException('Esecuzione interrotta', 'AbortError');
  }

  private async log(sessionId: string | null, message: string): Promise<void> {
    console.info(message);
    if (!sessionId) return;
    const lines = message.split(/\r?\n/);
    for (const line of lines) {
      await invoke('append_os_terminal_log', { sessionId, line }).catch(() => {});
    }
  }

  private collectInitialVariables(
    nodes: FlowNodeData[],
    edges: FlowEdgeData[]
  ): Record<string, string> {
    const vars: Record<string, string> = {};
    for (const node of nodes) {
      if (node.type === 'variable' && node.variableName?.trim()) {
        const hasIncoming = edges.some((e) => e.targetNodeId === node.id);
        if (!hasIncoming) {
          vars[node.variableName.trim()] = node.variableValue ?? '';
        }
      }
      for (const attached of node.attachedVariables ?? []) {
        const key = attached.name.trim();
        if (key && attached.value !== undefined && attached.value !== '') {
          vars[key] = attached.value;
        }
      }
    }
    return vars;
  }

  private resetNodePorts(nodeId: string, portBuffer: Map<string, string>): void {
    const prefix = `${nodeId}:`;
    for (const key of Array.from(portBuffer.keys())) {
      if (key.startsWith(prefix)) {
        portBuffer.delete(key);
      }
    }
  }

  private canReach(
    fromId: string,
    targetId: string,
    edges: FlowEdgeData[]
  ): boolean {
    if (fromId === targetId) return true;
    const seen = new Set<string>([fromId]);
    const queue = [fromId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const e of edges) {
        if (e.sourceNodeId !== curr) continue;
        if (e.targetNodeId === targetId) return true;
        if (!seen.has(e.targetNodeId)) {
          seen.add(e.targetNodeId);
          queue.push(e.targetNodeId);
        }
      }
    }
    return false;
  }

  private checkNodeReadiness(
    node: FlowNodeData,
    edges: FlowEdgeData[],
    nodeOutputs: Map<string, string>,
    portBuffer: Map<string, string>,
    variables: Record<string, string>
  ): { ready: boolean; missing: string[] } {
    if (node.type === 'input') {
      return { ready: true, missing: [] };
    }

    const missing: string[] = [];
    const hasMainInEdge = edges.some(
      (e) => e.targetNodeId === node.id && e.targetPort === 'in'
    );
    if (hasMainInEdge && !portBuffer.has(`${node.id}:in`)) {
      missing.push('in');
    }

    for (const attached of node.attachedVariables ?? []) {
      const portKey = `${node.id}:${attached.id}`;
      const varEdges = edges.filter(
        (e) => e.targetNodeId === node.id && e.targetPort === attached.id
      );

      if (varEdges.length > 0) {
        if (portBuffer.has(portKey)) continue;

        // Se la sorgente è fuori da cicli con questo blocco e ha già prodotto un valore, riutilizzalo
        const reusableEdge = varEdges.find(
          (e) =>
            nodeOutputs.has(e.sourceNodeId) &&
            !this.canReach(node.id, e.sourceNodeId, edges)
        );
        if (reusableEdge) {
          portBuffer.set(portKey, nodeOutputs.get(reusableEdge.sourceNodeId)!);
          continue;
        }
        missing.push(attached.name || attached.id);
      } else if (node.type === 'if') {
        const hasStaticVal = Boolean(attached.value?.trim());
        const hasVarVal = Boolean(
          attached.name.trim() && variables[attached.name.trim()]?.trim()
        );
        if (!hasStaticVal && !hasVarVal) {
          missing.push(attached.name || attached.id);
        }
      }
    }

    return { ready: missing.length === 0, missing };
  }

  private async fillOutgoingPorts(
    sessionId: string | null,
    sourceNode: FlowNodeData,
    outputValue: string,
    branchPort: string | undefined,
    nodeMap: Map<string, FlowNodeData>,
    edges: FlowEdgeData[],
    variables: Record<string, string>,
    nodeOutputs: Map<string, string>,
    portBuffer: Map<string, string>,
    readyQueue: FlowNodeData[],
    pendingWaiting: Set<string>
  ): Promise<FlowEdgeData | undefined> {
    const outgoing = edges.filter((e) => {
      if (e.sourceNodeId !== sourceNode.id) return false;
      if (
        sourceNode.type === 'input' &&
        sourceNode.projectPathEnabled &&
        e.sourcePort === 'project-path'
      ) {
        return true;
      }
      if (branchPort) {
        if (sourceNode.type === 'if') {
          return (
            e.sourcePort === branchPort || e.sourcePort === `out-${branchPort}`
          );
        }
        if (sourceNode.type === 'input') {
          if (e.sourcePort === branchPort) return true;
          const parentModel = (sourceNode.models ?? []).find((m) =>
            (m.subModels ?? []).some((s) => s.id === branchPort)
          );
          return parentModel ? e.sourcePort === parentModel.id : false;
        }
        return e.sourcePort === branchPort;
      }
      return true;
    });

    let firstTriggeredEdge: FlowEdgeData | undefined;

    for (const edge of outgoing) {
      const edgeValue =
        sourceNode.type === 'input' && edge.sourcePort === 'project-path'
          ? (sourceNode.projectPath ?? '')
          : outputValue;
      portBuffer.set(`${edge.targetNodeId}:${edge.targetPort}`, edgeValue);

      const targetNode = nodeMap.get(edge.targetNodeId);
      if (!targetNode) continue;

      const attachedVar = targetNode.attachedVariables?.find(
        (v) => v.id === edge.targetPort
      );
      const portLabel = attachedVar
        ? attachedVar.name || attachedVar.id
        : edge.targetPort;

      await this.log(
        sessionId,
        `  [RIEMPIMENTO] -> ${targetNode.title} (${portLabel})`
      );

      const status = this.checkNodeReadiness(
        targetNode,
        edges,
        nodeOutputs,
        portBuffer,
        variables
      );
      if (status.ready) {
        pendingWaiting.delete(targetNode.id);
        if (!readyQueue.some((n) => n.id === targetNode.id)) {
          readyQueue.push(targetNode);
        }
        if (!firstTriggeredEdge) {
          firstTriggeredEdge = edge;
        }
      } else {
        if (!pendingWaiting.has(targetNode.id)) {
          pendingWaiting.add(targetNode.id);
          await this.log(
            sessionId,
            `  [ATTESA] ${targetNode.title} attende: ${status.missing.join(', ')}`
          );
        }
      }
    }

    return firstTriggeredEdge;
  }

  private resolveSourceNodeValue(
    sourceNodeId: string,
    nodeMap: Map<string, FlowNodeData>,
    edges: FlowEdgeData[],
    variables: Record<string, string>,
    nodeOutputs: Map<string, string>,
    portBuffer: Map<string, string>,
    currentPayload: string,
    visited: Set<string> = new Set()
  ): string {
    const cached = nodeOutputs.get(sourceNodeId);
    if (cached !== undefined) {
      return cached;
    }
    if (visited.has(sourceNodeId)) {
      return '';
    }
    visited.add(sourceNodeId);

    const sourceNode = nodeMap.get(sourceNodeId);
    if (!sourceNode) return '';

    if (sourceNode.type === 'variable') {
      const hasIncoming = edges.some((e) => e.targetNodeId === sourceNode.id);
      if (hasIncoming) {
        return '';
      }
      const name = sourceNode.variableName?.trim() || sourceNode.id;
      const mutability = sourceNode.variableMutability ?? 'dynamic';
      let resolved = sourceNode.variableValue ?? '';

      if (mutability !== 'static' && !resolved.trim()) {
        const bufferedIn = portBuffer.get(`${sourceNode.id}:in`);
        if (bufferedIn !== undefined) {
          resolved = bufferedIn;
        } else {
          const upEdge = edges.find(
            (e) => e.targetNodeId === sourceNode.id && e.targetPort === 'in'
          );
          if (upEdge) {
            resolved = this.resolveSourceNodeValue(
              upEdge.sourceNodeId,
              nodeMap,
              edges,
              variables,
              nodeOutputs,
              portBuffer,
              currentPayload,
              visited
            );
          } else if (variables[name] !== undefined && variables[name] !== '') {
            resolved = variables[name];
          }
        }
      }

      variables[name] = resolved;
      nodeOutputs.set(sourceNode.id, resolved);
      return resolved;
    }

    if (sourceNode.type === 'text') {
      const resolvedText = this.resolveTextNode(
        sourceNode,
        nodeMap,
        edges,
        variables,
        nodeOutputs,
        portBuffer,
        currentPayload,
        visited
      );
      nodeOutputs.set(sourceNode.id, resolvedText);
      return resolvedText;
    }

    return '';
  }

  private resolveAttachedValue(
    node: FlowNodeData,
    attached: NonNullable<FlowNodeData['attachedVariables']>[number],
    nodeMap: Map<string, FlowNodeData>,
    edges: FlowEdgeData[],
    variables: Record<string, string>,
    nodeOutputs: Map<string, string>,
    portBuffer: Map<string, string>,
    currentPayload: string,
    visited?: Set<string>
  ): string {
    const buffered = portBuffer.get(`${node.id}:${attached.id}`);
    if (buffered !== undefined) {
      return buffered;
    }
    const incomingEdge = edges.find(
      (e) => e.targetNodeId === node.id && e.targetPort === attached.id
    );
    if (incomingEdge) {
      return this.resolveSourceNodeValue(
        incomingEdge.sourceNodeId,
        nodeMap,
        edges,
        variables,
        nodeOutputs,
        portBuffer,
        currentPayload,
        visited
      );
    }
    if (attached.value !== undefined && attached.value !== '') {
      return attached.value;
    }
    const key = attached.name.trim();
    if (key && variables[key] !== undefined) {
      return variables[key];
    }
    return '';
  }

  private resolveTextNode(
    node: FlowNodeData,
    nodeMap: Map<string, FlowNodeData>,
    edges: FlowEdgeData[],
    variables: Record<string, string>,
    nodeOutputs: Map<string, string>,
    portBuffer: Map<string, string>,
    currentPayload: string,
    visited?: Set<string>
  ): string {
    const contextVars: Record<string, string> = {
      ...variables,
      payload: currentPayload,
    };

    for (const attached of node.attachedVariables ?? []) {
      const key = attached.name.trim();
      if (!key) continue;
      contextVars[key] = this.resolveAttachedValue(
        node,
        attached,
        nodeMap,
        edges,
        variables,
        nodeOutputs,
        portBuffer,
        currentPayload,
        visited
      );
    }

    return (node.code ?? '').replace(
      /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
      (_, varName: string) => contextVars[varName] ?? ''
    );
  }

  private async executeNode(
    sessionId: string | null,
    node: FlowNodeData,
    nodeMap: Map<string, FlowNodeData>,
    edges: FlowEdgeData[],
    variables: Record<string, string>,
    nodeOutputs: Map<string, string>,
    portBuffer: Map<string, string>,
    currentPayload: string,
    setPayload: (value: string) => void,
    selectedModelId?: string
  ): Promise<{ branchPort?: string }> {
    switch (node.type) {
      case 'input': {
        variables['prompt'] = currentPayload;
        if (node.projectPathEnabled) {
          variables['projectPath'] = node.projectPath ?? '';
        }
        for (const attached of node.attachedVariables ?? []) {
          if (attached.name.trim()) {
            const val = attached.value ?? currentPayload;
            variables[attached.name.trim()] = val;
          }
        }
        await this.log(
          sessionId,
          `  Prompt Utente = ${currentPayload ? JSON.stringify(currentPayload) : '"" (vuoto)'}`
        );
        const models = node.models ?? [];
        if (models.length > 0) {
          let chosenId: string | undefined;
          let chosenLabel: string | undefined;

          if (selectedModelId) {
            for (const m of models) {
              const subs = m.subModels ?? [];
              if (subs.length > 0) {
                const sub = subs.find((s) => s.id === selectedModelId);
                if (sub) {
                  chosenId = sub.id;
                  chosenLabel = `${m.name} · ${sub.name}`;
                  break;
                }
              } else if (m.id === selectedModelId) {
                chosenId = m.id;
                chosenLabel = m.name;
                break;
              }
            }
          }

          if (!chosenId) {
            const first = models[0];
            const firstSub = first.subModels?.[0];
            if (firstSub) {
              chosenId = firstSub.id;
              chosenLabel = `${first.name} · ${firstSub.name}`;
            } else {
              chosenId = first.id;
              chosenLabel = first.name;
            }
          }

          if (chosenId) {
            await this.log(sessionId, `  Modello selezionato: ${chosenLabel}`);
            return { branchPort: chosenId };
          }
        }
        return {};
      }

      case 'variable': {
        const name = node.variableName?.trim() || node.id;
        const mutability = node.variableMutability ?? 'dynamic';
        const resolved =
          mutability === 'static'
            ? (node.variableValue ?? '')
            : (node.variableValue?.trim() ? node.variableValue : currentPayload);
        variables[name] = resolved;
        setPayload(resolved);
        await this.log(
          sessionId,
          `  Variabile "${name}" (${mutability}) = ${JSON.stringify(resolved)}`
        );
        return {};
      }

      case 'if': {
        let conditionTarget = currentPayload;
        const attachedVar = (node.attachedVariables ?? []).find((v) => {
          const hasBuffered = portBuffer.has(`${node.id}:${v.id}`);
          const hasEdge = edges.some(
            (e) => e.targetNodeId === node.id && e.targetPort === v.id
          );
          return hasBuffered || hasEdge || Boolean(v.value?.trim());
        });
        if (attachedVar) {
          conditionTarget = this.resolveAttachedValue(
            node,
            attachedVar,
            nodeMap,
            edges,
            variables,
            nodeOutputs,
            portBuffer,
            currentPayload
          );
        }

        const result = isTruthyPayload(conditionTarget);
        const branchPort = result ? 'true' : 'false';
        await this.log(
          sessionId,
          `  Condizione If su ${JSON.stringify(conditionTarget)} -> ramo ${branchPort.toUpperCase()}`
        );
        return { branchPort };
      }

      case 'code-executor': {
        const inputs: Record<string, string> = { ...variables, payload: currentPayload };
        for (const attached of node.attachedVariables ?? []) {
          const key = attached.name.trim();
          if (key) {
            inputs[key] = this.resolveAttachedValue(
              node,
              attached,
              nodeMap,
              edges,
              variables,
              nodeOutputs,
              portBuffer,
              currentPayload
            );
          }
        }

        const code = node.code ?? '';
        if (!code.trim()) {
          await this.log(sessionId, '  Code Executor vuoto: passaggio al blocco successivo.');
          return {};
        }

        const res = await this.invokeGoSandbox(code, inputs);
        if (res.stdout.trim()) {
          await this.log(sessionId, `[STDOUT] ${res.stdout.trimEnd()}`);
          setPayload(res.stdout.trim());
        }
        if (res.stderr.trim()) {
          await this.log(sessionId, `[STDERR] ${res.stderr.trimEnd()}`);
        }
        if (!res.success) {
          throw new Error(
            res.goAvailable
              ? `Code Executor terminato con codice ${res.exitCode}.`
              : 'Esecuzione Go non disponibile.'
          );
        }

        return {};
      }

      case 'local-ai': {
        const modelName = node.localModelName?.trim() ?? '';
        if (!modelName) {
          throw new Error(
            'Nessun modello installato sul blocco AI Locale. Clicca sul blocco per sceglierne uno.'
          );
        }

        let thinkingEnabled = false;
        const thinkingVar = (node.attachedVariables ?? []).find(
          (v) => v.id === 'var-thinking' || v.name === 'thinking'
        );
        if (thinkingVar) {
          const rawThinking = this.resolveAttachedValue(
            node,
            thinkingVar,
            nodeMap,
            edges,
            variables,
            nodeOutputs,
            portBuffer,
            currentPayload
          );
          thinkingEnabled = isTruthyPayload(rawThinking);
        }

        let mandatorySkillPrompt = '';
        const skillVar = (node.attachedVariables ?? []).find(
          (v) => v.id === 'var-skill' || v.name === 'skill'
        );
        if (skillVar) {
          const rawSkill = this.resolveAttachedValue(
            node,
            skillVar,
            nodeMap,
            edges,
            variables,
            nodeOutputs,
            portBuffer,
            currentPayload
          ).trim();
          if (rawSkill) {
            mandatorySkillPrompt = `[MANDATORY SKILL INSTRUCTIONS - YOU MUST FOLLOW THESE STRICTLY]\n${rawSkill}\n[END OF MANDATORY SKILL INSTRUCTIONS]`;
          }
        }

        await this.log(
          sessionId,
          `  AI Locale (${modelName}, thinking=${thinkingEnabled ? 'ON' : 'OFF'}${mandatorySkillPrompt ? ', skill=ON' : ''}) <- ${currentPayload ? JSON.stringify(currentPayload) : '"" (vuoto)'}`
        );

        const response = await invoke<string>('run_local_ai_inference', {
          modelName,
          prompt: currentPayload,
          think: thinkingEnabled,
          system: mandatorySkillPrompt || null,
          projectId: this.canvas.getProjectId(),
        });

        const trimmed = response.trim();
        setPayload(trimmed);
        await this.log(sessionId, `[AI] ${trimmed}`);
        return {};
      }

      case 'json-forge': {
        let result: Record<string, unknown> = {};
        const incomingTrimmed = currentPayload.trim();
        if (incomingTrimmed.startsWith('{')) {
          try {
            const parsed = JSON.parse(incomingTrimmed) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              result = { ...(parsed as Record<string, unknown>) };
            }
          } catch {
            // Ignore non-JSON incoming payload
          }
        }

        for (const attached of node.attachedVariables ?? []) {
          const key = attached.name.trim();
          if (!key) continue;

          const rawValue = this.resolveAttachedValue(
            node,
            attached,
            nodeMap,
            edges,
            variables,
            nodeOutputs,
            portBuffer,
            currentPayload
          );

          const trimmedVal = rawValue.trim();
          if (trimmedVal.startsWith('{') || trimmedVal.startsWith('[')) {
            try {
              result[key] = JSON.parse(trimmedVal);
              continue;
            } catch {
              // Keep as string if not valid JSON
            }
          }
          result[key] = rawValue;
        }

        const jsonOutput = JSON.stringify(result, null, 2);
        setPayload(jsonOutput);
        await this.log(sessionId, `[JSON] ${jsonOutput}`);
        return {};
      }

      case 'text': {
        const resolvedText = this.resolveTextNode(
          node,
          nodeMap,
          edges,
          variables,
          nodeOutputs,
          portBuffer,
          currentPayload
        );
        setPayload(resolvedText);
        await this.log(sessionId, `[TESTO] ${JSON.stringify(resolvedText)}`);
        return {};
      }

      case 'models-list': {
        const models = node.models ?? [];
        const chosen =
          (selectedModelId
            ? models.find((m) => m.id === selectedModelId)
            : undefined) ?? models[0];
        if (!chosen) {
          await this.log(sessionId, '  Models List vuoto.');
          return {};
        }
        await this.log(sessionId, `  Modello selezionato: ${chosen.name}`);
        return { branchPort: chosen.id };
      }

      case 'skill': {
        const skillPath = node.skillPath?.trim() ?? '';
        if (!skillPath) {
          throw new Error(
            'Nessun file Skill selezionato sul blocco Skill.'
          );
        }
        const skillContent = await invoke<string>('read_skill_file', {
          path: skillPath,
        });
        setPayload(skillContent);
        await this.log(
          sessionId,
          `[SKILL] Caricato "${skillPath}" (${skillContent.length} caratteri)`
        );
        return {};
      }

      case 'output': {
        await this.log(sessionId, `[OUTPUT] ${JSON.stringify(currentPayload)}`);
        return {};
      }

      default:
        return {};
    }
  }

  private async invokeGoSandbox(
    code: string,
    inputs: Record<string, string>
  ): Promise<SandboxResult> {
    try {
      return await invoke<SandboxResult>('run_go_sandbox', { code, inputs });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        goAvailable: false,
        exitCode: -1,
        stdout: '',
        stderr: `Runtime Tauri non disponibile (${msg}).`,
      };
    }
  }
}
