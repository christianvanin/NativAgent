import {
  attachModelsContainer,
  refreshAttachedModelsView,
} from './attachedModels';
import {
  attachProjectPathContainer,
  refreshAttachedProjectPathView,
} from '../../blocks/project-path';
import {
  attachVariablesContainer,
  refreshAttachedVariablesView,
} from './attachedVariables';
import type { RegisteredBlock } from './types';

/**
 * Core native blocks built into NativAgent: `input`, `if`, and `output`.
 */
export const NATIVE_BLOCKS: RegisteredBlock[] = [
  {
    native: true,
    manifest: {
      id: 'input',
      name: 'Prompt Utente',
      version: '1.0.0',
      author: 'NativAgent Core',
      description: 'Punto di ingresso dinamico del prompt utente.',
      category: 'core',
      showInPalette: false,
      ports: { in: false, out: true },
    },
    renderBody(ctx) {
      ctx.nodeData.attachedVariables ??= [];
      ctx.nodeData.models ??= [];
      attachVariablesContainer(ctx, true);
      attachModelsContainer(ctx);
      attachProjectPathContainer(ctx);
      return null;
    },
    onRefresh(nodeEl) {
      refreshAttachedVariablesView(nodeEl);
      refreshAttachedModelsView(nodeEl);
      refreshAttachedProjectPathView(nodeEl);
    },
  },
  {
    native: true,
    manifest: {
      id: 'if',
      name: 'If',
      version: '1.0.0',
      author: 'NativAgent Core',
      description: 'Biforcazione condizionale True / False in base a una variabile.',
      category: 'core',
      showInPalette: true,
      ports: { in: true, out: false },
      width: 210,
    },
    renderBody(ctx) {
      ctx.nodeData.attachedVariables ??= [];

      const bodyEl = document.createElement('div');
      bodyEl.className = 'flow-node__body flow-node__body--if';

      const trueRow = document.createElement('div');
      trueRow.className = 'if-branch if-branch--true';
      trueRow.innerHTML = '<span class="if-branch__label">True</span>';
      const truePort = ctx.createPort(
        ctx.nodeData.id,
        'out',
        'Uscita True',
        'out-true'
      );
      ctx.ports.set('out-true', truePort);
      trueRow.appendChild(truePort);

      const falseRow = document.createElement('div');
      falseRow.className = 'if-branch if-branch--false';
      falseRow.innerHTML = '<span class="if-branch__label">False</span>';
      const falsePort = ctx.createPort(
        ctx.nodeData.id,
        'out',
        'Uscita False',
        'out-false'
      );
      ctx.ports.set('out-false', falsePort);
      falseRow.appendChild(falsePort);

      attachVariablesContainer(ctx, false);
      bodyEl.append(trueRow, falseRow);
      return bodyEl;
    },
    onRefresh(nodeEl) {
      refreshAttachedVariablesView(nodeEl);
    },
  },
  {
    native: true,
    manifest: {
      id: 'output',
      name: 'Output',
      version: '1.0.0',
      author: 'NativAgent Core',
      description: 'Restituisce il risultato finale del flusso.',
      category: 'core',
      showInPalette: true,
      ports: { in: true, out: false },
    },
  },
];
