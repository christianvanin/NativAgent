import type { FlowEdgeData } from './types';

export interface PendingConnection {
  fromNodeId: string;
  fromPort: 'in' | 'out';
  fromPortId: string;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export type PortLookup = (
  nodeId: string,
  portId: string
) => { x: number; y: number } | null;

interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function segmentsIntersect(a: Segment, b: Segment): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);

  return (
    ccw(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2) !==
      ccw(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2) &&
    ccw(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1) !==
      ccw(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2)
  );
}

function segmentsOverlapClose(a: Segment, b: Segment): boolean {
  const minGap = 10;
  const aHoriz = Math.abs(a.y1 - a.y2) < 1;
  const bHoriz = Math.abs(b.y1 - b.y2) < 1;
  if (aHoriz && bHoriz && Math.abs(a.y1 - b.y1) < minGap) {
    const aMinX = Math.min(a.x1, a.x2);
    const aMaxX = Math.max(a.x1, a.x2);
    const bMinX = Math.min(b.x1, b.x2);
    const bMaxX = Math.max(b.x1, b.x2);
    return aMaxX >= bMinX - minGap && bMaxX >= aMinX - minGap;
  }

  const aVert = Math.abs(a.x1 - a.x2) < 1;
  const bVert = Math.abs(b.x1 - b.x2) < 1;
  if (aVert && bVert && Math.abs(a.x1 - b.x1) < minGap) {
    const aMinY = Math.min(a.y1, a.y2);
    const aMaxY = Math.max(a.y1, a.y2);
    const bMinY = Math.min(b.y1, b.y2);
    const bMaxY = Math.max(b.y1, b.y2);
    return aMaxY >= bMinY - minGap && bMaxY >= aMinY - minGap;
  }

  return false;
}

function countCrossings(candidate: Segment[], existing: Segment[]): number {
  let count = 0;
  for (const s1 of candidate) {
    for (const s2 of existing) {
      if (segmentsIntersect(s1, s2) || segmentsOverlapClose(s1, s2)) {
        count += 1;
      }
    }
  }
  return count;
}

function buildWrapCandidate(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stub: number,
  railY: number
): { d: string; segments: Segment[]; length: number } {
  const r = 14;
  const startOutX = x1 + stub;
  const endInX = x2 - stub;
  const dirY1 = railY > y1 ? 1 : -1;
  const dirY2 = y2 > railY ? 1 : -1;

  const d = [
    `M ${x1} ${y1}`,
    `L ${startOutX - r} ${y1}`,
    `Q ${startOutX} ${y1} ${startOutX} ${y1 + dirY1 * r}`,
    `L ${startOutX} ${railY - dirY1 * r}`,
    `Q ${startOutX} ${railY} ${startOutX - r} ${railY}`,
    `L ${endInX + r} ${railY}`,
    `Q ${endInX} ${railY} ${endInX} ${railY + dirY2 * r}`,
    `L ${endInX} ${y2 - dirY2 * r}`,
    `Q ${endInX} ${y2} ${endInX + r} ${y2}`,
    `L ${x2} ${y2}`,
  ].join(' ');

  const segments: Segment[] = [
    { x1, y1, x2: startOutX, y2: y1 },
    { x1: startOutX, y1, x2: startOutX, y2: railY },
    { x1: startOutX, y1: railY, x2: endInX, y2: railY },
    { x1: endInX, y1: railY, x2: endInX, y2 },
    { x1: endInX, y1: y2, x2, y2 },
  ];

  const length =
    stub * 2 +
    Math.abs(railY - y1) +
    Math.abs(startOutX - endInX) +
    Math.abs(y2 - railY);

  return { d, segments, length };
}

function buildEdgePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  laneIndex: number,
  existingSegments: Segment[]
): { d: string; segments: Segment[] } {
  if (x2 >= x1 + 16) {
    const dx = x2 - x1;
    const offset = Math.min(150, Math.max(44, dx * 0.45));
    const laneShift = (laneIndex % 3) * 8;
    const cx1 = x1 + offset + laneShift;
    const cx2 = x2 - offset + laneShift;
    return {
      d: `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`,
      segments: [{ x1, y1, x2, y2 }],
    };
  }

  // Valuta percorsi sopra, in mezzo (se c'è spazio tra i blocchi) e sotto: sceglie 0 incroci e percorso più corto
  const candidates: { d: string; segments: Segment[]; length: number }[] = [];
  const hasVerticalGap = Math.abs(y2 - y1) >= 110;

  for (let tier = 0; tier < 4; tier++) {
    const stub = 24 + tier * 12;
    const clearance = 56 + tier * 20;

    if (hasVerticalGap) {
      const midOffset = tier === 0 ? 0 : (tier % 2 === 1 ? 1 : -1) * Math.ceil(tier / 2) * 16;
      candidates.push(
        buildWrapCandidate(
          x1,
          y1,
          x2,
          y2,
          stub,
          (y1 + y2) / 2 + midOffset
        )
      );
    }

    candidates.push(
      buildWrapCandidate(
        x1,
        y1,
        x2,
        y2,
        stub,
        Math.min(y1, y2) - clearance
      )
    );
    candidates.push(
      buildWrapCandidate(
        x1,
        y1,
        x2,
        y2,
        stub,
        Math.max(y1, y2) + clearance
      )
    );
  }

  let best = candidates[0];
  let bestScore = Infinity;

  for (const cand of candidates) {
    const crossings = countCrossings(cand.segments, existingSegments);
    const score = crossings * 10000 + cand.length;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return { d: best.d, segments: best.segments };
}

/**
 * Renders all committed flowchart edges and any active connection preview into the SVG layer.
 */
export function renderEdgesSvg(
  edgesEl: SVGSVGElement,
  edges: FlowEdgeData[],
  pending: PendingConnection | null,
  getPortCenter: PortLookup,
  onRemoveEdge: (edgeId: string) => void
): void {
  edgesEl.innerHTML = '';

  const routedSegments: Segment[] = [];

  edges.forEach((edge, index) => {
    const p1 = getPortCenter(edge.sourceNodeId, edge.sourcePort);
    const p2 = getPortCenter(edge.targetNodeId, edge.targetPort);
    if (!p1 || !p2) return;

    const { d, segments } = buildEdgePath(
      p1.x,
      p1.y,
      p2.x,
      p2.y,
      index,
      routedSegments
    );
    routedSegments.push(...segments);

    const group = document.createElementNS(SVG_NS, 'g');
    group.classList.add('canvas-edge');
    group.dataset.edgeId = edge.id;

    const hitPath = document.createElementNS(SVG_NS, 'path');
    hitPath.setAttribute('d', d);
    hitPath.classList.add('canvas-edge__hit');
    hitPath.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      onRemoveEdge(edge.id);
    });
    hitPath.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onRemoveEdge(edge.id);
    });

    const visiblePath = document.createElementNS(SVG_NS, 'path');
    visiblePath.setAttribute('d', d);
    visiblePath.classList.add('canvas-edge__line');

    group.append(hitPath, visiblePath);
    edgesEl.appendChild(group);
  });

  if (pending) {
    const { fromPort, startX, startY, currentX, currentY } = pending;
    const { d } =
      fromPort === 'out'
        ? buildEdgePath(startX, startY, currentX, currentY, 0, routedSegments)
        : buildEdgePath(currentX, currentY, startX, startY, 0, routedSegments);

    const preview = document.createElementNS(SVG_NS, 'path');
    preview.setAttribute('d', d);
    preview.classList.add('canvas-edge__preview');
    edgesEl.appendChild(preview);
  }
}
