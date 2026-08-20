/**
 * Contract checks for the whiteboard → scene graph pipeline.
 *
 * This is the AI interviewer's eyesight: if extraction is wrong, the agent
 * confidently discusses a diagram the candidate never drew. Excalidraw gives us
 * a freeform element list with no semantics, so the reconstruction — especially
 * arrows the user drew *near* a box rather than bound to it — is worth pinning
 * down.
 */

import {
  boardFingerprint,
  diffBoards,
  extractSceneGraph,
  isSubstantiveDiff,
  serializeBoard,
  serializeDiff,
  type RawBoardElement,
} from '../lib/interview/board';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

/** Terse builders so each case reads as the diagram it represents. */
function box(
  id: string,
  x: number,
  y: number,
  width = 120,
  height = 60,
): RawBoardElement {
  return { id, type: 'rectangle', x, y, width, height };
}

function label(id: string, containerId: string, text: string): RawBoardElement {
  return {
    id,
    type: 'text',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    text,
    containerId,
  };
}

function arrow(
  id: string,
  from: [number, number],
  to: [number, number],
  bindings?: { start?: string; end?: string },
): RawBoardElement {
  return {
    id,
    type: 'arrow',
    x: from[0],
    y: from[1],
    width: Math.abs(to[0] - from[0]),
    height: Math.abs(to[1] - from[1]),
    points: [
      [0, 0],
      [to[0] - from[0], to[1] - from[1]],
    ],
    startBinding: bindings?.start ? { elementId: bindings.start } : null,
    endBinding: bindings?.end ? { elementId: bindings.end } : null,
  };
}

function verifyComponentsAndLabels() {
  const graph = extractSceneGraph([
    box('a', 0, 0),
    label('a-t', 'a', 'Mobile App'),
    box('b', 300, 0),
    label('b-t', 'b', 'Redis'),
    box('c', 600, 0), // deliberately unlabeled
    { ...box('d', 900, 0), isDeleted: true },
    label('d-t', 'd', 'Deleted Service'),
  ]);

  assert(graph.nodes.length === 3, 'deleted elements must be dropped');

  const byLabel = new Map(graph.nodes.map((n) => [n.label, n]));
  assert(
    byLabel.get('Mobile App')?.kind === 'client',
    'a box labelled "Mobile App" should classify as a client',
  );
  assert(
    byLabel.get('Redis')?.kind === 'cache',
    'a box labelled "Redis" should classify as a cache',
  );

  const unlabeled = graph.nodes.find((n) => n.label === '');
  assert(unlabeled, 'an unlabeled box must still be reported');
  assert(
    serializeBoard(graph).includes('UNLABELED BOX'),
    'unlabeled boxes must be called out — they are a prompt to ask the candidate',
  );
}

function verifyKindInference() {
  const labels = [
    'Postgres',
    'User DB',
    'Kafka',
    'API Gateway',
    'Load Balancer',
  ];

  const graph = extractSceneGraph(
    labels.flatMap((text, index) => [
      box(`n${index}`, index * 200, 0),
      label(`n${index}-t`, `n${index}`, text),
    ]),
  );

  const kindOf = (text: string) =>
    graph.nodes.find((n) => n.label === text)?.kind;

  assert(kindOf('Postgres') === 'database', 'Postgres → database');
  assert(kindOf('User DB') === 'database', 'User DB → database');
  assert(kindOf('Kafka') === 'queue', 'Kafka → queue');
  assert(kindOf('API Gateway') === 'gateway', 'API Gateway → gateway');
  assert(
    kindOf('Load Balancer') === 'balancer',
    'Load Balancer → balancer (must beat the generic "service" catch-all)',
  );
}

function verifyBoundArrows() {
  const graph = extractSceneGraph([
    box('a', 0, 0),
    label('a-t', 'a', 'API Service'),
    box('b', 300, 0),
    label('b-t', 'b', 'Postgres'),
    arrow('e1', [120, 30], [300, 30], { start: 'a', end: 'b' }),
    label('e1-t', 'e1', 'writes'),
  ]);

  assert(graph.edges.length === 1, 'one connector should produce one edge');
  const [edge] = graph.edges;
  assert(edge.fromId === 'a' && edge.toId === 'b', 'bindings must be honoured');
  assert(edge.label === 'writes', 'arrow labels must be captured');

  const text = serializeBoard(graph);
  assert(
    text.includes('API Service --writes--> Postgres'),
    `labelled edge should serialize with its label, got:\n${text}`,
  );
}

/**
 * The case that motivated geometric fallback: Excalidraw only records a binding
 * when the arrow was started/ended while hovering a shape. An arrow drawn
 * freehand between two boxes has no bindings at all.
 */
function verifyUnboundArrowInference() {
  const graph = extractSceneGraph([
    box('a', 0, 0), // spans x 0-120, y 0-60
    label('a-t', 'a', 'Web Client'),
    box('b', 300, 0), // spans x 300-420, y 0-60
    label('b-t', 'b', 'API Gateway'),
    // Endpoints land in the gap near each box, bound to neither.
    arrow('e1', [130, 30], [292, 30]),
  ]);

  assert(
    graph.edges.length === 1,
    'an unbound arrow between two boxes must still yield an edge',
  );
  assert(
    graph.edges[0].fromId === 'a' && graph.edges[0].toId === 'b',
    'unbound arrow endpoints must resolve to the nearest boxes',
  );
}

