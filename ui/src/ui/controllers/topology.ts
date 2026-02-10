import type { GatewayBrowserClient } from "../gateway.ts";
import type {
  AgentsListResult,
  ChannelsStatusSnapshot,
  CronJob,
  SkillStatusEntry,
  SkillStatusReport,
} from "../types.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TopologyNodeKind = "channel" | "agent" | "skill" | "external" | "cron";

export type TopologyNode = {
  id: string;
  kind: TopologyNodeKind;
  label: string;
  sublabel?: string;
  emoji?: string;
  status: "ok" | "warn" | "off";
};

export type TopologyEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
};

export type TopologyGraph = {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
};

export type TopologyState = {
  client: GatewayBrowserClient | null;
  connected: boolean;
  topologyLoading: boolean;
  topologyError: string | null;
  topologyGraph: TopologyGraph | null;
};

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

export async function loadTopology(state: TopologyState): Promise<void> {
  if (!state.client || !state.connected) {
    return;
  }
  if (state.topologyLoading) {
    return;
  }
  state.topologyLoading = true;
  state.topologyError = null;
  try {
    const [channels, skills, agents, cron] = await Promise.all([
      state.client.request<ChannelsStatusSnapshot | null>("channels.status", {}),
      state.client.request<SkillStatusReport | undefined>("skills.status", {}),
      state.client.request<AgentsListResult>("agents.list", {}),
      state.client.request<{ jobs?: CronJob[] }>("cron.list", { includeDisabled: false }),
    ]);
    state.topologyGraph = assembleGraph(channels, skills, agents, cron);
  } catch (err) {
    state.topologyError = err instanceof Error ? err.message : String(err);
  } finally {
    state.topologyLoading = false;
  }
}

// ---------------------------------------------------------------------------
// Graph assembly
// ---------------------------------------------------------------------------

/** Map well-known binary names to friendlier external service labels. */
const BIN_LABELS: Record<string, string> = {
  gh: "GitHub",
  glab: "GitLab",
  uv: "Python (uv)",
  node: "Node.js",
  go: "Go",
  brew: "Homebrew",
  gemini: "Gemini CLI",
  ollama: "Ollama",
  summarize: "Summarize CLI",
  sonos: "Sonos",
};

function externalLabel(bin: string): string {
  return BIN_LABELS[bin] ?? bin;
}

function channelStatus(snapshot: ChannelsStatusSnapshot, channelId: string): "ok" | "warn" | "off" {
  const accounts = snapshot.channelAccounts[channelId] ?? [];
  if (accounts.length === 0) {
    return "off";
  }
  if (accounts.some((a) => a.connected)) {
    return "ok";
  }
  if (accounts.some((a) => a.running)) {
    return "warn";
  }
  return "off";
}

function skillNode(skill: SkillStatusEntry): TopologyNode {
  return {
    id: `skill-${skill.skillKey}`,
    kind: "skill",
    label: skill.name,
    sublabel: skill.description,
    emoji: skill.emoji,
    status: skill.eligible ? "ok" : "warn",
  };
}

function assembleGraph(
  channels: ChannelsStatusSnapshot | null | undefined,
  skills: SkillStatusReport | undefined,
  agents: AgentsListResult | undefined,
  cron: { jobs?: CronJob[] } | undefined,
): TopologyGraph {
  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  const externalSeen = new Set<string>();

  // --- Agent (center) ---
  const agentId = agents?.defaultId ?? "main";
  const agent = agents?.agents?.find((a) => a.id === agentId);
  nodes.push({
    id: "agent",
    kind: "agent",
    label: agent?.identity?.name ?? agent?.name ?? "Agent",
    emoji: agent?.identity?.emoji,
    status: "ok",
  });

  // --- Channels (left) ---
  if (channels?.channelOrder) {
    for (const chId of channels.channelOrder) {
      const accounts = channels.channelAccounts[chId] ?? [];
      if (accounts.length === 0) {
        continue;
      }
      const label = channels.channelLabels[chId] ?? chId;
      nodes.push({
        id: `ch-${chId}`,
        kind: "channel",
        label,
        status: channelStatus(channels, chId),
      });
      edges.push({ id: `e-ch-${chId}`, source: `ch-${chId}`, target: "agent" });
    }
  }

  // --- Skills (right) ---
  if (skills?.skills) {
    for (const skill of skills.skills) {
      if (!skill.eligible) {
        continue;
      }
      nodes.push(skillNode(skill));
      edges.push({
        id: `e-skill-${skill.skillKey}`,
        source: "agent",
        target: `skill-${skill.skillKey}`,
      });

      // External services inferred from required binaries
      for (const bin of skill.requirements.bins) {
        const extId = `ext-${bin}`;
        if (!externalSeen.has(extId)) {
          externalSeen.add(extId);
          nodes.push({
            id: extId,
            kind: "external",
            label: externalLabel(bin),
            status: skill.missing.bins.includes(bin) ? "warn" : "ok",
          });
        }
        edges.push({
          id: `e-${skill.skillKey}-${bin}`,
          source: `skill-${skill.skillKey}`,
          target: extId,
        });
      }
    }
  }

  // --- Cron (bottom-left, feeds into agent) ---
  if (cron?.jobs) {
    for (const job of cron.jobs) {
      nodes.push({
        id: `cron-${job.id}`,
        kind: "cron",
        label: job.name,
        sublabel: job.description,
        status: "ok",
      });
      edges.push({ id: `e-cron-${job.id}`, source: `cron-${job.id}`, target: "agent" });
    }
  }

  return { nodes, edges };
}
