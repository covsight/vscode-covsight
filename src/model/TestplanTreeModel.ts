import { ClosureRow, GateResult, Score, WaiverUse, blocksGate, countOf, some } from './Closure.js';
import { PlanVerdicts } from './PlanVerdicts.js';
import { ScopeStats, formatPercentage, makeStats } from './CoverageStats.js';
import { Goal, ParsedTestplan, Testpoint, TestpointStatus, computeGoalStatus } from './TestplanModel.js';
import { TestpointCoverage, hasMissingPath, sumStats } from './TestplanLinkage.js';

/**
 * Tree node categories used by the testplan explorer.
 */
export type TestplanNodeKind = 'plan' | 'goal' | 'testpoint' | 'gate' | 'score' | 'waivers' | 'note';

/** How good the news is that a node brings: decides the colour of its icon. */
export type Tone = 'good' | 'exception' | 'open' | 'bad' | 'neutral';

/** What a node shows once the plan is judged. */
export interface NodeText {
  readonly description: string;
  readonly tooltip: string;
  readonly icon: string;
  readonly tone: Tone;
}

/**
 * View-model node rendered in the testplan tree.
 */
export interface TestplanNode {
  readonly nodeId: string;
  readonly kind: TestplanNodeKind;
  readonly label: string;
  readonly status: TestpointStatus;
  readonly stats: ScopeStats | null;
  readonly detail: Goal | Testpoint | ParsedTestplan | GateResult | null;
  readonly children: TestplanNode[];
  /** Missing while no database is open. */
  readonly text?: NodeText;
  /** The verdict on a testpoint. */
  readonly row?: ClosureRow;
}

const STATE_LOOK: Readonly<Record<ClosureRow['state'], { icon: string; tone: Tone }>> = {
  /* eslint-disable @typescript-eslint/naming-convention */
  error: { icon: 'error', tone: 'bad' },
  failing: { icon: 'error', tone: 'bad' },
  not_run: { icon: 'circle-slash', tone: 'open' },
  open: { icon: 'circle-large-outline', tone: 'open' },
  no_test: { icon: 'question', tone: 'open' },
  closed: { icon: 'pass', tone: 'good' },
  tests_only: { icon: 'check', tone: 'good' },
  must_fail: { icon: 'bug', tone: 'exception' },
  deferred: { icon: 'watch', tone: 'exception' },
  na: { icon: 'dash', tone: 'neutral' },
  /* eslint-enable @typescript-eslint/naming-convention */
};

/** How good the news is that a row is in this state. */
export function toneOf(state: ClosureRow['state']): Tone {
  return STATE_LOOK[state].tone;
}

/**
 * Builds hierarchical nodes for a parsed testplan and optional coverage results.
 */
export class TestplanTreeModel {
  constructor(
    private plan: ParsedTestplan,
    private coverages: TestpointCoverage[] | null,
    private verdicts: PlanVerdicts | null = null,
  ) {}

  /**
   * Returns the gates, score and waivers, then the top-level goals and testpoints of the plan.
   */
  getRoots(): TestplanNode[] {
    return [...this.buildSummary(), ...this.buildChildren(this.plan, 'plan')];
  }

  /**
   * Returns child nodes for a plan or goal node.
   *
   * Testpoint nodes are leaves; the nodes above the plan carry their children.
   */
  getChildren(node: TestplanNode): TestplanNode[] {
    if (node.kind === 'plan' || node.kind === 'goal') {
      return this.buildChildren(node.detail as Goal | ParsedTestplan, node.nodeId);
    }
    return node.children;
  }

  /**
   * Finds a goal, testpoint or gate that another tree has shown, after the plan or the database changed.
   *
   * Undefined when it is gone, or when it is not clear which one it is.
   */
  find(shown: TestplanNode): TestplanNode | undefined {
    const all: TestplanNode[] = [];
    const walk = (nodes: TestplanNode[]): void => nodes.forEach((node) => {
      all.push(node);
      walk(node.kind === 'goal' ? this.getChildren(node) : []);
    });
    walk(this.getRoots());
    const same = all.filter((node) => node.kind === shown.kind);
    const only = (nodes: TestplanNode[]): TestplanNode | undefined => nodes.length === 1 ? nodes[0] : undefined;
    return same.find((node) => node.detail === shown.detail)
      ?? only(same.filter((node) => node.nodeId === shown.nodeId))
      ?? only(same.filter((node) => node.label === shown.label));
  }

