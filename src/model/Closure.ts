import {
  CoverTypeT, HistoryNodeKind, type MemUCIS, type Scope, ScopeTypeT, TestStatusT, type Waiver, WaiverSet, waiverGlob,
} from '@covsight/core';

/**
 * One verdict per testplan row, from tests, coverage bins and waivers together.
 *
 * This is a copy of the rules of `covsight testplan closure`, so that verdicts show with nothing else
 * installed. The original is `python/covsight/core/ncdb/closure.py` in covsight-core, and it decides:
 * where the two differ, change this file. The names and the order below follow it on purpose, and a
 * test in CI compares the two on the same files.
 *
 * The state of a row is the first of these that applies:
 *
 * 1. `na`: the row is intentionally unmapped.
 * 2. `error`: a coverage name is not in the database.
 * 3. `failing`: a mapped test failed, or a must-fail test passed.
 * 4. `deferred`: the row, or all the coverage it names, is put off.
 * 5. `not_run`: a mapped or must-fail test is not in the database, or was skipped.
 * 6. `open`, `closed`, `tests_only`: the row has tests.
 * 7. `must_fail`: its must-fail tests failed, as expected.
 * 8. `no_test`: nothing shows what the row asks for.
 */
export type RowState =
  | 'error' | 'failing' | 'deferred' | 'not_run' | 'open' | 'closed' | 'tests_only' | 'must_fail' | 'no_test' | 'na';

const BLOCKING: ReadonlySet<RowState> = new Set<RowState>(['error', 'failing', 'not_run', 'open', 'no_test']);

/** Whether a row in this state keeps its stage gate from passing. */
export function blocksGate(state: RowState): boolean {
  return BLOCKING.has(state);
}

/** What the rules need to know of a testplan row. An empty text means that the plan does not say. */
export interface ClosureTestpoint {
  name: string;
  stage: string;
  na: boolean;
  tests: readonly string[];
  mustFailTests: readonly string[];
  coverage: readonly { type: string; path: string; deferred: string }[];
  /** Why the row is put off. */
  deferred: string;
}

/** What the database says about one test name of a row. */
export interface TestVerdict {
  name: string;
  status: 'passed' | 'failed' | 'not_run';
  mustFail: boolean;
  /** Names in the database. */
  runs: string[];
  passed: number;
  failed: number;
  /** Records of a skipped test; these are not runs. */
  skipped: number;
  /** Names in `runs` that were only ever skipped. */
  neverRan: string[];
}

export interface BinVerdict {
  /** The shortest name that a plan can use for the bin. */
  name: string;
  /** From the root of the database. */
  path: string;
  status: 'hit' | 'waived' | 'infeasible' | 'unhit';
  /** Hits that count for closure. */
  count: bigint;
  atLeast: bigint;
  /** Id of the waiver that covers the bin, or empty. */
  waiver: string;
  /** The bin is hit although a waiver covers it. */
  stale: boolean;
}

export interface ClosureRow {
  testpoint: ClosureTestpoint;
  state: RowState;
  reason: string;
  tests: TestVerdict[];
  bins: BinVerdict[];
  /** Coverage name to why it is put off. */
  deferredCoverage: Map<string, string>;
  /** One message per coverage name that could not be used. */
  errors: string[];
}

/** Whether a stage, and every stage before it, is done. */
export interface GateResult {
  stage: string;
  passed: boolean;
  message: string;
  /** Rows this gate looks at. */
  covered: number;
  /** Rows of later stages, or without a stage. */
  notCovered: number;
  blocking: ClosureRow[];
  deferred: ClosureRow[];
  mustFail: ClosureRow[];
  /** Rows that pass although some of their coverage is waived, infeasible or put off. */
  excused: ClosureRow[];
}

/** Functional coverage of the whole database. Percentages are null when there are no bins. */
export interface Score {
  hit: number;
  total: number;
  percent: number | null;
  waived: number;
  infeasible: number;
  /** Without the waived and infeasible bins. */
  adjustedTotal: number;
  adjustedPercent: number | null;
}

export interface WaiverUse {
  waiver: Waiver;
  /** `stale`: it covers only bins that are hit. `unmatched`: it covers no bin. */
  status: 'applied' | 'stale' | 'unmatched' | 'expired' | 'revoked';
  bins: string[];
  staleBins: string[];
}