/** An arrow to nowhere must not be silently attached to a distant box. */
function verifyDanglingArrowNotGuessed() {
  const graph = extractSceneGraph([
    box('a', 0, 0),
    label('a-t', 'a', 'Service'),
    // Ends far outside the nearest-neighbour radius.
    arrow('e1', [130, 30], [900, 700]),
  ]);

  assert(graph.edges.length === 1, 'the dangling arrow should still be listed');
  assert(graph.edges[0].fromId === 'a', 'the anchored end should resolve');
  assert(
    graph.edges[0].toId === null,
    'a far-away endpoint must stay null rather than being guessed',
  );
  assert(
    serializeBoard(graph).includes('(nothing)'),
    'dangling ends should be visible to the interviewer as incomplete',
  );
}

function verifyNotesAndSketches() {
  const graph = extractSceneGraph([
    {
      id: 't1',
      type: 'text',
      x: 0,
      y: 400,
      width: 200,
      height: 20,
      text: '100M writes/day',
    },
    { id: 'f1', type: 'freedraw', x: 0, y: 0, width: 50, height: 50 },
    { id: 'f2', type: 'freedraw', x: 0, y: 0, width: 50, height: 50 },
  ]);

  assert(graph.notes.length === 1, 'free text should become a note');
  assert(graph.notes[0].text === '100M writes/day', 'note text preserved');
  assert(graph.sketchStrokes === 2, 'freehand strokes should be counted');

  const text = serializeBoard(graph);
  assert(
    text.includes('Freehand strokes: 2'),
    'the model must be told freehand content exists but is unreadable',
  );
}

function verifyOrphanDetection() {
  const graph = extractSceneGraph([
    box('a', 0, 0),
    label('a-t', 'a', 'Client'),
    box('b', 300, 0),
    label('b-t', 'b', 'API'),
    box('c', 600, 300),
    label('c-t', 'c', 'Elasticsearch'),
    arrow('e1', [120, 30], [300, 30], { start: 'a', end: 'b' }),
  ]);

  const text = serializeBoard(graph);
  assert(
    text.includes('Not connected to anything: Elasticsearch'),
    `isolated components must be surfaced, got:\n${text}`,
  );
}

/** Dragging a box changes the element list but not the design. */
function verifyFingerprintIgnoresPosition() {
  const before = extractSceneGraph([
    box('a', 0, 0),
    label('a-t', 'a', 'Cache'),
  ]);
  const after = extractSceneGraph([
    box('a', 640, 480),
    label('a-t', 'a', 'Cache'),
  ]);

  assert(
    boardFingerprint(before) === boardFingerprint(after),
    'moving a box must not count as a board change',
  );

  const renamed = extractSceneGraph([
    box('a', 0, 0),
    label('a-t', 'a', 'Redis Cache'),
  ]);
  assert(
    boardFingerprint(before) !== boardFingerprint(renamed),
    'relabelling a box must count as a board change',
  );
}

function verifyDiff() {
  const before = extractSceneGraph(
    [box('a', 0, 0), label('a-t', 'a', 'API Service')],
    1,
  );
  const after = extractSceneGraph(
    [
      box('a', 0, 0),
      label('a-t', 'a', 'API Service'),
      box('b', 300, 0),
      label('b-t', 'b', 'Redis'),
      arrow('e1', [120, 30], [300, 30], { start: 'a', end: 'b' }),
    ],
    2,
  );

  const diff = diffBoards(before, after);
  assert(diff.addedNodes.length === 1, 'one component was added');
  assert(diff.addedNodes[0].label === 'Redis', 'the added component is Redis');
  assert(diff.addedEdges.length === 1, 'one connection was added');
  assert(isSubstantiveDiff(diff), 'adding a labelled box is substantive');

  const text = serializeDiff(diff);
  assert(
    text.includes('+ added "Redis" [cache]'),
    `diff should name the addition, got:\n${text}`,
  );
  assert(
    text.includes('+ connected API Service --> Redis'),
    `diff should name the new connection, got:\n${text}`,
  );

  assert(
    !isSubstantiveDiff(diffBoards(after, after)),
    'an unchanged board must not be substantive',
  );
}

function verifyEmptyBoard() {
  const graph = extractSceneGraph([]);
  assert(
    serializeBoard(graph).includes('empty'),
    'an empty board must be described as empty, not omitted',
  );
  assert(serializeDiff(null) === '', 'a null diff serializes to nothing');
}

async function main() {
  verifyComponentsAndLabels();
  verifyKindInference();
  verifyBoundArrows();
  verifyUnboundArrowInference();
  verifyDanglingArrowNotGuessed();
  verifyNotesAndSketches();
  verifyOrphanDetection();
  verifyFingerprintIgnoresPosition();
  verifyDiff();
  verifyEmptyBoard();
  console.log('Board extraction checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
