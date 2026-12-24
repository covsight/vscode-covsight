import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HistoryNodeKind, MemUCIS, NcdbReader, TestData, TestStatusT } from '@covsight/core';
import {
  DEFAULT_FILTER_OPTIONS, NcdbManager, closureScore, computeAggregateStats, getUncoveredHotspots, judgePlan, makeStats, parseTestplan, parseWaiverFile, type ParsedTestplan,
} from '../../../model/index';
import { buildFullCoverageDb } from '../../../model/__tests__/fixtures/builders';
import { renderHistorySection, renderHotspotsTable, renderSummaryBar } from '../dashboard';
import { renderPlanSection } from '../testplan-detail';

const path = (name: string): string => join(process.cwd(), 'src/model/__tests__/fixtures/closure', name);

const fixture = (name: string): string => join(process.cwd(), 'test/vscode/fixtures', name);

function planOf(text: string, name: string): ParsedTestplan {
  const parsed = parseTestplan(text, name);
  if (!parsed.ok) {
    throw new Error('Expected plan to parse');
  }
  return parsed.plan;
}

/** The text of the HTML, with table cells apart by ` | `. */
const textOf = (html: string): string => html
  .replace(/\s*\n\s*/g, ' ').replace(/<\/t[dh]><t[dh]>/g, ' | ').replace(/<\/(tr|div|p|h2)>/g, '\n').replace(/<[^>]*>/g, '')
  .split('\n').map((line) => line.trim()).filter(Boolean).join('\n');

/** As the extension opens it. */
const opened = (file: string): Promise<MemUCIS> =>
  new NcdbManager(async (name) => readFileSync(name)).openDatabase(file);

describe('dashboard', () => {
  it('names the status of a test and says "unknown" when the file does not record one', () => {
    const db = new MemUCIS();
    const row = (status: TestStatusT | null) => {
      const node = db.createHistoryNode(HistoryNodeKind.TEST, 't');
      node.testStatus = status;
      return renderHistorySection([node]);
    };
    expect(row(TestStatusT.OK)).toContain('<td>OK</td>');
    expect(row(TestStatusT.FATAL)).toContain('<td>FATAL</td>');
    expect(row(null)).toContain('<td>unknown</td>');
  });

  it('names the type of a covergroup bin', async () => {
    const db = await opened(fixture('new.cdb'));
    const html = renderHotspotsTable(getUncoveredHotspots(db, DEFAULT_FILTER_OPTIONS, 20));
    expect(html).toContain('<td>Coverage</td>');
    expect(html).not.toContain('0x');
  });

  it.each([
    ['Unix seconds', fixture('new.cdb'), '2026-12-23 21:40:47 UTC'],
    ['Unix seconds, many tests', path('bench.cdb'), '2026-12-22 22:22:33 UTC'],
    ['text without a time zone', fixture('random.cdb'), '2026-12-23 06:01:06'],
  ])('shows the date of a test: %s', async (_, file, date) => {
    const html = renderHistorySection([(await opened(file)).historyNode(0)]);
    expect(html).toContain(`<td>${date}</td>`);
  });

  it('shows any other date as it is, and a dash when there is none', () => {
    const db = new MemUCIS();
    const row = (date?: string) => {
      const node = db.createHistoryNode(HistoryNodeKind.TEST, 't');
      node.testData = date === undefined ? null : new TestData({ date });
      return renderHistorySection([node]);
    };
    for (const date of ['last Tuesday', '20260230060106', '2026122306010x']) {
      expect(row(date)).toContain(`<td>${date}</td>`);
    }
    expect(row('')).toMatch(/<td>unknown<\/td>\s*<td>—<\/td>/);
    expect(row()).toMatch(/<td>unknown<\/td>\s*<td>—<\/td>/);
  });

  it('does not show 0 of 0 bins as a percentage', () => {
    expect(renderSummaryBar(makeStats(0, 0, 100), closureScore(new MemUCIS()))).toContain('nothing to measure');
  });

  it('shows the closure score beside the counts that include failing runs', async () => {
    const db = await new NcdbReader().read(path('bench.cdb'));
    const text = textOf(renderSummaryBar(computeAggregateStats(db, DEFAULT_FILTER_OPTIONS), closureScore(db)));
    expect(text).toContain('982 / 1018 bins covered');
    expect(text).toContain('Closure: 964 of 1018 bins hit (94.7%), covergroups only, not counting runs that failed or were skipped');
    expect(text).toContain('Note: hits of 10 failing runs do not count for closure');
  });

  it('says why there is no closure score', () => {
    const text = textOf(renderSummaryBar(makeStats(1, 2, 100), { ok: false, message: 'a <bad> file' }));
    expect(text).toContain('Closure: no score: a &lt;bad&gt; file');
  });

  it('shows the gates and the verdict on every row of the plan', async () => {
    const db = await new NcdbReader().read(path('bench.cdb'));
    const plan = planOf(readFileSync(path('bench-plan.json'), 'utf8'), path('bench-plan.json'));
    const waivers = parseWaiverFile(readFileSync(path('bench-waivers.json'), 'utf8'), path('bench-waivers.json'));
    const verdicts = judgePlan(plan, db, waivers);
    if (!verdicts.ok) {
      throw new Error(verdicts.message);
    }
    const lines = textOf(renderPlanSection(verdicts)).split('\n');
    const { gates, rows } = verdicts.result;
    expect(rows).toHaveLength(122);
    // The gates, then the rows, each table with a header; the text of a cell is HTML.
    const has = (cells: string[]): boolean => lines.some((line) => cells.every((cell) => line.includes(cell)));
    for (const gate of gates) {
      expect(has([`${gate.stage} | ${gate.passed ? 'passed' : 'blocked'} | `])).toBe(true);
    }
    for (const row of rows) {
      expect(has([`${row.testpoint.name} | ${row.testpoint.stage || 'none'} | ${row.state}`])).toBe(true);
    }
    expect(lines.filter((line) => line.includes(' | must_fail | ')).length).toBe(rows.filter((row) => row.state === 'must_fail').length);
    expect(lines.join('\n')).toContain('(with known exceptions)');
    expect(lines.join('\n')).toMatch(/964 of 1018 bins hit \(94\.7%\) · 96\.6% without 20 waived or infeasible/);
    expect(lines.join('\n')).toContain('bench-waivers.json');
  });

  it('names the path of a plan row that is not in the database', () => {
    const plan = planOf('testpoints: [{ name: typo, status: planned, coverage: [{ type: covergroup, path: no.such }] }]', '/p.testplan');
    const text = textOf(renderPlanSection(judgePlan(plan, buildFullCoverageDb())));
    expect(text).toMatch(/typo \| none \| error \| no\.such: not in the database/);
    expect(text).not.toContain('closed');
  });

  it('shows no verdicts when there are none, and says why', () => {
    const text = textOf(renderPlanSection({ ok: false, message: 'w.json: not a waiver file' }));
    expect(text).toContain('no verdict: w.json: not a waiver file');
    expect(text).not.toMatch(/passed|closed/);
  });
});