export interface ClosureResult {
  /** In the order of the testpoints given. */
  rows: ClosureRow[];
  /** One for every stage that has a row, in stage order. */
  gates: GateResult[];
  score: Score;
  waivers: WaiverUse[];
  /** What a reader must know about how the verdict was reached. */
  notes: string[];
}

/** Judges every row against `db`. `at` is the UTC time at which waivers must be valid, like `2026-12-24T00:00:00Z`. */
export function evaluateClosure(
  testpoints: readonly ClosureTestpoint[],
  db: MemUCIS,
  waivers: WaiverSet = db.getWaivers() ?? new WaiverSet(),
  at: string = new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
): ClosureResult {
  const notes: string[] = [];
  const runs = new Runs(db);
  const coverage = new Coverage(db);
  leaveOutFailing(db, coverage, runs, notes);
  const uses = judgeBins(coverage, waivers, at);
  const rows = testpoints.map((testpoint) => judgeRow(testpoint, coverage, runs));
  return { rows, gates: judgeGates(rows), score: scoreOf(coverage), waivers: uses, notes };
}

export function countOf(n: number, noun: string): string {
  return n === 1 ? `${n} ${noun}` : `${n} ${noun}s`;
}

export function some(names: readonly string[], limit = 5): string {
  const text = names.slice(0, limit).join(', ');
  return names.length > limit ? `${text} (+${names.length - limit} more)` : text;
}

// ── Coverage: the bins of the database and their names ──────────────────────

const COVERGROUP: readonly bigint[] = [ScopeTypeT.COVERGROUP, ScopeTypeT.COVERINSTANCE];
const POINT: readonly bigint[] = [ScopeTypeT.COVERPOINT, ScopeTypeT.CROSS];
const FUNCTIONAL: readonly bigint[] = [...COVERGROUP, ...POINT];

/** Bins that do not count as coverage. Assertion failures are not coverage. */
const NOT_COUNTED: ReadonlySet<number> = new Set<number>([
  CoverTypeT.IGNOREBIN, CoverTypeT.ILLEGALBIN, CoverTypeT.DEFAULTBIN,
  CoverTypeT.ASSERTBIN, CoverTypeT.FAILBIN, CoverTypeT.VACUOUSBIN,
  CoverTypeT.DISABLEDBIN, CoverTypeT.ATTEMPTBIN, CoverTypeT.ACTIVEBIN,
  CoverTypeT.PEAKACTIVEBIN,
]);

/** Binding type to the scope types a functional name may mean. */
const SCOPES_OF: ReadonlyMap<string, readonly bigint[]> = new Map([
  ['covergroup', COVERGROUP],
  ['coverpoint', [ScopeTypeT.COVERPOINT]],
  ['cross', [ScopeTypeT.CROSS]],
  ['functional', FUNCTIONAL],
]);

/** Binding type to cover types, for code coverage and assertions. */
const COVERS_OF: ReadonlyMap<string, readonly number[]> = new Map([
  ['toggle', [CoverTypeT.TOGGLEBIN]],
  ['line', [CoverTypeT.STMTBIN, CoverTypeT.BLOCKBIN]],
  ['branch', [CoverTypeT.BRANCHBIN]],
  ['expression', [CoverTypeT.EXPRBIN, CoverTypeT.CONDBIN]],
  ['assertion', [CoverTypeT.COVERBIN, CoverTypeT.PASSBIN]],
]);

/** Scopes that only hold others; a name may start at any of them. */
const CONTAINER: readonly bigint[] = [
  ScopeTypeT.INSTANCE, ScopeTypeT.PACKAGE, ScopeTypeT.PROGRAM, ScopeTypeT.INTERFACE, ScopeTypeT.GENERATE,
  ScopeTypeT.DU_MODULE, ScopeTypeT.DU_ARCH, ScopeTypeT.DU_PACKAGE, ScopeTypeT.DU_PROGRAM, ScopeTypeT.DU_INTERFACE,
];

interface Bin {
  name: string;
  /** Position among all bins of the file; ties the bin to the hits of each run. */
  index: number;
  coverType: number;
  merged: bigint;
  atLeast: bigint;
  count: bigint;
  node: Node;
  verdict: BinVerdict | null;
}