  /**
   * Maps testpoint status values to built-in VS Code codicon names.
   */
  static getIconForStatus(status: TestpointStatus): string {
    switch (status) {
      case 'complete':
        return 'pass';
      case 'in_progress':
        return 'circle-filled';
      case 'waived':
        return 'circle-slash';
      default:
        return 'circle-outline';
    }
  }

  /**
   * Picks the icon of a node: an error when a coverage path is not in the
   * database, a warning when there was nothing to measure, else its status.
   */
  static getIcon(node: TestplanNode): string {
    if (node.text) {
      return node.text.icon;
    }
    if (node.stats?.problems) {
      return hasMissingPath(node.stats) ? 'error' : 'warning';
    }
    return TestplanTreeModel.getIconForStatus(node.status);
  }

  /**
   * Formats the compact description shown beside each node label.
   */
  static getNodeDescription(node: TestplanNode): string {
    if (node.text) {
      return node.text.description;
    }
    const problems = node.stats?.problems;
    if (problems) {
      return problems.length > 1 ? `${problems[0]} (+${problems.length - 1} more)` : problems[0]!;
    }
    if (node.kind === 'testpoint') {
      return node.stats ? formatPercentage(node.stats) : node.status;
    }
    return node.status;
  }

  /**
   * Produces a tooltip containing status and optional coverage counts.
   */
  static getTooltip(node: TestplanNode): string {
    if (node.text) {
      return node.text.tooltip;
    }
    if (node.stats === null) {
      return `${node.label}
status: ${node.status}`;
    }
    return `${node.label}
status: ${node.status}
covered: ${node.stats.covered}/${node.stats.total} (${formatPercentage(node.stats)})${(node.stats.problems ?? []).map((problem) => `\n${problem}`).join('')}`;
  }

  private buildChildren(detail: Goal | ParsedTestplan, parentId: string): TestplanNode[] {
    const goals = detail.goals.map((goal) => this.buildGoalNode(goal, `${parentId}/goal:${goal.name}`));
    const testpoints = detail.testpoints.map((testpoint) => this.buildTestpointNode(testpoint, `${parentId}/testpoint:${testpoint.name}`));
    return [...goals, ...testpoints];
  }

  private buildGoalNode(goal: Goal, nodeId: string): TestplanNode {
    return {
      nodeId,
      kind: 'goal',
      label: goal.name,
      status: computeGoalStatus(goal),
      stats: this.coverages ? this.computeGoalStats(goal) : null,
      detail: goal,
      children: [],
      text: this.goalText(goal),
    };
  }

  private buildTestpointNode(testpoint: Testpoint, nodeId: string): TestplanNode {
    const row = this.verdicts?.ok ? this.verdicts.rowOf(testpoint) : undefined;
    return {
      nodeId,
      kind: 'testpoint',
      label: testpoint.name,
      status: testpoint.status,
      stats: this.findCoverage(testpoint)?.aggregateStats ?? null,
      detail: testpoint,
      children: [],
      row,
      text: row ? this.rowText(row) : this.noVerdict(testpoint.name),
    };
  }

  /** The nodes above the plan: what the rows add up to. */
  private buildSummary(): TestplanNode[] {
    if (!this.verdicts) {
      return [];
    }
    if (!this.verdicts.ok) {
      return [infoNode('note', 'plan/no-verdicts', 'No verdicts',
        { description: this.verdicts.message, tooltip: this.verdicts.message, icon: 'error', tone: 'bad' })];
    }
    const { gates, score, waivers, notes } = this.verdicts.result;
    return [
      ...gates.map((gate) => this.buildGateNode(gate)),
      buildScoreNode(score, notes),
      ...(waivers.length > 0 || this.verdicts.waiverFile ? [buildWaiversNode(waivers, this.verdicts.waiverFile)] : []),
    ];
  }

