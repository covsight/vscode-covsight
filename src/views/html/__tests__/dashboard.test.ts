import { HistoryNodeKind, MemUCIS, TestStatusT } from '@covsight/core';
import { DEFAULT_FILTER_OPTIONS, computeTestpointCoverages, makeStats, parseTestplan } from '../../../model/index';
import { buildFullCoverageDb } from '../../../model/__tests__/fixtures/builders';
import { renderHistorySection, renderSummaryBar, renderTestplanClosure } from '../dashboard';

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

  it('does not show 0 of 0 bins as a percentage', () => {
    expect(renderSummaryBar(makeStats(0, 0, 100))).toContain('nothing to measure');
  });

  it('names the path of a plan row that is not in the database', () => {
    const parsed = parseTestplan('testpoints: [{ name: typo, status: planned, coverage: [{ type: covergroup, path: no.such }] }]', '/p.testplan');
    if (!parsed.ok) {
      throw new Error('Expected plan to parse');
    }
    const html = renderTestplanClosure(computeTestpointCoverages(parsed.plan, buildFullCoverageDb(), DEFAULT_FILTER_OPTIONS));
    expect(html).toContain('not in the database: no.such');
    expect(html).not.toContain('Met');
  });
});
