import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NcdbReader, WaiverSet } from '@covsight/core';
import { evaluateClosure, type ClosureResult, type ClosureRow, type RowState } from '../Closure';
import { closureScore } from '../ClosureScore';
import { DEFAULT_FILTER_OPTIONS, computeAggregateStats } from '../CoverageStats';
import { closureTestpoints, parseTestplan, resolveImports } from '../TestplanModel';

/**
 * Compares the extension's verdicts with those of `covsight testplan closure` on the same files.
 *
 * COVSIGHT names the command, such as `<venv>/bin/covsight` after `pip install covsight`. Without it
 * the comparison is skipped, except in CI, where that is a failure.
 */
const covsight = process.env.COVSIGHT ?? '';
const fixtures = join(process.cwd(), 'src/model/__tests__/fixtures/closure');

interface Case { db: string; plan: string; waivers?: string }

const cases: Case[] = [
  // a real bench: 122 rows, 10 failing must-fail runs whose hits must not count
  { db: 'bench.cdb', plan: 'bench-plan.json' },
  { db: 'bench.cdb', plan: 'bench-plan.json', waivers: 'bench-waivers.json' },
  // wrong and wildcard paths, seeds; waivers that are expired, revoked, stale, infeasible or match nothing
  { db: 'bench.cdb', plan: 'mix-plan.yaml' },
  { db: 'bench.cdb', plan: 'mix-plan.yaml', waivers: 'mix-waivers.json' },
  // tests that were recorded but did not run
  { db: 'targeted-budget20.cdb', plan: 'targeted-budget20-plan.yaml' },
  { db: 'skip-released.cdb', plan: 'skip-released-plan.yaml' },
];

const title = ({ db, plan, waivers }: Case): string => `${plan} on ${db}${waivers ? ` with ${waivers}` : ''}`;
const read = (file: string): string => readFileSync(join(fixtures, file), 'utf8');

/** What the command prints, reduced to the parts that `inFormOfCommand` gives. */
/* eslint-disable @typescript-eslint/no-explicit-any */
function commandVerdicts({ db, plan, waivers }: Case): any {
  const args = ['testplan', 'closure', join(fixtures, db), '--testplan', join(fixtures, plan), '--show-coverage', '-of', 'json'];
  if (waivers) {
    args.push('--waivers', join(fixtures, waivers));
  }
  const { testpoints, gates, score, waivers: uses, notes } =
    JSON.parse(execFileSync(covsight, args, { encoding: 'utf8', maxBuffer: 1 << 28 }));
  return {
    rows: testpoints.map((row: any) => ({
      name: row.name, stage: row.stage, state: row.status, reason: row.reason, tests: row.tests, bins: row.bins,
      deferred_coverage: row.deferred_coverage, errors: row.errors,
    })),
    gates, score, waivers: uses, notes,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

async function extensionVerdicts({ db, plan, waivers }: Case): Promise<ClosureResult> {
  const parsed = parseTestplan(read(plan), join(fixtures, plan));
  const whole = parsed.ok ? await resolveImports(parsed.plan, async (path) => readFileSync(path, 'utf8')) : parsed;
  if (!whole.ok) {
    throw new Error(JSON.stringify(whole.errors));
  }
  return evaluateClosure(
    closureTestpoints(whole.plan),
    await new NcdbReader().read(join(fixtures, db)),
    waivers ? WaiverSet.fromJson(read(waivers)) : undefined);
}

const names = (rows: ClosureRow[]): string[] => rows.map((row) => row.testpoint.name);

function inFormOfCommand(result: ClosureResult): unknown {
  const { score } = result;
  return {
    rows: result.rows.map((row) => ({
      name: row.testpoint.name, stage: row.testpoint.stage, state: row.state, reason: row.reason,
      tests: row.tests.map((t) => ({
        name: t.name, status: t.status, must_fail: t.mustFail, runs: t.runs,
        passed: t.passed, failed: t.failed, skipped: t.skipped, never_ran: t.neverRan,
      })),
      bins: row.bins.map((b) => ({
        name: b.name, path: b.path, status: b.status, count: Number(b.count), at_least: Number(b.atLeast),
        waiver: b.waiver, stale: b.stale,
      })),
      deferred_coverage: Object.fromEntries(row.deferredCoverage), errors: row.errors,
    })),
    gates: Object.fromEntries(result.gates.map((gate) => [gate.stage, {
      stage: gate.stage, passed: gate.passed, message: gate.message, covered: gate.covered, not_covered: gate.notCovered,
      blocking: names(gate.blocking), deferred: names(gate.deferred), must_fail: names(gate.mustFail),
    }])),
    score: {
      hit: score.hit, total: score.total, percent: score.percent, waived: score.waived, infeasible: score.infeasible,
      adjusted_total: score.adjustedTotal, adjusted_percent: score.adjustedPercent,
    },
    waivers: result.waivers.map((use) => ({
      id: use.waiver.id, kind: use.waiver.kind, status: use.status, rationale: use.waiver.rationale,
      bins: use.bins, stale_bins: use.staleBins,
    })),
    notes: result.notes,
  };
}

if (covsight || process.env.CI) {
  describe('verdicts equal those of covsight testplan closure', () => {
    it('has a covsight command to compare with', () => {
      expect(covsight).not.toBe('');
    });

    it.each(cases.map((c) => [title(c), c] as const))('%s', async (_title, c) => {
      expect(inFormOfCommand(await extensionVerdicts(c))).toEqual(commandVerdicts(c));
    }, 60_000);

    // The two counts of the dashboard: all runs, and without the failing ones.
    it.each([...new Set(cases.map(({ db }) => db))])('the counts of covsight show summary on %s', async (name) => {
      const summary = JSON.parse(execFileSync(covsight, ['show', 'summary', join(fixtures, name), '-of', 'json'], { encoding: 'utf8' }));
      const db = await new NcdbReader().read(join(fixtures, name));
      const { covered, total } = computeAggregateStats(db, DEFAULT_FILTER_OPTIONS);
      expect([covered, total]).toEqual([summary.statistics.covered_bins, summary.statistics.total_bins]);
      const closure = closureScore(db);
      expect(closure).toMatchObject({
        ok: true, notes: summary.notes,
        score: { hit: summary.score.hit, total: summary.score.total, percent: summary.score.percent },
      });
    }, 60_000);
  });
} else {
  describe.skip('verdicts equal those of covsight testplan closure (set COVSIGHT to the command)', () => {
    it.each(cases.map((c) => [title(c)]))('%s', () => undefined);
  });
}

describe('the plans that are compared', () => {
  it('show every state of a row and every fate of a waiver', async () => {
    const results = await Promise.all(cases.map(extensionVerdicts));
    const states: RowState[] = [
      'closed', 'deferred', 'error', 'failing', 'must_fail', 'na', 'no_test', 'not_run', 'open', 'tests_only'];
    expect([...new Set(results.flatMap((r) => r.rows.map((row) => row.state)))].sort()).toEqual(states);
    expect([...new Set(results.flatMap((r) => r.waivers.map((use) => use.status)))].sort())
      .toEqual(['applied', 'expired', 'revoked', 'stale', 'unmatched']);
    expect(results.some((r) => r.score.infeasible > 0)).toBe(true);
  });

  it('have a must-fail test that did not run', async () => {
    const { rows } = await extensionVerdicts(cases[4]!);
    expect(rows.some((row) => row.state === 'not_run' && row.tests.some((t) => t.mustFail && t.status === 'not_run'))).toBe(true);
  });
});
