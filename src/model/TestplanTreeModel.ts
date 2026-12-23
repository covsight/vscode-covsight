import { ScopeStats, formatPercentage, makeStats } from './CoverageStats.js';
import { Goal, ParsedTestplan, Testpoint, TestpointStatus, computeGoalStatus } from './TestplanModel.js';
import { TestpointCoverage, hasMissingPath, sumStats } from './TestplanLinkage.js';

/**
 * Tree node categories used by the testplan explorer.
 */
export type TestplanNodeKind = 'plan' | 'goal' | 'testpoint';

/**
 * View-model node rendered in the testplan tree.
 */
export interface TestplanNode {
  readonly nodeId: string;
  readonly kind: TestplanNodeKind;
  readonly label: string;
  readonly status: TestpointStatus;
  readonly stats: ScopeStats | null;
  readonly detail: Goal | Testpoint | ParsedTestplan;
  readonly children: TestplanNode[];
}

/**
 * Builds hierarchical nodes for a parsed testplan and optional coverage results.
 */
export class TestplanTreeModel {
  constructor(private plan: ParsedTestplan, private coverages: TestpointCoverage[] | null) {}

  /**
   * Returns the top-level goal and testpoint nodes for the loaded plan.
   */
  getRoots(): TestplanNode[] {
    return this.buildChildren(this.plan, 'plan');
  }

  /**
   * Returns child nodes for a plan or goal node.
   *
   * Testpoint nodes are leaves and therefore always return an empty array.
   */
  getChildren(node: TestplanNode): TestplanNode[] {
    if (node.kind === 'testpoint') {
      return [];
    }
    if (node.kind === 'plan' || node.kind === 'goal') {
      return this.buildChildren(node.detail as Goal | ParsedTestplan, node.nodeId);
    }
    return [];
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
    if (node.stats?.problems) {
      return hasMissingPath(node.stats) ? 'error' : 'warning';
    }
    return TestplanTreeModel.getIconForStatus(node.status);
  }

  /**
   * Formats the compact description shown beside each node label.
   */
  static getNodeDescription(node: TestplanNode): string {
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
    };
  }

  private buildTestpointNode(testpoint: Testpoint, nodeId: string): TestplanNode {
    return {
      nodeId,
      kind: 'testpoint',
      label: testpoint.name,
      status: testpoint.status,
      stats: this.findCoverage(testpoint)?.aggregateStats ?? null,
      detail: testpoint,
      children: [],
    };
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

function collectGoalTestpoints(goal: Goal): Testpoint[] {
  const result = [...goal.testpoints];
  for (const child of goal.goals) {
    result.push(...collectGoalTestpoints(child));
  }
  return result;
}