/** A scope, with every name it can be called by. */
class Node {
  readonly type: bigint;
  readonly path: readonly string[];
  readonly children: Node[] = [];
  readonly bins: Bin[] = [];
  readonly functional: boolean;
  /** Depth of the covergroup, which a short name must include; for other scopes, of the innermost instance. */
  readonly anchor: number;
  /** An instance's copy of bins its covergroup has itself. */
  duplicate: boolean;

  constructor(scope: Scope, readonly parent: Node | null) {
    this.type = scope.scopeType;
    this.path = [...(parent?.path ?? []), scope.logicalName];
    this.functional = FUNCTIONAL.includes(this.type);
    if (parent === null) {
      this.anchor = 0;
    } else if (!parent.functional && (COVERGROUP.includes(this.type) || CONTAINER.includes(this.type))) {
      this.anchor = this.path.length - 1;
    } else {
      this.anchor = parent.anchor;
    }
    this.duplicate = parent?.duplicate ?? false;
  }

  /** Every path that names this scope; the full one is first. */
  names(): (readonly string[])[] {
    const starts = Array.from({ length: this.anchor + 1 }, (_, i) => i);
    const names: (readonly string[])[] = starts.map((i) => this.path.slice(i));
    if (this.functional) {
      const parts = this.path[this.anchor]!.split('::');
      const below = this.path.slice(this.anchor + 1);
      for (let k = 1; k < parts.length; k += 1) {
        const short = parts.slice(k).join('::');
        names.push(...starts.map((i) => [...this.path.slice(i, this.anchor), short, ...below]));
      }
    }
    return names;
  }

  shortName(): string {
    const first = (name: readonly string[]): number => [...name[0]!].length;
    return this.names()
      .reduce((best, name) => (name.length - best.length || first(name) - first(best)) < 0 ? name : best)
      .join('.');
  }

  /** Bins here and below, without an instance's copies. */
  *allBins(): Generator<Bin> {
    yield* this.bins;
    for (const child of this.children) {
      if (!child.duplicate || this.duplicate) {
        yield* child.allBins();
      }
    }
  }
}

interface Found {
  nodes: Node[];
  bins: Bin[];
}

/** Index of the scopes and bins of a database. */
class Coverage {
  readonly nodes: Node[] = [];
  /** Merged count of every bin, counted or not, by index. */
  readonly merged: bigint[] = [];
  private readonly byName = new Map<string, Node[]>();
  private readonly byPath = new Map<string, Node[]>();

  constructor(db: MemUCIS) {
    for (const top of db.scopes(ScopeTypeT.ALL)) {
      this.visit(top, null);
    }
    const add = (index: Map<string, Node[]>, name: string, node: Node): void => {
      const named = index.get(name);
      if (named) {
        named.push(node);
      } else {
        index.set(name, [node]);
      }
    };
    for (const node of this.nodes) {
      add(this.byPath, node.path.join('.'), node);
      for (const name of new Set(node.names().map((n) => n.join('.')))) {
        add(this.byName, name, node);
      }
    }
  }

  /** The order must stay that of the file: a bin's index ties it to the hits of each run. */
  private visit(scope: Scope, parent: Node | null): void {
    const node = new Node(scope, parent);
    this.nodes.push(node);
    parent?.children.push(node);
    for (const item of scope.coverItems()) {
      const index = this.merged.length;
      this.merged.push(item.data.count);
      if (!NOT_COUNTED.has(item.coverType) && !item.isExcluded()) {
        node.bins.push({
          name: item.name,
          index,
          coverType: item.coverType,
          merged: item.data.count,
          atLeast: item.data.atLeast > 1n ? item.data.atLeast : 1n,
          count: item.data.count,
          node,
          verdict: null,
        });
      }
    }
    const children = [...scope.scopes(ScopeTypeT.ALL)];
    const ownPoints = node.type === ScopeTypeT.COVERGROUP && children.some((c) => POINT.includes(c.scopeType));
    for (const child of children) {
      const before = this.nodes.length;
      this.visit(child, node);
      if (ownPoints && child.scopeType === ScopeTypeT.COVERINSTANCE) {
        for (const below of this.nodes.slice(before)) {
          below.duplicate = true;
        }
      }
    }
  }

