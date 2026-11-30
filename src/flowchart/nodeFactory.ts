import { blockRegistry } from './blockRegistry';
import type {
  FlowNodeData,
  GlobalVariableOption,
  PortFactory,
} from './types';

export interface NodeBuildCallbacks {
  createPort: PortFactory;
  onEdgesChanged: () => void;
  onRemoveAttachedPort: (nodeId: string, portId: string) => void;
  onOpenEditor: (nodeId: string) => void;
  getGlobalVariables: (excludeNodeId?: string) => GlobalVariableOption[];
}

/**
 * Builds a flowchart node element using its registered native or extension block definition.
 */
export function buildFlowNodeElement(
  nodeData: FlowNodeData,
  callbacks: NodeBuildCallbacks
): {
  nodeEl: HTMLElement;
  headerEl: HTMLElement;
  ports: Map<string, HTMLElement>;
} {
  const def = blockRegistry.get(nodeData.type);

  const nodeEl = document.createElement('div');
  nodeEl.className = `flow-node flow-node--${nodeData.type}`;
  nodeEl.dataset.nodeId = nodeData.id;
  nodeEl.dataset.deletable = String(nodeData.deletable !== false);
  nodeEl.dataset.native = String(def?.native === true);

  if (def?.manifest.width) {
    nodeEl.style.width = `${def.manifest.width}px`;
  }

  const headerEl = document.createElement('div');
  headerEl.className = 'flow-node__header';

  const titleEl = document.createElement('span');
  titleEl.className = 'flow-node__title';
  titleEl.textContent = nodeData.title;
  headerEl.appendChild(titleEl);

  const badgeEl = def?.renderHeaderBadge?.();
  if (badgeEl) {
    headerEl.appendChild(badgeEl);
  }

  const ports = new Map<string, HTMLElement>();
  const bodyEl = def?.renderBody?.({
    nodeData,
    nodeEl,
    ports,
    createPort: callbacks.createPort,
    onEdgesChanged: callbacks.onEdgesChanged,
    onRemoveAttachedPort: callbacks.onRemoveAttachedPort,
    onOpenEditor: callbacks.onOpenEditor,
    getGlobalVariables: callbacks.getGlobalVariables,
  });

  if (bodyEl) {
    nodeEl.append(headerEl, bodyEl);
  } else {
    nodeEl.appendChild(headerEl);
  }

  if (def?.manifest.ports.in) {
    const inPort = callbacks.createPort(nodeData.id, 'in', 'Ingresso', 'in');
    ports.set('in', inPort);
    nodeEl.appendChild(inPort);
  }

  if (def?.manifest.ports.out) {
    const outPort = callbacks.createPort(nodeData.id, 'out', 'Uscita', 'out');
    if (nodeData.type === 'input' && (nodeData.models?.length ?? 0) > 0) {
      outPort.hidden = true;
    }
    ports.set('out', outPort);
    nodeEl.appendChild(outPort);
  }

  return { nodeEl, headerEl, ports };
}

export function refreshNodeView(nodeEl: HTMLElement, nodeData: FlowNodeData): void {
  blockRegistry.get(nodeData.type)?.onRefresh?.(nodeEl, nodeData);
}
