export type NativeBlockType = 'input' | 'if' | 'output';
export type FlowNodeType = NativeBlockType | (string & {});

export interface AttachedVariable {
  id: string;
  name: string;
  scope?: VariableScope;
  mutability?: VariableMutability;
  value?: string;
}

export type VariableScope = 'local' | 'global';
export type VariableMutability = 'dynamic' | 'static';

export interface SubModelBranchItem {
  id: string;
  name: string;
}

export interface ModelBranchItem {
  id: string;
  name: string;
  subModels?: SubModelBranchItem[];
}

export interface FlowNodeData {
  id: string;
  type: FlowNodeType;
  title: string;
  x: number;
  y: number;
  description?: string;
  variableName?: string;
  variableScope?: VariableScope;
  variableMutability?: VariableMutability;
  variableValue?: string;
  attachedVariables?: AttachedVariable[];
  models?: ModelBranchItem[];
  projectPathEnabled?: boolean;
  projectPath?: string;
  skillPath?: string;
  code?: string;
  hfModelUrl?: string;
  localModelName?: string;
  localModelDisplayName?: string;
  deletable?: boolean;
}

export interface FlowEdgeData {
  id: string;
  sourceNodeId: string;
  sourcePort: string;
  targetNodeId: string;
  targetPort: string;
}

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

export interface BlockManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: string;
  showInPalette?: boolean;
  ports: {
    in: boolean;
    out: boolean;
  };
  width?: number;
  attachOnly?: boolean;
  attachTargetType?: string;
  attachTargetTypes?: string[];
}

export type PortFactory = (
  nodeId: string,
  portType: 'in' | 'out',
  title: string,
  portId: string
) => HTMLElement;

export interface GlobalVariableOption {
  name: string;
  source: string;
}

export interface BlockRenderContext {
  nodeData: FlowNodeData;
  nodeEl: HTMLElement;
  ports: Map<string, HTMLElement>;
  createPort: PortFactory;
  onEdgesChanged: () => void;
  onRemoveAttachedPort: (nodeId: string, portId: string) => void;
  onOpenEditor: (nodeId: string) => void;
  getGlobalVariables: (excludeNodeId?: string) => GlobalVariableOption[];
}

export interface BlockExtension {
  manifest: BlockManifest;
  renderHeaderBadge?: () => HTMLElement | null;
  renderBody?: (ctx: BlockRenderContext) => HTMLElement | null;
  onClick?: (nodeData: FlowNodeData, ctx: { openCodeEditor: (nodeId: string) => void }) => void;
  onRefresh?: (nodeEl: HTMLElement, nodeData: FlowNodeData) => void;
}

export interface RegisteredBlock extends BlockExtension {
  native: boolean;
}