  private buildGateNode(gate: GateResult): TestplanNode {
    const nodeId = `gate:${gate.stage}`;
    const rowNodes = (rows: ClosureRow[], parentId: string): TestplanNode[] => rows.map((row, index) =>
      this.buildTestpointNode((this.verdicts as PlanVerdicts & { ok: true }).testpointOf(row), `${parentId}/${index}:${row.testpoint.name}`));

    const exceptions = [...gate.mustFail, ...gate.deferred, ...gate.excused];
    const children = rowNodes(gate.blocking, nodeId);
    if (exceptions.length > 0) {
      children.push(infoNode('note', `${nodeId}/exceptions`, 'Known exceptions', {
        description: `${countOf(exceptions.length, 'row')} that ${exceptions.length === 1 ? 'does' : 'do'} not block`,
        tooltip: 'Rows that do not block this gate because of a must-fail test, a deferral or a waiver, each with its reason',
        icon: 'info', tone: 'exception',
      }, rowNodes(exceptions, `${nodeId}/exceptions`)));
    }
    const names = some(gate.blocking.map((row) => row.testpoint.name));
    const known = exceptions.length > 0 ? ` · ${countOf(exceptions.length, 'known exception')}` : '';
    return {
      ...infoNode('gate', nodeId, `Gate ${gate.stage}`, {
        description: (gate.passed ? `passed · ${countOf(gate.covered, 'row')}` : `blocked by ${gate.blocking.length} of ${countOf(gate.covered, 'row')}: ${names}`) + known,
        tooltip: gate.message,
        icon: gate.passed ? 'pass' : 'error',
        tone: gate.passed ? 'good' : 'bad',
      }, children),
      detail: gate,
    };
  }

  private rowText(row: ClosureRow): NodeText {
    const gates = this.verdicts?.ok ? this.verdicts.result.gates.filter((gate) => gate.blocking.includes(row)) : [];
    const parts = [row.state, row.reason];
    if (row.bins.length > 0 && (row.state === 'no_test' || row.state === 'not_run')) {
      parts.push(`${row.bins.filter((bin) => bin.status === 'hit').length} of ${countOf(row.bins.length, 'bin')} hit`);
    }
    if (gates.length > 0) {
      parts.push(`blocks ${gates[0]!.stage}`);
    }
    const excused = this.verdicts?.ok && this.verdicts.result.gates.some((gate) => gate.excused.includes(row));
    const effect = gates.length > 0 ? `blocks: ${gates.map((gate) => `gate ${gate.stage}`).join(', ')}`
      : blocksGate(row.state) ? 'blocks no gate: the row has no stage'
        : 'blocks no gate';
    return {
      description: parts.join(' · '),
      tooltip: [row.testpoint.name, `state: ${row.state}`, `reason: ${row.reason}`, `stage: ${row.testpoint.stage || 'none'}`, effect].join('\n'),
      ...STATE_LOOK[row.state],
      ...(excused ? { tone: 'exception' as const } : {}),
    };
  }

  /** For a goal: how many of its rows pass, and what the others are. */
  private goalText(goal: Goal): NodeText | undefined {
    const verdicts = this.verdicts;
    if (!verdicts?.ok) {
      return this.noVerdict(goal.name);
    }
    const rows = collectGoalTestpoints(goal).flatMap((testpoint) => verdicts.rowOf(testpoint) ?? []);
    if (rows.length === 0) {
      return { description: 'no rows', tooltip: `${goal.name}\nno rows`, icon: 'dash', tone: 'neutral' };
    }
    const judged = rows.filter((row) => row.state !== 'na');
    const blocking = judged.filter((row) => blocksGate(row.state));
    const counts = new Map<string, number>();
    rows.forEach((row) => counts.set(row.state, (counts.get(row.state) ?? 0) + 1));
    const states = [...counts].map(([state, count]) => `${count} ${state}`).join(', ');
    const worst = blocking.find((row) => STATE_LOOK[row.state].tone === 'bad') ?? blocking[0];
    return {
      description: `${judged.length - blocking.length} of ${countOf(judged.length, 'row')} pass · ${states}`,
      tooltip: [goal.name, states, ...blocking.map((row) => `${row.testpoint.name}: ${row.state}: ${row.reason}`)].join('\n'),
      ...(worst ? STATE_LOOK[worst.state] : STATE_LOOK[judged.length > 0 ? 'closed' : 'na']),
    };
  }

  /** For a plan that could not be judged: never shows what the plan says of itself as a result. */
  private noVerdict(name: string): NodeText | undefined {
    return this.verdicts && !this.verdicts.ok
      ? { description: 'no verdict', tooltip: `${name}\nno verdict: ${this.verdicts.message}`, icon: 'question', tone: 'open' }
      : undefined;
  }

