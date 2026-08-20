/**
 * Whiteboard → scene graph → prompt text.
 *
 * Excalidraw is a freeform canvas, so nothing in it is semantically labelled.
 * This module reconstructs a component/connection graph from the raw element
 * list, which is what the AI interviewer reads on every turn. Text is far
 * cheaper and lower-latency than shipping a screenshot to a vision model.
 *
 * The element shape is typed structurally rather than imported from
 * `@excalidraw/excalidraw` so this stays importable from server routes.
 */

import type {
  BoardDiff,
  BoardEdge,
  BoardNode,
  BoardNodeKind,
  BoardNote,
  BoardSnapshot,
} from './types';

/** Minimal structural view of an Excalidraw element. */
export interface RawBoardElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  containerId?: string | null;
  startBinding?: { elementId?: string } | null;
  endBinding?: { elementId?: string } | null;
  points?: readonly (readonly number[])[];
  isDeleted?: boolean;
}

export const EMPTY_BOARD: BoardSnapshot = {
  nodes: [],
  edges: [],
  notes: [],
  sketchStrokes: 0,
  version: 0,
  capturedAt: 0,
};

// Serialization caps — system_messages are resent on every LLM request, so the
// board block must stay small enough to not crowd out conversation history.
const MAX_NODES = 40;
const MAX_EDGES = 60;
const MAX_NOTES = 15;
const MAX_NOTE_CHARS = 160;

/** Shapes that become components. Everything else is a connector, note, or sketch. */
const SHAPE_TYPES = new Set(['rectangle', 'ellipse', 'diamond', 'image']);
const CONNECTOR_TYPES = new Set(['arrow', 'line']);

/**
 * Keyword → component kind. Order matters: the first match wins, so more
 * specific technologies must precede the generic words they contain.
 */
const KIND_PATTERNS: [BoardNodeKind, RegExp][] = [
  ['cache', /\b(redis|memcach\w*|cache|caching|cdn cache|varnish)\b/i],
  [
    'database',
    /\b(postgres\w*|mysql|mariadb|sqlite|dynamo\w*|cassandra|mongo\w*|spanner|cockroach\w*|bigtable|rds|aurora|oracle|db|database|datastore|shard\w*|replica)\b/i,
  ],
  [
    'queue',
    /\b(kafka|sqs|rabbit\w*|pubsub|pub\/sub|nats|kinesis|queue|topic|broker|stream|event bus|message bus)\b/i,
  ],
  ['search', /\b(elastic\w*|opensearch|solr|lucene|search index|inverted index|search)\b/i],
  ['cdn', /\b(cdn|cloudfront|fastly|akamai|edge cache|edge pop)\b/i],
  [
    'storage',
    /\b(s3|blob\s?storage|object storage|gcs|minio|file store|filestore|hdfs|storage|bucket)\b/i,
  ],
  [
    'balancer',
    /\b(load\s?balancer|balancer|\blb\b|nginx|haproxy|envoy|alb|nlb|elb|reverse proxy)\b/i,
  ],
  ['gateway', /\b(api\s?gateway|gateway|bff|edge service|ingress|api layer)\b/i],
  [
    'client',
    /\b(client|browser|mobile|android|ios|web app|webapp|frontend|front-end|ui|user|app)\b/i,
  ],
  [
    'analytics',
    /\b(analytics|spark|flink|hadoop|warehouse|snowflake|bigquery|redshift|etl|olap|metrics|monitoring|logging)\b/i,
  ],
  [
    'external',
    /\b(third[- ]party|external|stripe|twilio|sendgrid|payment provider|smtp|push provider|oauth provider)\b/i,
  ],
  [
    'service',
    /\b(service|server|worker|api|microservice|backend|handler|processor|scheduler|cron|job|controller|engine|manager)\b/i,
  ],
];

function inferKind(label: string): BoardNodeKind {
  if (!label.trim()) return 'component';
  for (const [kind, pattern] of KIND_PATTERNS) {
    if (pattern.test(label)) return kind;
  }
  return 'service';
}

