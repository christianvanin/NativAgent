import { invoke } from '@tauri-apps/api/core';
import type { FlowchartCanvas } from './FlowchartCanvas';
import type { FlowEdgeData, FlowNodeData } from './types';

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
 * Executes a flowchart in sandbox mode, highlighting active nodes/edges
 * on the canvas and streaming logs to the native OS terminal window.
 */
export class WorkflowRunner {
  private canvas: FlowchartCanvas;
  private abortController: AbortController | null = null;
  private onStateChange?: (running: boolean) => void;

  constructor(
    canvas: FlowchartCanvas,
    onStateChange?: (running: boolean) => void
  ) {
    this.canvas = canvas;
    this.onStateChange = onStateChange;
  }

  public isRunning(): boolean {
    return this.abortController !== null;
  }

  public stop(): void {
    if (!this.abortController) return;
    this.abortController.abort();
  }

  public async run(): Promise<void> {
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
    this.onStateChange?.(true);

    let sessionId: string | null = null;
    let currentNode: FlowNodeData | undefined = startNode;
    let steps = 0;

    try {
      sessionId = await invoke<string>('open_os_terminal');
      this.canvas.setNodeExecutionState(startNode.id, 'running');

      const promptValue = await this.waitForPrompt(sessionId, controller.signal);
      const variables = this.collectInitialVariables(nodes);
      let currentPayload = promptValue.trim();

      await this.log(sessionId, `[INFO] Avvio esecuzione workflow in sandbox`);

      while (currentNode) {
        if (controller.signal.aborted) {
          throw new DOMException('Esecuzione interrotta', 'AbortError');
        }

        steps += 1;
        if (steps > MAX_STEPS) {
          throw new Error(
            `Limite massimo di ${MAX_STEPS} passaggi superato (possibile ciclo).`
          );
        }

        this.canvas.setNodeExecutionState(currentNode.id, 'running');
        await this.log(
          sessionId,
          `[STEP ${steps}] ${currentNode.title} (${currentNode.type})`
        );

        await sleep(STEP_DELAY_MS, controller.signal);

        const nextEdge = await this.executeNode(
          sessionId,
          currentNode,
          edges,
          variables,
          currentPayload,
          (nextPayload) => {
            currentPayload = nextPayload;
          }
        );

        this.canvas.setNodeExecutionState(currentNode.id, 'executed');

        if (!nextEdge) {
          this.canvas.setActiveEdge(null);
          break;
        }

        this.canvas.setActiveEdge(nextEdge.id);
        await sleep(140, controller.signal);
        currentNode = nodeMap.get(nextEdge.targetNodeId);
      }

      await this.log(sessionId, `[OK] Esecuzione completata in ${steps} passaggi.`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (sessionId) {
          await this.log(sessionId, `[ERR] Esecuzione interrotta dall'utente.`);
        }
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
      }
    } finally {
      if (sessionId) {
        await invoke('finish_os_terminal_session', { sessionId }).catch(() => {});
      }
      this.canvas.setActiveEdge(null);
      this.abortController = null;
      this.onStateChange?.(false);
    }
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

  private async log(sessionId: string, message: string): Promise<void> {
    const lines = message.split(/\r?\n/);
    for (const line of lines) {
      await invoke('append_os_terminal_log', { sessionId, line }).catch(() => {});
    }
  }

  private collectInitialVariables(nodes: FlowNodeData[]): Record<string, string> {
    const vars: Record<string, string> = {};
    for (const node of nodes) {
      if (node.type === 'variable' && node.variableName?.trim()) {
        vars[node.variableName.trim()] = node.variableValue ?? '';
      }
      for (const attached of node.attachedVariables ?? []) {
        if (attached.name.trim()) {
          vars[attached.name.trim()] = attached.value ?? '';
        }
      }
    }
    return vars;
  }

  private async executeNode(
    sessionId: string,
    node: FlowNodeData,
    edges: FlowEdgeData[],
    variables: Record<string, string>,
    currentPayload: string,
    setPayload: (value: string) => void
  ): Promise<FlowEdgeData | undefined> {
    switch (node.type) {
      case 'input': {
        variables['prompt'] = currentPayload;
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
        return edges.find((e) => e.sourceNodeId === node.id);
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
        return edges.find((e) => e.sourceNodeId === node.id);
      }

      case 'if': {
        const result = isTruthyPayload(currentPayload);
        const branchPort = result ? 'true' : 'false';
        await this.log(
          sessionId,
          `  Condizione If su ${JSON.stringify(currentPayload)} -> ramo ${branchPort.toUpperCase()}`
        );
        return (
          edges.find((e) => e.sourceNodeId === node.id && e.sourcePort === branchPort) ??
          edges.find((e) => e.sourceNodeId === node.id)
        );
      }

      case 'code-executor': {
        const inputs: Record<string, string> = { ...variables, payload: currentPayload };
        for (const attached of node.attachedVariables ?? []) {
          const key = attached.name.trim();
          if (key) {
            inputs[key] = attached.value?.trim()
              ? attached.value
              : (variables[key] ?? currentPayload);
          }
        }

        const code = node.code ?? '';
        if (!code.trim()) {
          await this.log(sessionId, '  Code Executor vuoto: passaggio al blocco successivo.');
          return edges.find((e) => e.sourceNodeId === node.id);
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

        return edges.find((e) => e.sourceNodeId === node.id);
      }

      case 'output': {
        await this.log(sessionId, `[OUTPUT] ${JSON.stringify(currentPayload)}`);
        return edges.find((e) => e.sourceNodeId === node.id);
      }

      default:
        return edges.find((e) => e.sourceNodeId === node.id);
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