  private computeGoalStats(goal: Goal): ScopeStats {
    const allTestpoints = collectGoalTestpoints(goal);
    const entries = allTestpoints.flatMap((testpoint) => {
      const stats = this.findCoverage(testpoint)?.aggregateStats;
      return stats ? [{ name: testpoint.name, stats }] : [];
    });

    const counts = sumStats(entries.map((entry) => entry.stats));
    const problems = entries.flatMap((entry) => (entry.stats.problems ?? []).map((problem) => `${entry.name}: ${problem}`));
    return makeStats(counts.covered, counts.total, 100, problems);
  }

  private findCoverage(testpoint: Testpoint): TestpointCoverage | undefined {
    // Names may repeat in different goals, so the row itself comes first.
    return this.coverages?.find((coverage) => coverage.testpoint === testpoint)
      ?? this.coverages?.find((coverage) => coverage.testpoint.name === testpoint.name);
  }
}

/** The testpoints of a goal and of the goals below it. */
export function collectGoalTestpoints(goal: Goal): Testpoint[] {
  const result = [...goal.testpoints];
  for (const child of goal.goals) {
    result.push(...collectGoalTestpoints(child));
  }
  return result;
}

function infoNode(kind: TestplanNodeKind, nodeId: string, label: string, text: NodeText, children: TestplanNode[] = []): TestplanNode {
  return { nodeId, kind, label, status: 'planned', stats: null, detail: null, children, text };
}

/** One decimal, like the command, but never 100.0 while a bin is missing. */
function percent(hit: number, total: number): string {
  const text = ((100 * hit) / total).toFixed(1);
  return `${text === '100.0' && hit < total ? '99.9' : text}%`;
}

/** The score, and once more without the waived and infeasible bins when there are any. */
export function scoreText(score: Score): string {
  const without = score.total - score.adjustedTotal;
  const text = score.total > 0 ? `${score.hit} of ${countOf(score.total, 'bin')} hit (${percent(score.hit, score.total)})` : 'no functional coverage';
  return without > 0 && score.adjustedTotal > 0
    ? `${text} · ${percent(score.hit, score.adjustedTotal)} without ${without} waived or infeasible`
    : text;
}

function buildScoreNode(score: Score, notes: string[]): TestplanNode {
  const description = scoreText(score);
  return infoNode('score', 'score', 'Functional coverage', {
    description,
    tooltip: [description, 'All covergroup bins of the database; hits of failing runs do not count.', ...notes].join('\n'),
    icon: 'graph', tone: 'neutral',
  }, notes.map((note, index) => infoNode('note', `score/${index}`, 'Note',
    { description: note, tooltip: note, icon: 'info', tone: 'neutral' })));
}

/** @param file Where the waivers come from, when not from the database. */
function buildWaiversNode(waivers: WaiverUse[], file: string | undefined): TestplanNode {
  const having = (status: WaiverUse['status']): number => waivers.filter((use) => use.status === status).length;
  const counts = (['applied', 'stale', 'unmatched', 'expired', 'revoked'] as const)
    .filter((status) => having(status) > 0).map((status) => `${having(status)} ${status}`).join(', ') || 'none';
  return infoNode('waivers', 'waivers', 'Waivers', {
    description: file ? `${counts} · from ${file.split(/[\\/]/).pop()}` : counts,
    tooltip: `Waivers: ${counts}\nfrom ${file ? `${file}, instead of those stored in the database` : 'the database'}`, icon: 'law', tone: 'neutral',
  }, waivers.map((use, index) => {
    const { id, kind, rationale } = use.waiver;
    const bins = [
      ...(use.bins.length > 0 ? [`${countOf(use.bins.length, 'bin')} ${kind}: ${some(use.bins)}`] : []),
      ...(use.staleBins.length > 0 ? [`${countOf(use.staleBins.length, 'bin')} hit anyway: ${some(use.staleBins)}`] : []),
    ];
    const reason = rationale || 'no reason given';
    return infoNode('note', `waivers/${index}:${id}`, id, {
      description: [use.status, ...bins, reason].join(' · '),
      tooltip: [id, `status: ${use.status}`, ...bins, `reason: ${reason}`].join('\n'),
      icon: use.status === 'applied' ? 'pass' : 'circle-slash',
      tone: use.status === 'applied' ? 'exception' : 'open',
    });
  }));
}
