import { readFileSync } from 'fs';
import { join } from 'path';
import { NcdbReader, TestStatusT } from '@covsight/core';
import { DEFAULT_FILTER_OPTIONS, computeAggregateStats } from '../CoverageStats';
import { computeTestpointCoverages } from '../TestplanLinkage';
import { parseTestplan } from '../TestplanModel';

const EXAMPLES = join(process.cwd(), 'examples');
const read = (path: string) => new NcdbReader().readFromBytes(readFileSync(path));

describe('the example plans and databases', () => {
  it.each([
    ['uart_ctrl', 15, 19],
    ['alu_coverage', 24, 24],
    ['soc_top', 18, 42],
  ])('%s: every row was measured, and the totals are those in the README', async (name, covered, total) => {
    const db = await read(join(EXAMPLES, `${name}.cdb`));
    const parsed = parseTestplan(readFileSync(join(EXAMPLES, `${name}.testplan`), 'utf8'), `${name}.testplan`);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }

    const rows = computeTestpointCoverages(parsed.plan, db, DEFAULT_FILTER_OPTIONS);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((row) => row.aggregateStats.problems?.length).map((row) => [row.testpoint.name, row.aggregateStats.problems])).toEqual([]);
    expect(rows.every((row) => row.aggregateStats.total > 0)).toBe(true);
    expect(computeAggregateStats(db, DEFAULT_FILTER_OPTIONS)).toMatchObject({ covered, total });
    expect(db.historyNode(0).testStatus).toBe(TestStatusT.OK);
  });

  it('still reads a database with the older JSON manifest', async () => {
    const db = await read(join(process.cwd(), 'src/model/__tests__/fixtures/json-manifest.cdb'));
    expect(computeAggregateStats(db, DEFAULT_FILTER_OPTIONS)).toMatchObject({ covered: 15, total: 19 });
  });
});
