import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NcdbReader, type MemUCIS } from '@covsight/core';
import { judgePlan } from '../PlanVerdicts';
import { DEFAULT_FILTER_OPTIONS } from '../CoverageStats';
import { computeTestpointCoverages } from '../TestplanLinkage';
import { parseTestplan } from '../TestplanModel';
import { parseWaiverFile } from '../WaiverFile';
import { TestplanTreeModel, type TestplanNode } from '../TestplanTreeModel';
import { MINIMAL_TESTPLAN_YAML, NESTED_GOALS_YAML } from './fixtures/testplans';
import { buildDbWithSpecialBins, buildFullCoverageDb, buildSimpleCovergroup } from './fixtures/builders';

describe('TestplanTreeModel', () => {
  describe('getRoots without coverage data', () => {
    it('returns goal nodes, testpoint nodes, mixed roots, and null stats', () => {
      const goalsOnly = parseTestplan(NESTED_GOALS_YAML, '/plans/goals.testplan');
      if (!goalsOnly.ok) {
        throw new Error('Expected goals-only plan to parse');
      }
      const goalRoots = new TestplanTreeModel(goalsOnly.plan, null).getRoots();
      expect(goalRoots.map((node) => node.kind)).toEqual(['goal']);
      expect(goalRoots[0]?.stats).toBeNull();

      const testpointsOnly = parseTestplan(MINIMAL_TESTPLAN_YAML, '/plans/testpoints.testplan');
      if (!testpointsOnly.ok) {
        throw new Error('Expected testpoints-only plan to parse');
      }
      expect(new TestplanTreeModel(testpointsOnly.plan, null).getRoots().map((node) => node.kind)).toEqual(['testpoint']);

      const mixed = parseTestplan(`
      goals:
        - name: goal
          testpoints: []
      testpoints:
        - { name: tp, status: planned, coverage: [] }
      `, '/plans/mixed.testplan');
      if (!mixed.ok) {
        throw new Error('Expected mixed plan to parse');
      }
      expect(new TestplanTreeModel(mixed.plan, null).getRoots().map((node) => node.kind)).toEqual(['goal', 'testpoint']);
    });
  });

  describe('getRoots with coverage data', () => {
    it('populates stats from TestpointCoverage objects', () => {
      const parsed = parseTestplan(`
      testpoints:
        - name: tp_hit
          status: complete
          coverage:
            - { type: coverpoint, path: top.cg1.cp1 }
        - name: tp_miss
          status: planned
          coverage:
            - { type: coverpoint, path: top.missing }
      `, '/plans/coverage.testplan');
      if (!parsed.ok) {
        throw new Error('Expected coverage plan to parse');
      }
      const coverages = computeTestpointCoverages(parsed.plan, buildSimpleCovergroup(), DEFAULT_FILTER_OPTIONS);
      const roots = new TestplanTreeModel(parsed.plan, coverages).getRoots();

      expect(roots[0]?.stats).toMatchObject({ covered: 1, total: 2, percentage: 50 });
      expect(roots[1]?.stats).toMatchObject({ covered: 0, total: 0, isMet: false });
    });

    function open(yaml: string, db = buildFullCoverageDb()) {
      const parsed = parseTestplan(yaml, '/plans/errors.testplan');
      if (!parsed.ok) {
        throw new Error('Expected plan to parse');
      }
      return new TestplanTreeModel(parsed.plan, computeTestpointCoverages(parsed.plan, db, { ...DEFAULT_FILTER_OPTIONS, coverageGoal: 0 }));
    }

    it('never meets a row with a missing path, nor the goals above it', () => {
      const model = open(`
      goals:
        - name: outer
          goals:
            - name: inner
              testpoints:
                - name: half
                  status: complete
                  coverage:
                    - { type: coverpoint, path: top.cg1.cp1 }
                    - { type: coverpoint, path: no.such.group }
      `);
      const outer = model.getRoots()[0]!;
      const inner = model.getChildren(outer)[0]!;
      const row = model.getChildren(inner)[0]!;

      for (const node of [outer, inner, row]) {
        expect(node.stats).toMatchObject({ covered: 2, total: 2, isMet: false });
        expect(TestplanTreeModel.getIcon(node)).toBe('error');
        expect(TestplanTreeModel.getTooltip(node)).toContain('not in the database: no.such.group');
      }
      expect(TestplanTreeModel.getNodeDescription(row)).toBe('not in the database: no.such.group');
      expect(TestplanTreeModel.getNodeDescription(outer)).toBe('half: not in the database: no.such.group');
    });

    it('says when there is nothing to measure', () => {
      const [none, filtered] = open(`
      testpoints:
        - { name: none, status: complete, coverage: [] }
        - { name: filtered, status: complete, coverage: [{ type: coverpoint, path: top.cg1.cp1 }] }
      `, buildDbWithSpecialBins()).getRoots();

      for (const node of [none!, filtered!]) {
        expect(node.stats?.isMet).toBe(false);
        expect(TestplanTreeModel.getIcon(node)).toBe('warning');
        expect(TestplanTreeModel.getNodeDescription(node)).toMatch(/^nothing to measure/);
      }
    });

    it('keeps rows of the same name in different goals apart', () => {
      const model = open(`
      goals:
        - { name: a, testpoints: [{ name: tp, status: planned, coverage: [{ type: coverpoint, path: top.cg1.cp1 }] }] }
        - { name: b, testpoints: [{ name: tp, status: planned, coverage: [{ type: coverpoint, path: gone }] }] }
      `);
      expect(model.getRoots().map((goal) => goal.stats?.isMet)).toEqual([true, false]);
    });
  });

  describe('getChildren', () => {
    it('returns children for goals and plan nodes and an empty array for testpoints', () => {
      const parsed = parseTestplan(NESTED_GOALS_YAML, '/plans/tree.testplan');
      if (!parsed.ok) {
        throw new Error('Expected tree plan to parse');
      }
      const model = new TestplanTreeModel(parsed.plan, null);
      const goalNode = model.getRoots()[0]!;
      const goalChildren = model.getChildren(goalNode);
      const planNode: TestplanNode = {
        nodeId: 'plan',
        kind: 'plan',
        label: parsed.plan.name ?? 'plan',
        status: 'planned',
        stats: null,
        detail: parsed.plan,
        children: [],
      };

      expect(goalChildren.map((node) => node.kind)).toEqual(['goal', 'testpoint']);
      expect(model.getChildren(goalChildren[1]!)).toEqual([]);
      expect(model.getChildren(planNode).map((node) => node.kind)).toEqual(['goal']);
    });
  });

  it('maps statuses to icons and formats descriptions/tooltips', () => {
    expect(TestplanTreeModel.getIconForStatus('complete')).toBe('pass');
    expect(TestplanTreeModel.getIconForStatus('in_progress')).toBe('circle-filled');
    expect(TestplanTreeModel.getIconForStatus('planned')).toBe('circle-outline');
    expect(TestplanTreeModel.getIconForStatus('waived')).toBe('circle-slash');

    const parsed = parseTestplan(MINIMAL_TESTPLAN_YAML, '/plans/desc.testplan');
    if (!parsed.ok) {
      throw new Error('Expected description plan to parse');
    }
    const coverages = computeTestpointCoverages(parsed.plan, buildFullCoverageDb(), DEFAULT_FILTER_OPTIONS);
    const model = new TestplanTreeModel(parsed.plan, coverages);
    const testpointNode = model.getRoots()[0]!;
    const goalNode: TestplanNode = {
      nodeId: 'goal:status',
      kind: 'goal',
      label: 'goal',
      status: 'in_progress',
      stats: null,
      detail: { name: 'goal', goals: [], testpoints: [{ name: 'tp', status: 'planned', coverage: [] }] },
      children: [],
    };

    expect(TestplanTreeModel.getNodeDescription(testpointNode)).toBe('100%');
    expect(TestplanTreeModel.getNodeDescription({ ...testpointNode, stats: null })).toBe('planned');
    expect(TestplanTreeModel.getNodeDescription(goalNode)).toBe('in_progress');
    expect(TestplanTreeModel.getTooltip(testpointNode)).toContain('covered: 2/2 (100%)');
  });

  describe('with verdicts', () => {
    const fixtures = join(process.cwd(), 'src/model/__tests__/fixtures/closure');

    async function open(db: MemUCIS | string, plan: string, waivers?: string): Promise<TestplanTreeModel> {
      const source = plan.includes('\n') ? plan : readFileSync(join(fixtures, plan), 'utf8');
      const parsed = parseTestplan(source, plan.includes('\n') ? '/plans/x.yaml' : plan);
      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors));
      }
      const ucis = typeof db === 'string' ? await new NcdbReader().read(join(fixtures, db)) : db;
      const set = waivers ? parseWaiverFile(readFileSync(join(fixtures, waivers), 'utf8'), `/dir/${waivers}`) : undefined;
      return new TestplanTreeModel(parsed.plan, null, judgePlan(parsed.plan, ucis, set));
    }
    const text = (node: TestplanNode | undefined): string => (node ? `${node.label}: ${TestplanTreeModel.getNodeDescription(node)}` : '');
    const named = (nodes: TestplanNode[], label: string): TestplanNode => nodes.find((node) => node.label === label)!;
    const everyNode = (model: TestplanTreeModel, nodes = model.getRoots()): TestplanNode[] =>
      nodes.flatMap((node) => [node, ...everyNode(model, model.getChildren(node))]);

    it('shows state, reason and blocked gate of a row, and the gates above the plan', async () => {
      const model = await open('bench.cdb', 'bench-plan.json', 'bench-waivers.json');
      const roots = model.getRoots();

      expect(text(named(roots, 'PAUSE-1'))).toBe('PAUSE-1: open · 1 of 7 bins not hit: cg_pause.point.wb_sw · blocks V2');
      expect(TestplanTreeModel.getTooltip(named(roots, 'PAUSE-1'))).toContain('blocks: gate V2, gate V3');
      expect(roots.slice(0, 5).map(text)).toEqual([
        'Gate V1: passed · 47 rows',
        'Gate V2: blocked by 1 of 97 rows: PAUSE-1 · 12 known exceptions',
        'Gate V3: blocked by 8 of 122 rows: SW-13, LL-11, ND-5, ND-6, FIFO-2 (+3 more) · 16 known exceptions',
        'Functional coverage: 964 of 1018 bins hit (94.7%) · 96.6% without 20 waived or infeasible',
        'Waivers: 6 applied · from bench-waivers.json',
      ]);
      const ids = everyNode(model).map((node) => node.nodeId);
      expect(new Set(ids).size).toBe(ids.length); // VS Code refuses a tree with an id twice
    });

    it('lists every known exception under its gate, with the reason', async () => {
      const model = await open('bench.cdb', 'bench-plan.json', 'bench-waivers.json');
      const [blocking, exceptions] = model.getChildren(named(model.getRoots(), 'Gate V2'));
      expect(blocking?.label).toBe('PAUSE-1');
      const listed = model.getChildren(exceptions!).map(text);
      expect(listed).toContain('STOP-2: must_fail · failed as expected: live_di3_s1; 1 bin waived or infeasible (DI-3)');
      expect(listed).toContain('RF-7: deferred · cg_cfg: configurations CFG-B..D (M8)');
      expect(listed).toContain('PT-3: closed · 3 tests passed, 2 bins hit; 1 bin waived or infeasible (DI-7)');
      expect(listed).toContain('REST-2: closed · 3 tests passed, 4 bins hit; deferred: cg_cfg');
    });

    it('says what became of each waiver', async () => {
      const model = await open('bench.cdb', 'mix-plan.yaml', 'mix-waivers.json');
      const waivers = named(model.getRoots(), 'Waivers');
      expect(text(waivers)).toBe('Waivers: 2 applied, 1 stale, 1 unmatched, 1 expired, 1 revoked · from mix-waivers.json');
      expect(model.getChildren(waivers).map(text)).toContain('EXP: expired · no reason given');
    });

    it('counts only passing rows of a goal as passed', async () => {
      const model = await open('targeted-budget20.cdb', `
format_version: 1
goals:
  - name: all
    testpoints:
      - {name: ran, stage: V1, tests: ["pss_top::t_stops[0]"]}
      - {name: skipped, stage: V1, must_fail_tests: ["pss_top::t_xfers[0]"]}
      - {name: none, tests: [N/A]}
  - {name: empty, testpoints: []}
`);
      const goal = named(model.getRoots(), 'all');
      expect(text(goal)).toBe('all: 1 of 2 rows pass · 1 tests_only, 1 not_run, 1 na');
      expect(TestplanTreeModel.getIcon(goal)).toBe('circle-slash');
      expect(TestplanTreeModel.getIcon(named(model.getRoots(), 'empty'))).toBe('dash');
    });

    it('says that a waiver file is used even when it has no waivers', () => {
      const parsed = parseTestplan('testpoints: [{ name: tp }]', '/p.yaml');
      if (!parsed.ok) {
        throw new Error('Expected plan to parse');
      }
      const textWith = (json: string): string[] => new TestplanTreeModel(parsed.plan, null,
        judgePlan(parsed.plan, buildSimpleCovergroup(), parseWaiverFile(json, '/dir/w.json'))).getRoots().map(text);
      expect(textWith('{"waivers":[]}')).toContain('Waivers: none · from w.json');
      expect(textWith('{}')).toEqual(['No verdicts: /dir/w.json: not a waiver file: it has no "waivers" list', 'tp: no verdict']);
    });

    it('gives no verdicts when the stored waivers cannot be read', async () => {
      const db = buildFullCoverageDb();
      db.getWaivers = (): never => {
        throw new Error('waivers.json: not JSON');
      };
      const model = await open(db, 'testpoints:\n  - {name: tp, status: complete, coverage: []}\n');
      expect(model.getRoots().map(text)).toEqual(['No verdicts: waivers.json: not JSON', 'tp: no verdict']);
      expect(TestplanTreeModel.getIcon(model.getRoots()[1]!)).toBe('question');
    });
  });
});