function cleanText(value: string | undefined | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** Absolute [x, y] of a connector's first and last point. */
function connectorEndpoints(
  el: RawBoardElement,
): { start: [number, number]; end: [number, number] } | null {
  const points = el.points;
  if (!points || points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || first.length < 2 || last.length < 2) return null;
  return {
    start: [el.x + (first[0] ?? 0), el.y + (first[1] ?? 0)],
    end: [el.x + (last[0] ?? 0), el.y + (last[1] ?? 0)],
  };
}

/**
 * Fallback endpoint resolution for arrows Excalidraw didn't bind.
 *
 * Bindings only exist when the candidate started/ended the arrow while hovering
 * a shape. Hand-drawn arrows that merely *land near* a box carry no binding, so
 * we fall back to geometry: containment first (with slack), then nearest centre
 * within a bounded radius. Anything further away stays null and is reported to
 * the model as a dangling arrow rather than guessed at.
 */
const CONTAINMENT_SLACK = 16;
const NEAREST_RADIUS = 90;

function resolveByGeometry(
  point: [number, number],
  shapes: RawBoardElement[],
): string | null {
  const [px, py] = point;

  for (const shape of shapes) {
    if (
      px >= shape.x - CONTAINMENT_SLACK &&
      px <= shape.x + shape.width + CONTAINMENT_SLACK &&
      py >= shape.y - CONTAINMENT_SLACK &&
      py <= shape.y + shape.height + CONTAINMENT_SLACK
    ) {
      return shape.id;
    }
  }

  let closestId: string | null = null;
  let closestDistance = NEAREST_RADIUS;
  for (const shape of shapes) {
    // Distance to the shape's bounding box, not its centre — a large box whose
    // centre is far away can still be the obvious intended target.
    const dx = Math.max(shape.x - px, 0, px - (shape.x + shape.width));
    const dy = Math.max(shape.y - py, 0, py - (shape.y + shape.height));
    const distance = Math.hypot(dx, dy);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestId = shape.id;
    }
  }
  return closestId;
}

/**
 * Flatten a raw Excalidraw element list into the semantic board graph.
 *
 * `previousVersion` is carried forward and bumped by the caller only when the
 * fingerprint actually changed, so pure drag/move operations don't churn.
 */
