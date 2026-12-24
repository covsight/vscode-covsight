import { MemUCIS } from '@covsight/core';
import { ClosureResult, ClosureRow, evaluateClosure } from './Closure.js';
import { ParsedTestplan, Testpoint, closureTestpoints, flattenTestpoints } from './TestplanModel.js';
import { WaiverFile } from './WaiverFile.js';

/** The verdicts on a plan, or why there are none. */
export type PlanVerdicts =
  | {
    readonly ok: true;
    readonly result: ClosureResult;
    /** The file whose waivers were used; undefined for those stored in the database. */
    readonly waiverFile?: string;
    rowOf(testpoint: Testpoint): ClosureRow | undefined;
    testpointOf(row: ClosureRow): Testpoint;
  }
  | { readonly ok: false; readonly message: string };

/**
 * Judges every row of a plan by the rules of `covsight testplan closure`.
 *
 * A database or file whose waivers cannot be read gives no verdicts, rather than verdicts without waivers.
 *
 * @param waiverFile Used instead of the waivers stored in the database.
 */
export function judgePlan(plan: ParsedTestplan, db: MemUCIS, waiverFile?: WaiverFile): PlanVerdicts {
  if (waiverFile && !waiverFile.ok) {
    return { ok: false, message: waiverFile.message };
  }
  try {
    const result = evaluateClosure(closureTestpoints(plan), db, waiverFile?.waivers);
    // Rows are matched by identity: a plan may use a name twice.
    const testpoints = flattenTestpoints(plan);
    const rows = new Map(testpoints.map((testpoint, i) => [testpoint, result.rows[i]!]));
    const origin = new Map(testpoints.map((testpoint, i) => [result.rows[i]!, testpoint]));
    return {
      ok: true, result, waiverFile: waiverFile?.path,
      rowOf: (testpoint) => rows.get(testpoint), testpointOf: (row) => origin.get(row)!,
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