  *bins(): Generator<Bin> {
    for (const node of this.nodes) {
      yield* node.bins;
    }
  }

  functionalBins(): Bin[] {
    return this.nodes.filter((n) => n.functional && !n.duplicate).flatMap((n) => n.bins);
  }

  /** The name to show for a scope: the shortest, or the full path where that means several. */
  displayName(node: Node): string {
    const short = node.shortName();
    const same = this.byName.get(short)!.filter((n) => !n.duplicate);
    return node.duplicate || same.length > 1 ? node.path.join('.') : short;
  }

  /** The bins that `name` means as a `kind`, or why there are none. */
  resolve(kind: string, name: string): { bins: Bin[]; error: string } {
    const found = this.lookup(name);
    const bins = select(kind, found);
    const none = (why: string): { bins: Bin[]; error: string } => ({ bins: [], error: `${name}: ${why}` });
    if (bins.length > 0) {
      return { bins, error: '' };
    }
    if (found.nodes.length === 0 && found.bins.length === 0) {
      return none('not in the database');
    }
    const allowed = SCOPES_OF.get(kind);
    if (!allowed && !COVERS_OF.has(kind) && kind !== 'bin') {
      return none(`unknown coverage type '${kind}'`);
    }
    if (allowed && found.nodes.some((n) => allowed.includes(n.type))) {
      return none('has no bins that count');
    }
    if (COVERS_OF.has(kind)) {
      return none(`is in the database, but has no ${kind} bins`);
    }
    return none(`is in the database as a ${kindName(found)}, not as a ${kind}`);
  }

  private lookup(name: string): Found {
    if (/[*?]/.test(name)) {
      return this.lookupGlob(name);
    }
    // A full path means that scope only, even where it is also the end of a longer one.
    for (const index of [this.byPath, this.byName]) {
      const nodes = index.get(name) ?? [];
      const bins: Bin[] = [];
      // A bin name may hold dots itself.
      for (let at = name.indexOf('.'); at >= 0; at = name.indexOf('.', at + 1)) {
        for (const node of index.get(name.slice(0, at)) ?? []) {
          bins.push(...node.bins.filter((b) => b.name === name.slice(at + 1)));
        }
      }
      if (nodes.length > 0 || bins.length > 0) {
        return originals(nodes, bins);
      }
    }
    return { nodes: [], bins: [] };
  }