export function extractSceneGraph(
  elements: readonly RawBoardElement[],
  version = 0,
): BoardSnapshot {
  const live = elements.filter((el) => !el.isDeleted);

  // Text bound inside a shape or onto an arrow becomes that element's label.
  const labelByContainer = new Map<string, string>();
  for (const el of live) {
    if (el.type === 'text' && el.containerId) {
      const existing = labelByContainer.get(el.containerId);
      const text = cleanText(el.text);
      if (!text) continue;
      labelByContainer.set(
        el.containerId,
        existing ? `${existing} ${text}` : text,
      );
    }
  }

  const shapes = live.filter((el) => SHAPE_TYPES.has(el.type));
  const shapeIds = new Set(shapes.map((s) => s.id));

  const nodes: BoardNode[] = shapes.map((shape) => {
    const label = labelByContainer.get(shape.id) ?? '';
    return {
      id: shape.id,
      kind: inferKind(label),
      label,
      x: Math.round(shape.x),
      y: Math.round(shape.y),
    };
  });

  const edges: BoardEdge[] = [];
  const seenEdges = new Set<string>();
  for (const el of live) {
    if (!CONNECTOR_TYPES.has(el.type)) continue;

    const endpoints = connectorEndpoints(el);
    let fromId = el.startBinding?.elementId ?? null;
    let toId = el.endBinding?.elementId ?? null;

    if (fromId && !shapeIds.has(fromId)) fromId = null;
    if (toId && !shapeIds.has(toId)) toId = null;

    if (endpoints) {
      if (!fromId) fromId = resolveByGeometry(endpoints.start, shapes);
      if (!toId) toId = resolveByGeometry(endpoints.end, shapes);
    }

    // A connector looping back to the same box carries no information.
    if (fromId && toId && fromId === toId) continue;
    if (!fromId && !toId) continue;

    const label = labelByContainer.get(el.id) ?? '';
    const key = `${fromId ?? '?'}->${toId ?? '?'}:${label.toLowerCase()}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);

    edges.push({ id: el.id, fromId, toId, label });
  }

  const notes: BoardNote[] = live
    .filter((el) => el.type === 'text' && !el.containerId)
    .map((el) => ({ id: el.id, text: cleanText(el.text) }))
    .filter((note) => note.text.length > 0);

  const sketchStrokes = live.filter((el) => el.type === 'freedraw').length;

  return {
    nodes,
    edges,
    notes,
    sketchStrokes,
    version,
    capturedAt: Date.now(),
  };
}

/**
 * Stable identity of a board's *meaning*, ignoring geometry.
 *
 * Moving a box around must not trigger a context push — only adding, removing,
 * relabelling, or rewiring should.
 */
export function boardFingerprint(board: BoardSnapshot): string {
  const nodes = board.nodes
    .map((n) => `${n.id}|${n.kind}|${n.label.toLowerCase()}`)
    .sort();
  const edges = board.edges
    .map((e) => `${e.fromId ?? '?'}>${e.toId ?? '?'}|${e.label.toLowerCase()}`)
    .sort();
  const notes = board.notes.map((n) => n.text.toLowerCase()).sort();
  return JSON.stringify([nodes, edges, notes, board.sketchStrokes]);
}

function edgeText(
  edge: BoardEdge,
  nodeById: Map<string, BoardNode>,
): { from: string; to: string; label: string } {
  const name = (id: string | null) => {
    if (!id) return '(nothing)';
    const node = nodeById.get(id);
    if (!node) return '(nothing)';
    return node.label || `unlabeled ${node.kind}`;
  };
  return { from: name(edge.fromId), to: name(edge.toId), label: edge.label };
}

/** Compute what changed between two snapshots. */
export function diffBoards(
  previous: BoardSnapshot,
  next: BoardSnapshot,
): BoardDiff {
  const prevNodes = new Map(previous.nodes.map((n) => [n.id, n]));
  const nextNodes = new Map(next.nodes.map((n) => [n.id, n]));

  const addedNodes: BoardNode[] = [];
  const renamedNodes: { from: string; to: string }[] = [];
  for (const [id, node] of nextNodes) {
    const before = prevNodes.get(id);
    if (!before) {
      // A box drawn empty and labelled a moment later would otherwise report
      // twice (once as added-unlabeled, once as renamed). Only announce it
      // once it has a label, or if it stays empty long enough to matter.
      addedNodes.push(node);
    } else if (before.label !== node.label && node.label) {
      renamedNodes.push({ from: before.label || '(unlabeled)', to: node.label });
    }
  }

  const removedNodes: BoardNode[] = [];
  for (const [id, node] of prevNodes) {
    if (!nextNodes.has(id)) removedNodes.push(node);
  }

  const edgeKey = (e: { from: string; to: string; label: string }) =>
    `${e.from}>${e.to}|${e.label}`;

  const prevEdges = new Map(
    previous.edges.map((e) => {
      const t = edgeText(e, prevNodes);
      return [edgeKey(t), t];
    }),
  );
  const nextEdges = new Map(
    next.edges.map((e) => {
      const t = edgeText(e, nextNodes);
      return [edgeKey(t), t];
    }),
  );

  const addedEdges = [...nextEdges].filter(([k]) => !prevEdges.has(k)).map(([, v]) => v);
  const removedEdges = [...prevEdges].filter(([k]) => !nextEdges.has(k)).map(([, v]) => v);

  const prevNoteText = new Set(previous.notes.map((n) => n.text));
  const addedNotes = next.notes
    .map((n) => n.text)
    .filter((text) => !prevNoteText.has(text));

  return {
    addedNodes,
    removedNodes,
    renamedNodes,
    addedEdges,
    removedEdges,
    addedNotes,
  };
}

/** True when a diff contains something worth interrupting the candidate over. */
export function isSubstantiveDiff(diff: BoardDiff | null): boolean {
  if (!diff) return false;
  const namedAdds = diff.addedNodes.filter((n) => n.label).length;
  return (
    namedAdds > 0 ||
    diff.renamedNodes.length > 0 ||
    diff.addedEdges.length > 0 ||
    diff.addedNotes.length > 0
  );
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Render the board as the text block injected into the agent's system prompt. */
export function serializeBoard(board: BoardSnapshot): string {
  if (
    board.nodes.length === 0 &&
    board.notes.length === 0 &&
    board.sketchStrokes === 0
  ) {
    return 'WHITEBOARD (v0): empty. The candidate has not drawn anything yet.';
  }

  const nodeById = new Map(board.nodes.map((n) => [n.id, n]));
  const lines: string[] = [`WHITEBOARD (v${board.version}):`];

  const shownNodes = board.nodes.slice(0, MAX_NODES);
  if (shownNodes.length > 0) {
    lines.push(`Components (${board.nodes.length}):`);
    for (const node of shownNodes) {
      lines.push(
        `- ${node.label || '(UNLABELED BOX — candidate drew it but typed no name)'} [${node.kind}]`,
      );
    }
    if (board.nodes.length > shownNodes.length) {
      lines.push(`- …and ${board.nodes.length - shownNodes.length} more`);
    }
  }

  const shownEdges = board.edges.slice(0, MAX_EDGES);
  if (shownEdges.length > 0) {
    lines.push(`Connections (${board.edges.length}):`);
    for (const edge of shownEdges) {
      const t = edgeText(edge, nodeById);
      lines.push(
        t.label
          ? `- ${t.from} --${t.label}--> ${t.to}`
          : `- ${t.from} --> ${t.to}`,
      );
    }
  }

  // Isolated components are one of the most reliable "ask about this" signals.
  const connected = new Set<string>();
  for (const edge of board.edges) {
    if (edge.fromId) connected.add(edge.fromId);
    if (edge.toId) connected.add(edge.toId);
  }
  const orphans = board.nodes
    .filter((n) => !connected.has(n.id) && n.label)
    .map((n) => n.label);
  if (orphans.length > 0 && board.edges.length > 0) {
    lines.push(`Not connected to anything: ${orphans.join(', ')}`);
  }

  if (board.notes.length > 0) {
    lines.push(`Text notes (${board.notes.length}):`);
    for (const note of board.notes.slice(0, MAX_NOTES)) {
      lines.push(`- "${truncate(note.text, MAX_NOTE_CHARS)}"`);
    }
  }

  if (board.sketchStrokes > 0) {
    lines.push(
      `Freehand strokes: ${board.sketchStrokes} (you cannot read these — if they look important, ask the candidate to explain or label them).`,
    );
  }

  return lines.join('\n');
}

/** Render the diff as the "just changed" block. Empty string when nothing changed. */
export function serializeDiff(diff: BoardDiff | null): string {
  if (!diff) return '';
  const lines: string[] = [];

  for (const node of diff.addedNodes) {
    lines.push(`+ added ${node.label ? `"${node.label}"` : 'an unlabeled box'} [${node.kind}]`);
  }
  for (const rename of diff.renamedNodes) {
    lines.push(`~ renamed "${rename.from}" to "${rename.to}"`);
  }
  for (const edge of diff.addedEdges) {
    lines.push(
      edge.label
        ? `+ connected ${edge.from} --${edge.label}--> ${edge.to}`
        : `+ connected ${edge.from} --> ${edge.to}`,
    );
  }
  for (const note of diff.addedNotes) {
    lines.push(`+ wrote note: "${truncate(note, MAX_NOTE_CHARS)}"`);
  }
  for (const node of diff.removedNodes) {
    if (node.label) lines.push(`- deleted "${node.label}"`);
  }
  for (const edge of diff.removedEdges) {
    lines.push(`- removed connection ${edge.from} --> ${edge.to}`);
  }

  if (lines.length === 0) return '';
  return ['CHANGED SINCE YOUR LAST TURN:', ...lines.slice(0, 12)].join('\n');
}
