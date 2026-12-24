import { MemUCIS, WaiverSet } from '@covsight/core';
import { Score, evaluateClosure } from './Closure.js';

/** The closure score of a database, or why there is none. */
export type ClosureScore =
  | {
    readonly ok: true;
    /** Without regard to waivers: a waived bin is not a hit bin. */
    readonly score: Score;
    /** Not empty when the merged counts include hits of failing or skipped runs, or may do so. */
    readonly notes: readonly string[];
  }
  | { readonly ok: false; readonly message: string };

/** The "Closure" figure of `covsight show summary`: covergroup bins hit, not counting failing and skipped runs. */
export function closureScore(db: MemUCIS): ClosureScore {
  try {
    const { score, notes } = evaluateClosure([], db, new WaiverSet());
    return { ok: true, score, notes };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