  private lookupGlob(pattern: string): Found {
    const source = pattern.replace(/[\\^$.+()[\]{}|/*?]/g, (c) => (c === '*' ? '.*' : c === '?' ? '.' : `\\${c}`));
    const regex = new RegExp(`^(?:${source})$`, 'su');
    const nodes = new Set<Node>();
    const bins = new Map<number, Bin>();
    for (const [name, named] of this.byName) {
      const matches = regex.test(name);
      for (const node of named) {
        if (matches) {
          nodes.add(node);
        }
        for (const bin of node.bins) {
          if (regex.test(`${name}.${bin.name}`)) {
            bins.set(bin.index, bin);
          }
        }
      }
    }
    return originals([...nodes], [...bins.values()]);
  }
}

function select(kind: string, { nodes, bins }: Found): Bin[] {
  const out = new Map<number, Bin>();
  const add = (found: Iterable<Bin>): void => {
    for (const bin of found) {
      out.set(bin.index, bin);
    }
  };
  const types = COVERS_OF.get(kind);
  if (types) {
    for (const node of nodes) {
      add([...node.allBins()].filter((b) => types.includes(b.coverType)));
    }
    add(bins.filter((b) => types.includes(b.coverType)));
  } else {
    for (const node of nodes) {
      if (SCOPES_OF.get(kind)?.includes(node.type)) {
        add(node.allBins());
      }
    }
    if (kind === 'bin' || kind === 'functional') {
      add(bins.filter((b) => b.node.functional));
    }
  }
  return inOrder(out);
}

function inOrder(bins: ReadonlyMap<number, Bin>): Bin[] {
  return [...bins.values()].sort((a, b) => a.index - b.index);
}

/** Drops instance copies, unless the name means nothing else. */
function originals(nodes: Node[], bins: Bin[]): Found {
  const own = { nodes: nodes.filter((n) => !n.duplicate), bins: bins.filter((b) => !b.node.duplicate) };
  return own.nodes.length > 0 || own.bins.length > 0 ? own : { nodes, bins };
}

function kindName({ nodes, bins }: Found): string {
  const type = nodes[0]?.type;
  if (type === undefined) {
    return bins[0]!.node.functional ? 'bin' : 'code coverage bin';
  }
  if (COVERGROUP.includes(type)) {
    return 'covergroup';
  }
  return (Object.entries(ScopeTypeT).find(([, value]) => value === type)?.[0] ?? String(type)).toLowerCase();
}

// ── Tests ───────────────────────────────────────────────────────────────────

/** The test runs of a database: pass and fail counts by name. A test that was skipped has a name here, but no run. */
class Runs {
  private readonly passed = new Map<string, number>();
  private readonly failed = new Map<string, number>();
  private readonly skipped = new Map<string, number>();
  /** Position in the history to name, for runs that failed. */
  readonly failedAt = new Map<number, string>();
  /** The same for tests that were skipped. */
  readonly skippedAt = new Map<number, string>();
  /** Failed names known only from the run statistics. */
  readonly failedElsewhere: string[] = [];

  constructor(db: MemUCIS) {
    for (let i = 0; i < db.numHistoryNodes(); i += 1) {
      const node = db.historyNode(i);
      if (node.kind !== HistoryNodeKind.TEST) {
        continue;
      }
      const name = node.testName ?? '';
      // Older files give a skipped test the status OK, and say in an attribute that it was skipped.
      if (node.testStatus === TestStatusT.MISSING || node.attributes.get('pssunit.status') === 'skip') {
        this.add(name, 0, 0);
        this.skipped.set(name, (this.skipped.get(name) ?? 0) + 1);
        this.skippedAt.set(i, name);
      } else if (node.testStatus === TestStatusT.OK || node.testStatus === null) {
        this.add(name, 1, 0); // Python reads a status that was not recorded as OK
      } else {
        this.add(name, 0, 1);
        this.failedAt.set(i, name);
      }
    }
    const withNode = new Set(this.passed.keys());
    for (const { name, totalRuns, passCount, failCount } of db.getRunStats()) {
      if (withNode.has(name) || totalRuns === 0) {
        continue;
      }
      this.add(name, passCount, failCount);
      if (failCount > 0) {
        this.failedElsewhere.push(name);
      }
    }
  }

  private add(name: string, passed: number, failed: number): void {
    this.passed.set(name, (this.passed.get(name) ?? 0) + passed);
    this.failed.set(name, (this.failed.get(name) ?? 0) + failed);
  }

  /** Runs that `name` means, grouped by test. */
  private groups(name: string): string[][] {
    if (this.passed.has(name)) {
      return [[name]];
    }
    const names = [...this.passed.keys()];
    if (name.endsWith('_*')) {
      return names.filter((n) => n.startsWith(name.slice(0, -1))).map((n) => [n]);
    }
    const seeds = names.filter((n) => n.startsWith(`${name}_`) && /^\p{Nd}+$/u.test(n.slice(name.length + 1)));
    if (seeds.length > 0) {
      return [seeds];
    }
    const stripped = name.replace(/_\p{Nd}+$/u, '');
    return this.passed.has(stripped) ? [[stripped]] : [];
  }

  /**
   * A test with any failed run has failed. A wildcard can mean several tests: one that failed fails
   * them all, and for must-fail tests, one that passed is what matters. After that, one test or seed
   * that was only ever skipped makes the name `not_run`.
   */
  verdict(name: string, mustFail: boolean): TestVerdict {
    const groups = this.groups(name);
    const runs = groups.flat();
    const sum = (counts: ReadonlyMap<string, number>): number => runs.reduce((n, run) => n + (counts.get(run) ?? 0), 0);
    const neverRan = runs.filter((n) => this.skipped.has(n) && !this.passed.get(n) && !this.failed.get(n));
    // One entry per test that ran: whether it failed.
    const each = groups
      .filter((group) => !group.every((n) => neverRan.includes(n)))
      .map((group) => group.some((n) => (this.failed.get(n) ?? 0) > 0));
    let status: TestVerdict['status'];
    if (mustFail && !each.every(Boolean)) {
      status = 'passed';
    } else if (!mustFail && each.some(Boolean)) {
      status = 'failed';
    } else if (neverRan.length > 0 || each.length === 0) {
      status = 'not_run';
    } else {
      status = mustFail ? 'failed' : 'passed';
    }
    return {
      name, status, mustFail, runs, neverRan,
      passed: sum(this.passed), failed: sum(this.failed), skipped: sum(this.skipped),
    };
  }
}

/** Sets the bins' `count` to the hits that passing runs account for. */
function leaveOutFailing(db: MemUCIS, coverage: Coverage, runs: Runs, notes: string[]): void {
  if (runs.failedAt.size === 0 && runs.skippedAt.size === 0 && runs.failedElsewhere.length === 0) {
    return;
  }
  const total = coverage.merged.length;
  const passing = new Array<bigint>(total).fill(0n);
  const failing = new Array<bigint>(total).fill(0n);
  const recorded = new Set<number>();
  for (const run of db.testHits.tests()) {
    const into = runs.failedAt.has(run) || runs.skippedAt.has(run) ? failing : passing;
    for (const { bin, count } of db.testHits.hits(run)) {
      if (bin < total) {
        recorded.add(run);
        into[bin]! += count;
      }
    }
  }
  const unknown = [...runs.failedAt].filter(([i]) => !recorded.has(i)).map(([, name]) => name);
  unknown.push(...runs.failedElsewhere);
  if (unknown.length > 0 && coverage.merged.some((merged, i) => merged > passing[i]! + failing[i]!)) {
    notes.push(
      `${countOf(unknown.length, 'failing run')} without per-run hits (${some(unknown)}): hits of these runs ` +
      'cannot be told apart, so merged counts are used and may include them');
  }
  for (const bin of coverage.bins()) {
    const rest = bin.merged - failing[bin.index]!;
    bin.count = passing[bin.index]! > rest ? passing[bin.index]! : rest;
  }
  const failed = [...runs.failedAt].filter(([i]) => recorded.has(i)).map(([, name]) => name);
  if (failed.length > 0) {
    notes.push(`hits of ${countOf(failed.length, 'failing run')} do not count for closure: ${some(failed)}`);
  }
  const skipped = [...runs.skippedAt].filter(([i]) => recorded.has(i)).map(([, name]) => name);
  if (skipped.length > 0) {
    notes.push(`hits recorded for ${countOf(skipped.length, 'skipped test')} do not count for closure: ${some(skipped)}`);
  }
}

// ── Waivers ─────────────────────────────────────────────────────────────────

/** Returns whether a waiver's scope pattern names a scope, or the covergroup around it. */
function scopeMatcher(pattern: string): (node: Node) => boolean {
  const globs = [waiverGlob(pattern)];
  if (!pattern.includes('/')) { // written like a plan's dotted name
    globs.push(waiverGlob(pattern.replaceAll('.', '/')));
  }
  // A leading wildcard is matched against the full path only. Against the short names, "*" would
  // mean every covergroup at any depth.
  const fullOnly = pattern.startsWith('*');
  return (start) => {
    for (let node: Node | null = start; node !== null; node = node.parent) {
      const names = fullOnly ? [node.path] : node.names();
      if (names.some((name) => globs.some((matches) => matches(name.join('/'))))) {
        return true;
      }
      if (!node.functional || node.type === ScopeTypeT.COVERGROUP) {
        return false;
      }
    }
    return false;
  };
}

/** Gives every bin its verdict; returns what each waiver did. */
function judgeBins(coverage: Coverage, waivers: WaiverSet, at: string): WaiverUse[] {
  const active = new Set(waivers.activeAt(at).waivers);
  const uses = waivers.waivers.map((waiver): WaiverUse => ({
    waiver,
    status: active.has(waiver) ? 'unmatched' : waiver.status === 'revoked' ? 'revoked' : 'expired',
    bins: [],
    staleBins: [],
  }));
  const live = uses.filter((use) => active.has(use.waiver)).map((use) => ({
    use,
    coversScope: scopeMatcher(use.waiver.scopePattern),
    coversBin: use.waiver.binPattern === '*' ? (): boolean => true : waiverGlob(use.waiver.binPattern),
  }));

  for (const node of coverage.nodes) {
    if (node.bins.length === 0) {
      continue;
    }
    const here = live.filter(({ coversScope }) => coversScope(node));
    const scopeName = coverage.displayName(node);
    for (const bin of node.bins) {
      const hit = bin.count >= bin.atLeast;
      const covering = here.filter(({ coversBin }) => coversBin(bin.name)).map(({ use }) => use);
      const first = covering[0]?.waiver;
      const name = `${scopeName}.${bin.name}`;
      bin.verdict = {
        name,
        path: [...node.path, bin.name].join('.'),
        status: hit ? 'hit' : (first?.kind ?? 'unhit'),
        count: bin.count,
        atLeast: bin.atLeast,
        waiver: first?.id ?? '',
        stale: hit && first !== undefined,
      };
      for (const use of covering) {
        (hit ? use.staleBins : use.bins).push(name);
      }
    }
  }
  for (const { use } of live) {
    if (use.bins.length > 0) {
      use.status = 'applied';
    } else if (use.staleBins.length > 0) {
      use.status = 'stale';
    }
  }
  return uses;
}

// ── Rows ────────────────────────────────────────────────────────────────────

function judgeRow(testpoint: ClosureTestpoint, coverage: Coverage, runs: Runs): ClosureRow {
  const row: ClosureRow = {
    testpoint, state: 'na', reason: 'not applicable', tests: [], bins: [], deferredCoverage: new Map(), errors: [],
  };
  if (testpoint.na) {
    return row;
  }
  row.tests = [
    ...testpoint.tests.map((name) => runs.verdict(name, false)),
    ...testpoint.mustFailTests.map((name) => runs.verdict(name, true)),
  ];
  const bins = new Map<number, Bin>();
  for (const binding of testpoint.coverage) {
    const why = binding.deferred || testpoint.deferred;
    if (why) {
      row.deferredCoverage.set(binding.path, why);
      continue;
    }
    const found = coverage.resolve(binding.type, binding.path);
    found.bins.forEach((bin) => bins.set(bin.index, bin));
    if (found.error) {
      row.errors.push(found.error);
    }
  }
  row.bins = inOrder(bins).map((bin) => bin.verdict!);
  [row.state, row.reason] = stateOf(row);
  return row;
}

function stateOf(row: ClosureRow): [RowState, string] {
  const { testpoint } = row;
  if (row.errors.length > 0) {
    return ['error', row.errors.join('; ')];
  }

  const tests = row.tests.filter((t) => !t.mustFail);
  const must = row.tests.filter((t) => t.mustFail);
  /** The parts that have names, each after its label. */
  const parts = (...labelled: [string, string[]][]): string =>
    labelled.filter(([, names]) => names.length > 0).map(([label, names]) => `${label}: ${some(names)}`).join('; ');

  const failing = parts(
    ['failed', tests.filter((t) => t.status === 'failed').map((t) => t.name)],
    ['must fail but passed', must.filter((t) => t.status === 'passed').map((t) => t.name)]);
  if (failing) {
    return ['failing', failing];
  }

  if (testpoint.deferred) {
    return ['deferred', testpoint.deferred];
  }
  if (testpoint.coverage.length > 0 && testpoint.coverage.every((b) => b.deferred)) {
    return ['deferred', [...row.deferredCoverage].map(([name, why]) => `${name}: ${why}`).join('; ')];
  }

  const notRun = parts(
    ['not run', tests.filter((t) => t.status === 'not_run').map(notRunText)],
    ['must-fail test not run', must.filter((t) => t.status === 'not_run').map(notRunText)]);
  if (notRun) {
    return ['not_run', notRun];
  }

  const unhit = row.bins.filter((b) => b.status === 'unhit').map((b) => b.name);
  const excused = [
    ...row.bins.filter((b) => b.status === 'waived'),
    ...row.bins.filter((b) => b.status === 'infeasible'),
  ];
  const onlyExcused = row.bins.length > 0 && excused.length === row.bins.length;
  if (unhit.length > 0 && row.tests.length > 0) {
    return ['open', `${unhit.length} of ${countOf(row.bins.length, 'bin')} not hit: ${some(unhit)}`];
  }

  let tail = '';
  if (excused.length > 0) {
    const ids = [...new Set(excused.map((b) => b.waiver))];
    tail += `; ${countOf(excused.length, 'bin')} waived or infeasible (${some(ids)})`;
  }
  if (row.deferredCoverage.size > 0) {
    tail += `; deferred: ${some([...row.deferredCoverage.keys()])}`;
  }

  if (tests.length > 0 && !onlyExcused) {
    const passed = `${countOf(tests.length, 'test')} passed`;
    if (row.bins.length === 0) {
      return ['tests_only', `${passed}; no coverage named${tail}`];
    }
    const hit = row.bins.filter((b) => b.status === 'hit').length;
    return ['closed', `${passed}, ${countOf(hit, 'bin')} hit${tail}`];
  }
  if (must.length > 0) {
    return ['must_fail', `failed as expected: ${some(must.map((t) => t.name))}${tail}`];
  }
  if (tests.length > 0) {
    return ['no_test', `its tests passed, but none of the coverage it names was seen${tail}`];
  }
  return ['no_test', `no test is mapped to it${tail}`];
}

/** The name, and which of its tests were skipped rather than absent. */
function notRunText({ name, neverRan }: TestVerdict): string {
  if (neverRan.length === 0) {
    return name;
  }
  return neverRan.length === 1 && neverRan[0] === name ? `${name} (skipped)` : `${name} (skipped: ${some(neverRan)})`;
}

// ── Gates and score ─────────────────────────────────────────────────────────

/** A stage with another name comes after all of these. */
const STAGE_ORDER: ReadonlyMap<string, number> = new Map([['V1', 0], ['V2', 1], ['V2S', 2], ['V3', 3]]);

function judgeGates(rows: readonly ClosureRow[]): GateResult[] {
  const rank = (stage: string): number => STAGE_ORDER.get(stage) ?? 99;
  return [...new Set(rows.map((r) => r.testpoint.stage).filter(Boolean))]
    .sort((a, b) => rank(a) - rank(b))
    .map((stage) => judgeGate(stage, rank(stage), rows));
}

/** A gate covers its own stage and the ones before it. */
function judgeGate(stage: string, rank: number, all: readonly ClosureRow[]): GateResult {
  const rows = all.filter(({ testpoint }) =>
    testpoint.stage === stage || (STAGE_ORDER.get(testpoint.stage) ?? 100) < rank);
  const blocking = rows.filter((r) => blocksGate(r.state));
  const deferred = rows.filter((r) => r.state === 'deferred');
  const mustFail = rows.filter((r) => r.state === 'must_fail');
  const excused = rows.filter((r) => (r.state === 'closed' || r.state === 'tests_only') &&
    (r.deferredCoverage.size > 0 || r.bins.some((b) => b.status === 'waived' || b.status === 'infeasible')));

  let message = blocking.length > 0
    ? `Stage ${stage} gate BLOCKED by ${blocking.length} of ${rows.length} rows: ${some(blocking.map((r) => r.testpoint.name))}`
    : `Stage ${stage} gate PASSED: ${countOf(rows.length, 'row')}`;
  const notCovered = all.length - rows.length;
  const extra = [
    ...(deferred.length > 0 ? [`${deferred.length} deferred`] : []),
    ...(mustFail.length > 0 ? [`${mustFail.length} must-fail`] : []),
    ...(notCovered > 0 ? [`${countOf(notCovered, 'row')} not covered by this gate`] : []),
  ];
  if (extra.length > 0) {
    message += ` (${extra.join(', ')})`;
  }
  return { stage, passed: blocking.length === 0, message, covered: rows.length, notCovered, blocking, deferred, mustFail, excused };
}

function scoreOf(coverage: Coverage): Score {
  const bins = coverage.functionalBins();
  const having = (status: BinVerdict['status']): number => bins.filter((b) => b.verdict!.status === status).length;
  const [hit, waived, infeasible] = [having('hit'), having('waived'), having('infeasible')];
  const total = bins.length;
  const adjustedTotal = total - waived - infeasible;
  return {
    hit, total, waived, infeasible, adjustedTotal,
    percent: total > 0 ? (100 * hit) / total : null,
    adjustedPercent: adjustedTotal > 0 ? (100 * hit) / adjustedTotal : null,
  };
}
