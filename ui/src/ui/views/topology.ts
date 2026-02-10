import { html, nothing, svg } from "lit";
import type {
  TopologyEdge,
  TopologyGraph,
  TopologyNode,
  TopologyNodeKind,
} from "../controllers/topology.ts";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export type TopologyProps = {
  loading: boolean;
  error: string | null;
  graph: TopologyGraph | null;
  onRefresh: () => void;
};

// ---------------------------------------------------------------------------
// Layout constants
// ---------------------------------------------------------------------------

const NODE_W = 172;
const NODE_H = 48;
const COL_GAP = 240;
const ROW_GAP = 20;
const PADDING = 40;

/** Column index for each node kind (left → right). */
const KIND_COL: Record<TopologyNodeKind, number> = {
  channel: 0,
  cron: 0,
  agent: 1,
  skill: 2,
  external: 3,
};

const COL_LABELS = ["Sources", "Agent", "Skills", "Services"];

const KIND_STROKE: Record<TopologyNodeKind, string> = {
  channel: "var(--info)",
  cron: "var(--warn)",
  agent: "var(--accent)",
  skill: "var(--ok)",
  external: "var(--muted)",
};

const STATUS_FILL: Record<string, string> = {
  ok: "var(--ok)",
  warn: "var(--warn)",
  off: "var(--muted-strong)",
};

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

type LayoutNode = TopologyNode & { x: number; y: number };

function layoutNodes(graph: TopologyGraph): { nodes: LayoutNode[]; width: number; height: number } {
  // Group nodes into columns
  const columns = new Map<number, TopologyNode[]>();
  for (const node of graph.nodes) {
    const col = KIND_COL[node.kind] ?? 2;
    const list = columns.get(col) ?? [];
    list.push(node);
    columns.set(col, list);
  }

  const maxCol = Math.max(0, ...columns.keys());
  const laid: LayoutNode[] = [];

  // Compute height per column, track the tallest
  let maxColHeight = 0;
  for (const [, list] of columns) {
    const colHeight = list.length * NODE_H + (list.length - 1) * ROW_GAP;
    maxColHeight = Math.max(maxColHeight, colHeight);
  }

  for (const [col, list] of columns) {
    const colHeight = list.length * NODE_H + (list.length - 1) * ROW_GAP;
    const startY = PADDING + (maxColHeight - colHeight) / 2;
    const x = PADDING + col * (NODE_W + COL_GAP);
    for (let i = 0; i < list.length; i++) {
      laid.push({ ...list[i], x, y: startY + i * (NODE_H + ROW_GAP) });
    }
  }

  const width = PADDING * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP;
  const height = PADDING * 2 + maxColHeight;
  return { nodes: laid, width, height };
}

// ---------------------------------------------------------------------------
// Edge path (cubic bezier)
// ---------------------------------------------------------------------------

function edgePath(src: LayoutNode, tgt: LayoutNode): string {
  const sx = src.x + NODE_W;
  const sy = src.y + NODE_H / 2;
  const tx = tgt.x;
  const ty = tgt.y + NODE_H / 2;
  const cx = (sx + tx) / 2;
  return `M ${sx} ${sy} C ${cx} ${sy}, ${cx} ${ty}, ${tx} ${ty}`;
}

// ---------------------------------------------------------------------------
// SVG fragments
// ---------------------------------------------------------------------------

function renderEdge(edge: TopologyEdge, nodeMap: Map<string, LayoutNode>) {
  const src = nodeMap.get(edge.source);
  const tgt = nodeMap.get(edge.target);
  if (!src || !tgt) {
    return nothing;
  }
  return svg`
    <path
      class="topo-edge"
      d="${edgePath(src, tgt)}"
      fill="none"
      stroke="var(--border-strong)"
      stroke-width="1.5"
    />
  `;
}

function clampLabel(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function renderNodeRect(node: LayoutNode) {
  const stroke = KIND_STROKE[node.kind] ?? "var(--border)";
  const dotFill = STATUS_FILL[node.status] ?? STATUS_FILL.off;
  const label = node.emoji ? `${node.emoji} ${node.label}` : node.label;

  return svg`
    <g class="topo-node" transform="translate(${node.x}, ${node.y})">
      <rect
        width="${NODE_W}"
        height="${NODE_H}"
        rx="8"
        fill="var(--card)"
        stroke="${stroke}"
        stroke-width="1.5"
      />
      <circle cx="14" cy="${NODE_H / 2}" r="3.5" fill="${dotFill}" />
      <text
        x="26"
        y="${NODE_H / 2 + 1}"
        dominant-baseline="middle"
        fill="var(--text-strong)"
        font-size="12"
        font-weight="600"
        font-family="var(--font-body)"
      >${clampLabel(label, 18)}</text>
      ${
        node.sublabel
          ? svg`<title>${node.label}: ${node.sublabel}</title>`
          : svg`<title>${node.label}</title>`
      }
    </g>
  `;
}

function renderColLabels(width: number) {
  const maxCol = COL_LABELS.length - 1;
  return COL_LABELS.map((label, col) => {
    const x = PADDING + col * (NODE_W + COL_GAP) + NODE_W / 2;
    // Only render if column fits within canvas
    if (x > width - PADDING) {
      return nothing;
    }
    return svg`
      <text
        x="${x}"
        y="20"
        text-anchor="middle"
        fill="var(--muted)"
        font-size="10"
        font-weight="500"
        font-family="var(--font-body)"
        text-transform="uppercase"
        letter-spacing="0.04em"
      >${label}</text>
    `;
  });
}

// ---------------------------------------------------------------------------
// Main render
// ---------------------------------------------------------------------------

export function renderTopology(props: TopologyProps) {
  if (props.loading && !props.graph) {
    return html`
      <section class="card"><div class="muted">Loading topology…</div></section>
    `;
  }

  if (props.error) {
    return html`
      <section class="card">
        <div class="callout danger">${props.error}</div>
        <button class="btn" style="margin-top: 12px;" @click=${props.onRefresh}>Retry</button>
      </section>
    `;
  }

  if (!props.graph || props.graph.nodes.length === 0) {
    return html`
      <section class="card">
        <div class="muted">No active channels or eligible skills to display.</div>
        <button class="btn" style="margin-top: 12px;" @click=${props.onRefresh}>Refresh</button>
      </section>
    `;
  }

  const { nodes, width, height } = layoutNodes(props.graph);
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  return html`
    <section class="card">
      <div class="row" style="justify-content: space-between;">
        <div>
          <div class="card-title">Agent Topology</div>
          <div class="card-sub">
            How your agent is wired — channels, skills, and external services.
          </div>
        </div>
        <button class="btn" ?disabled=${props.loading} @click=${props.onRefresh}>
          ${props.loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <div class="topo-canvas" style="margin-top: 16px;">
        <svg
          viewBox="0 0 ${width} ${height}"
          class="topo-svg"
          style="width: 100%; height: auto;"
        >
          ${renderColLabels(width)}
          ${props.graph.edges.map((e) => renderEdge(e, nodeMap))}
          ${nodes.map((n) => renderNodeRect(n))}
        </svg>
      </div>

      <div class="topo-legend">
        <span class="topo-legend-item">
          <span class="topo-legend-dot" style="background: var(--ok);"></span> Connected
        </span>
        <span class="topo-legend-item">
          <span class="topo-legend-dot" style="background: var(--warn);"></span> Degraded
        </span>
        <span class="topo-legend-item">
          <span class="topo-legend-dot" style="background: var(--muted-strong);"></span> Offline
        </span>
      </div>
    </section>
  `;
}
