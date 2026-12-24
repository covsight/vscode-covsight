import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NcdbReader, type MemUCIS } from '@covsight/core';
import { TestplanTreeModel, judgePlan, parseTestplan, parseWaiverFile, type ParsedTestplan, type PlanVerdicts, type TestplanNode } from '../../../model/index';
import { renderNodeDetail, renderNodeGone } from '../testplan-detail';

const path = (name: string): string => join(process.cwd(), 'src/model/__tests__/fixtures/closure', name);

function planOf(text: string, name = '/p.yaml'): ParsedTestplan {
  const parsed = parseTestplan(text, name);
  if (!parsed.ok) {
    throw new Error('Expected plan to parse');
  }
  return parsed.plan;
}

function nodeOf(plan: ParsedTestplan, verdicts: PlanVerdicts | null, label: string): TestplanNode {
  const model = new TestplanTreeModel(plan, null, verdicts);
  const search = (nodes: TestplanNode[]): TestplanNode | undefined => {
    for (const node of nodes) {
      const found = node.label === label ? node : search(model.getChildren(node));
      if (found) {
        return found;
      }
    }
    return undefined;
  };
  const node = search(model.getRoots());
  if (!node) {
    throw new Error(`No node ${label}`);
  }
  return node;
}

/** The text of a page: a line for each table row, field and paragraph, with cells apart by ` | `. */
function textOf(html: string): string {
  return html.slice(html.indexOf('<body>'))
    .replace(/\s*\n\s*/g, ' ')
    .replace(/<\/t[dh]><t[dh]>/g, ' | ')
    .replace(/<\/span><span class="metadata-value">/g, ': ')
    .replace(/<\/(tr|div|p|li|h1|h2)>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&#39;/g, "'")
    .split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

describe('testplan pages', () => {
  let db: MemUCIS;
  let mix: ParsedTestplan;
  let verdicts: PlanVerdicts;
  const show = (label: string): string => textOf(renderNodeDetail(nodeOf(mix, verdicts, label), verdicts));

  beforeAll(async () => {
    db = await new NcdbReader().read(path('bench.cdb'));
    mix = planOf(readFileSync(path('mix-plan.yaml'), 'utf8'));
    verdicts = judgePlan(mix, db, parseWaiverFile(readFileSync(path('mix-waivers.json'), 'utf8'), '/w.json'));
  });

  it('shows the state of a row, why, and the gates it blocks', () => {
    const text = show('BIN');
    expect(text).toContain('Verdict: no_test\nReason: its tests passed, but none of the coverage it names was seen; 1 bin waived or infeasible (INF)');
    expect(text).toContain('Blocks: gate V2, gate V2S, gate V3, gate X1');
    expect(text).toContain('1 bin: 1 infeasible.');
    expect(text).toContain('cg_pause.point.wb_sw | infeasible | 0 | 1 | INF: r');
    expect(show('NOSTAGE')).toContain('Blocks: no gate: the row has no stage');
  });

  it('shows what each test did, and does not take a passing must-fail test for a pass', () => {
    expect(show('FAILING')).toContain('live_di3_s1 | failed | 0 | 1 | 0 | live_di3_s1');
    expect(show('NOSTAGE')).toContain('nope | not run | 0 | 0 | 0 | none');
    expect(show('FIXED')).toContain('reg_s1 (must fail: shows a known bug) | passed, but must fail | 1 | 0 | 0');
  });

  it('lists the reasons of a row that passes with known exceptions', () => {
    const text = show('PARTDEF');
    expect(text).toContain('Verdict: closed (with known exceptions)');
    expect(text).toContain('bin | later.x | soon');
    expect(text).toContain('| STALE: no reason given (not needed: the bin is hit)');
  });

  it('lists every error of a row', () => {
    expect(show('ERR')).toContain('Errors\nno.such.group: not in the database\ncg_pause: is in the database as a covergroup, not as a cross\n');
  });

  it('shows the blocking rows and the known exceptions of a gate, each with its reason', () => {
    const text = show('Gate V2');
    expect(text).toContain('Verdict: blocked');
    const [blocking, exceptions] = text.slice(text.indexOf('Blocking rows')).split('Known exceptions');
    expect(blocking!.split('\n').slice(2).map((line) => line.split(' | ')[0]).filter(Boolean)).toEqual(['ERR', 'FAILING', 'BIN', 'ONLYCOV']);
    expect(blocking).toContain('FAILING | V1 | failing | failed: live_di3_s1');
    expect(exceptions).toContain('PARTDEF | V2 | closed (with known exceptions) | 1 test passed, 127 bins hit; deferred: later.x | part waived, infeasible or put off');
  });

  it('marks tests that fail as expected, and rows put off, as exceptions of a gate that passes', () => {
    const plan = planOf(`testpoints:
      - {name: BUG, stage: V1, must_fail_tests: [live_di3_s1]}
      - {name: LATER, stage: V1, tests: [reg_s1], deferred: next chip}`);
    const judged = judgePlan(plan, db);
    const gate = textOf(renderNodeDetail(nodeOf(plan, judged, 'Gate V1'), judged));
    expect(gate).toContain('Verdict: passed');
    expect(gate).toContain('BUG | V1 | must_fail | failed as expected: live_di3_s1 | must-fail test');
    expect(gate).toContain('LATER | V1 | deferred | next chip | put off');
    expect(textOf(renderNodeDetail(nodeOf(plan, judged, 'BUG'), judged))).toContain('| failed, as expected |');
  });

  it('shows the verdicts of the rows of a goal, those of its sub-goals too', () => {
    const plan = planOf(`goals: [{name: top, testpoints: [{name: a, tests: [reg_s1]}], goals: [{name: sub, testpoints: [{name: b, tests: [nope]}]}]}]`);
    const judged = judgePlan(plan, db);
    const text = textOf(renderNodeDetail(nodeOf(plan, judged, 'top'), judged));
    expect(text).toContain('Rows: 1 of 2 rows pass');
    expect(text).toContain('a | none | tests_only | 1 test passed; no coverage named');
    expect(text).toContain('b | none | not_run | not run: nope');
  });

  it('says that there is no verdict without a database, or when the plan cannot be judged', () => {
    const page = (judged: PlanVerdicts | null): string => textOf(renderNodeDetail(nodeOf(mix, judged, 'FIXED'), judged));
    expect(page(null)).toContain('Verdict: no verdict: no coverage database is open');
    expect(page(null)).toContain('reg_s1 (must fail: shows a known bug)');
    expect(page({ ok: false, message: 'bad waivers' })).toContain('Verdict: no verdict: bad waivers');
    expect(page(null)).not.toContain('Bins');
  });

  it('says why a gate is gone', () => {
    const gate = nodeOf(mix, verdicts, 'Gate V2');
    expect(textOf(renderNodeGone(gate, { ok: false, message: 'bad waivers' }))).toBe('Gate V2\nVerdict: no verdict: bad waivers');
    expect(textOf(renderNodeGone(gate, verdicts))).toBe('Gate V2\nThis is no longer in the open testplan.');
  });

  it('escapes what comes from the plan and the waivers', () => {
    const plan = planOf(`testpoints: [{name: "<img a>", stage: "<img b>", description: "<img c>", tests: ["<img d>"], custom: {"<img e>": "<img f>"},
      coverage: [{type: bin, path: cg_pause.point.wb_sw}, {type: bin, path: "<img g>", deferred: "<img h>"}, {type: bin, path: "<img i>"}]}]`);
    const waivers = parseWaiverFile('{"waivers":[{"id":"<img j>","scope_pattern":"cg_pause.point","bin_pattern":"wb_sw","rationale":"<img k>"}]}', '/w.json');
    const judged = judgePlan(plan, db, waivers);
    const row = nodeOf(plan, judged, '<img a>');
    const pages = [row, nodeOf(plan, judged, 'Gate <img b>')].map((node) => renderNodeDetail(node, judged));
    for (const html of [...pages, renderNodeDetail(row, null), renderNodeGone(row, judged)]) {
      expect(html).not.toContain('<img');
    }
    for (const letter of 'abcdefghijk') {
      expect(pages[0]).toContain(`&lt;img ${letter}&gt;`);
    }
  });

  it('finds the row of an open page again after the plan is read again', () => {
    const shown = nodeOf(mix, verdicts, 'BIN');
    const again = planOf(readFileSync(path('mix-plan.yaml'), 'utf8'));
    const judged = judgePlan(again, db);
    const found = new TestplanTreeModel(again, null, judged).find(shown);
    expect(found?.detail).toBe(again.testpoints.find((testpoint) => testpoint.name === 'BIN'));
    expect(found?.row?.state).toBe('open'); // no waiver this time
    expect(new TestplanTreeModel(again, null, null).find(nodeOf(mix, verdicts, 'Gate V2'))).toBeUndefined();
  });
});
