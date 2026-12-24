import path from 'node:path';
import type { ClosureTestpoint } from './Closure.js';
import { planText, readPlanSource } from './PlanSource.js';

/**
 * Allowed execution states for a testpoint or derived goal status.
 */
export type TestpointStatus = 'planned' | 'in_progress' | 'complete' | 'waived';

/**
 * Priority label of a testpoint: any text, such as high, medium, low or P1.
 */
export type Priority = string;

/**
 * Coverage object types that a testpoint may bind to.
 */
export type CoverageBindingType =
  | 'covergroup' | 'coverpoint' | 'cross' | 'bin' | 'functional'
  | 'assertion' | 'expression' | 'toggle' | 'line' | 'branch';

/**
 * A single coverage path binding declared by a testpoint.
 */
export interface CoverageBinding {
  type: CoverageBindingType;
  path: string;
  /** Why this coverage is put off; absent when it is not. */
  deferred?: string;
}

/**
 * Leaf verification item defined in a CovSight testplan.
 */
export interface Testpoint {
  name: string;
  description?: string;
  owner?: string;
  status: TestpointStatus;
  priority?: Priority;
  stage?: string;
  /** Test names, with `{key}` substitutions filled in. */
  tests?: string[];
  /** Tests that show a known bug: they are expected to fail. */
  mustFailTests?: string[];
  /** Why the row is put off; absent when it is not. */
  deferred?: string;
  /** The row is intentionally not mapped to anything. */
  na?: boolean;
  coverage: CoverageBinding[];
  requirements?: string[];
  custom?: Record<string, unknown>;
}

/**
 * Hierarchical grouping node for related goals and testpoints.
 */
export interface Goal {
  name: string;
  description?: string;
  owner?: string;
  status?: TestpointStatus;
  goals: Goal[];
  testpoints: Testpoint[];
}

/**
 * Fully parsed testplan file together with metadata needed for import resolution.
 */
export interface ParsedTestplan {
  filePath: string;
  name?: string;
  description?: string;
  formatVersion?: string;
  goals: Goal[];
  testpoints: Testpoint[];
  importPaths: string[];
  /** Values for `{key}` in test names. Those of the file that is opened also apply to the files it imports. */
  substitutions?: Record<string, unknown>;
}

/**
 * Validation or import-resolution error reported to the caller.
 */
export interface TestplanParseError {
  message: string;
  path?: string;
}

/**
 * Result of parsing or resolving a testplan.
 */
export type TestplanParseResult = { ok: true; plan: ParsedTestplan } | { ok: false; errors: TestplanParseError[] };

const VALID_STATUSES = new Set<TestpointStatus>(['planned', 'in_progress', 'complete', 'waived']);
const VALID_BINDING_TYPES = new Set<CoverageBindingType>([
  'covergroup', 'coverpoint', 'cross', 'bin', 'functional', 'assertion', 'expression', 'toggle', 'line', 'branch',
]);

/**
 * Parses and validates a YAML or JSON testplan file.
 *
 * Empty files, malformed YAML, and type mismatches are reported as structured
 * errors instead of throwing. Relative import paths are resolved immediately
 * against {@link filePath} so later import resolution can load them directly.
 *
 * Both spellings are read: the extension's own (`name`, `description`) and
 * covsight's (`title`, `desc`).
 *
 * @param source Raw YAML or JSON source text.
 * @param filePath Absolute or workspace-relative path of the source file.
 * @param substitutions Values for `{key}` in test names, instead of the file's own.
 */
export function parseTestplan(source: string, filePath: string, substitutions?: Record<string, unknown>): TestplanParseResult {
  if (source.trim().length === 0) {
    return { ok: false, errors: [{ message: 'Testplan source is empty' }] };
  }

  let parsed: unknown;
  try {
    parsed = readPlanSource(source);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, errors: [{ message: `Failed to parse testplan: ${message}` }] };
  }

  if (!isRecord(parsed)) {
    return { ok: false, errors: [{ message: 'Testplan root must be an object' }] };
  }

  const errors: TestplanParseError[] = [];
  const subs = substitutions ?? optionalRecord(parsed.substitutions, 'substitutions', errors) ?? {};
  const goals = parseGoalArray(parsed.goals, 'goals', subs, errors);
  const testpoints = parseTestpointArray(parsed.testpoints, 'testpoints', subs, errors);
  // `import_testplans` is OpenTitan's name for the same list.
  const importPaths = parseImports(parsed.imports === undefined ? parsed.import_testplans : parsed.imports, filePath, errors);
  const name = optionalText(parsed.name);
  const description = optionalText(parsed.description);
  const formatVersion = optionalText(parsed.formatVersion ?? parsed.format_version);

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    plan: {
      filePath,
      name,
      description,
      formatVersion,
      goals,
      testpoints,
      importPaths,
      substitutions: subs,
    },
  };
}

/**
 * Recursively resolves imported testplans and merges their goals and testpoints.
 *
 * Circular imports and excessive nesting are detected and returned as errors.
 * Imported content is appended without de-duplicating by name because multiple
 * files may intentionally contribute distinct goals with the same label. A file
 * that is imported along several ways is read once.
 *
 * @param plan Parsed root plan whose imports should be resolved.
 * @param loadFile Callback used to load imported files.
 * @param maxDepth Maximum allowed import recursion depth.
 */
export async function resolveImports(
  plan: ParsedTestplan,
  loadFile: (path: string) => Promise<string>,
  maxDepth = 100,
): Promise<TestplanParseResult> {
  return resolveImportsRecursive(plan, loadFile, maxDepth, 0, new Set<string>(), new Set<string>(), plan.substitutions ?? {});
}

/**
 * Flattens top-level and nested testpoints into a single list.
 *
 * A testpoint object referenced from several places appears once. Two rows that
 * share a name are two rows: dropping one would show the other's coverage for it.
 *
 * @param plan Parsed plan to traverse.
 */
export function flattenTestpoints(plan: ParsedTestplan): Testpoint[] {
  const result: Testpoint[] = [];
  const seen = new Set<Testpoint>();

  const add = (testpoint: Testpoint): void => {
    if (seen.has(testpoint)) {
      return;
    }
    seen.add(testpoint);
    result.push(testpoint);
  };

  for (const testpoint of plan.testpoints) {
    add(testpoint);
  }

  const visitGoal = (goal: Goal): void => {
    for (const testpoint of goal.testpoints) {
      add(testpoint);
    }
    for (const child of goal.goals) {
      visitGoal(child);
    }
  };

  for (const goal of plan.goals) {
    visitGoal(goal);
  }

  return result;
}

/**
 * The rows as the closure rules need them, in covsight's order: those of the
 * plan itself first, then those of each goal, before its sub-goals.
 */
export function closureTestpoints(plan: ParsedTestplan): ClosureTestpoint[] {
  return flattenTestpoints(plan).map(toClosureTestpoint);
}

/** One row as the closure rules need it. */
export function toClosureTestpoint(testpoint: Testpoint): ClosureTestpoint {
  return {
    name: testpoint.name,
    stage: testpoint.stage ?? '',
    na: testpoint.na ?? false,
    tests: testpoint.tests ?? [],
    mustFailTests: testpoint.mustFailTests ?? [],
    coverage: testpoint.coverage.map(({ type, path: bindingPath, deferred }) => ({ type, path: bindingPath, deferred: deferred ?? '' })),
    deferred: testpoint.deferred ?? '',
  };
}

/**
 * Derives a goal status from all descendant testpoints and child goals.
 *
 * Empty goals default to {@code planned}. A mix of complete and waived children
 * is considered complete, while any in-progress activity keeps the goal marked
 * {@code in_progress}.
 *
 * @param goal Goal whose recursive status should be computed.
 */
export function computeGoalStatus(goal: Goal): TestpointStatus {
  const childStatuses = [...goal.testpoints.map((testpoint) => testpoint.status), ...goal.goals.map((child) => computeGoalStatus(child))];

  if (childStatuses.length === 0) {
    return 'planned';
  }
  if (childStatuses.includes('in_progress')) {
    return 'in_progress';
  }
  if (childStatuses.every((status) => status === 'complete' || status === 'waived')) {
    return 'complete';
  }
  if (childStatuses.some((status) => status === 'complete' || status === 'in_progress')) {
    return 'in_progress';
  }
  return 'planned';
}

async function resolveImportsRecursive(
  plan: ParsedTestplan,
  loadFile: (path: string) => Promise<string>,
  maxDepth: number,
  depth: number,
  stack: Set<string>,
  done: Set<string>,
  substitutions: Record<string, unknown>,
): Promise<TestplanParseResult> {
  if (depth > maxDepth) {
    return { ok: false, errors: [{ message: `Maximum import depth of ${maxDepth} exceeded`, path: plan.filePath }] };
  }
  if (stack.has(plan.filePath)) {
    return { ok: false, errors: [{ message: `Circular import detected for ${plan.filePath}`, path: plan.filePath }] };
  }

  const nextStack = new Set(stack);
  nextStack.add(plan.filePath);

  const merged: ParsedTestplan = {
    ...plan,
    goals: [...plan.goals],
    testpoints: [...plan.testpoints],
    importPaths: [...plan.importPaths],
  };

  for (const importPath of plan.importPaths) {
    if (nextStack.has(importPath)) {
      return { ok: false, errors: [{ message: `Circular import detected for ${importPath}`, path: importPath }] };
    }

    if (done.has(importPath)) {
      continue;
    }

    let importedSource: string;
    try {
      importedSource = await loadFile(importPath);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, errors: [{ message: `Failed to load import ${importPath}: ${message}`, path: importPath }] };
    }

    // covsight fills in every name with the values of the file that was opened. It does not use
    // those of the imported file or of the import entry, so neither does this.
    const parsed = parseTestplan(importedSource, importPath, substitutions);
    if (!parsed.ok) {
      return parsed;
    }

    const resolved = await resolveImportsRecursive(parsed.plan, loadFile, maxDepth, depth + 1, nextStack, done, substitutions);
    if (!resolved.ok) {
      return resolved;
    }

    done.add(importPath);
    merged.goals.push(...resolved.plan.goals);
    merged.testpoints.push(...resolved.plan.testpoints);
    merged.importPaths = [...new Set([...merged.importPaths, importPath, ...resolved.plan.importPaths])];
  }

  return { ok: true, plan: merged };
}

function parseImports(value: unknown, filePath: string, errors: TestplanParseError[]): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    errors.push({ message: 'imports must be an array', path: 'imports' });
    return [];
  }

  const baseDir = path.dirname(filePath);
  return value.flatMap((entry: unknown, index) => {
    const target = isRecord(entry) ? entry.path : entry;
    if (typeof target !== 'string' || target.length === 0) {
      errors.push({ message: 'import path must be a non-empty string', path: `imports[${index}]` });
      return [];
    }
    return [path.resolve(baseDir, target)];
  });
}

function parseGoalArray(value: unknown, currentPath: string, subs: Record<string, unknown>, errors: TestplanParseError[]): Goal[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    errors.push({ message: 'goals must be an array', path: currentPath });
    return [];
  }
  return value.flatMap((entry, index) => {
    const parsed = parseGoal(entry, `${currentPath}[${index}]`, subs, errors);
    return parsed ? [parsed] : [];
  });
}

function parseTestpointArray(value: unknown, currentPath: string, subs: Record<string, unknown>, errors: TestplanParseError[]): Testpoint[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    errors.push({ message: 'testpoints must be an array', path: currentPath });
    return [];
  }
  return value.flatMap((entry, index) => {
    const parsed = parseTestpoint(entry, `${currentPath}[${index}]`, subs, errors);
    return parsed ? [parsed] : [];
  });
}

function parseGoal(value: unknown, currentPath: string, subs: Record<string, unknown>, errors: TestplanParseError[]): Goal | null {
  if (!isRecord(value)) {
    errors.push({ message: 'goal must be an object', path: currentPath });
    return null;
  }

  const name = requiredText(value.name ?? (value.title === '' ? value.id : value.title ?? value.id), `${currentPath}.name`, errors);
  const description = optionalText(value.description ?? value.desc);
  const owner = optionalText(value.owner);
  const status = optionalStatus(value.status, `${currentPath}.status`, errors);
  const goals = parseGoalArray(value.goals, `${currentPath}.goals`, subs, errors);
  const testpoints = parseTestpointArray(value.testpoints, `${currentPath}.testpoints`, subs, errors);

  if (name === null) {
    return null;
  }

  return { name, description, owner, status, goals, testpoints };
}

function parseTestpoint(value: unknown, currentPath: string, subs: Record<string, unknown>, errors: TestplanParseError[]): Testpoint | null {
  if (!isRecord(value)) {
    errors.push({ message: 'testpoint must be an object', path: currentPath });
    return null;
  }

  const name = requiredText(value.name, `${currentPath}.name`, errors);
  const description = optionalText(value.description ?? value.desc);
  const owner = optionalText(value.owner);
  const status = optionalStatus(value.status, `${currentPath}.status`, errors) ?? 'planned';
  const priority = optionalText(value.priority);
  const stage = optionalText(value.stage);
  const testNames = optionalStringArray(value.tests, `${currentPath}.tests`, errors);
  const notMapped = testNames?.length === 1 && testNames[0] === 'N/A';
  const tests = notMapped ? [] : testNames?.flatMap((test) => expandTemplate(test, subs));
  const mustFailTests = optionalStringArray(value.must_fail_tests, `${currentPath}.must_fail_tests`, errors)
    ?.flatMap((test) => expandTemplate(test, subs));
  const deferred = deferral(value.deferred);
  const na = notMapped || isTruthy(value.na);
  const coverage = parseCoverageArray(value.coverage, `${currentPath}.coverage`, errors);
  const requirements = parseRequirements(value.requirements, `${currentPath}.requirements`, errors);
  const custom = optionalRecord(value.custom, `${currentPath}.custom`, errors);

  if (name === null) {
    return null;
  }

  return {
    name,
    description,
    owner,
    status,
    priority,
    stage,
    tests,
    mustFailTests,
    deferred,
    na,
    coverage,
    requirements,
    custom,
  };
}

/** Fills in `{key}`: a list of values gives one name for each, and an unknown key stays as it is. */
function expandTemplate(template: string, subs: Record<string, unknown>): string[] {
  let names = [template];
  for (const key of new Set(Array.from(template.matchAll(/\{([\p{L}\p{N}_]+)\}/gu), (match) => match[1]))) {
    const value = Object.hasOwn(subs, key) ? subs[key] : null;
    if (value === null || value === undefined) {
      continue;
    }
    const texts = (Array.isArray(value) ? value : [value]).map(planText);
    names = names.flatMap((name) => texts.map((text) => name.replaceAll(`{${key}}`, () => text)));
  }
  return names;
}

/** The reason of a `deferred` entry; a bare `true` gives none. */
function deferral(value: unknown): string | undefined {
  if (value === true) {
    return 'no reason given';
  }
  return isTruthy(value) ? planText(value) : undefined;
}

/** What counts as true in Python, where an empty text, list or object does not. */
function isTruthy(value: unknown): boolean {
  if (typeof value === 'object' && value !== null) {
    return Object.keys(value).length > 0;
  }
  return Boolean(value);
}

/** Requirements are texts, or links with a system, a project, an item and a URL. */
function parseRequirements(value: unknown, currentPath: string, errors: TestplanParseError[]): string[] | undefined {
  if (!Array.isArray(value)) {
    return optionalStringArray(value, currentPath, errors);
  }
  const texts = value.map((entry: unknown) => (isRecord(entry)
    ? [entry.system, entry.project, entry.item_id, entry.url].map(optionalText).filter(Boolean).join(' ')
    : entry));
  return optionalStringArray(texts, currentPath, errors);
}

function parseCoverageArray(value: unknown, currentPath: string, errors: TestplanParseError[]): CoverageBinding[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    errors.push({ message: 'coverage must be an array', path: currentPath });
    return [];
  }
  return value.flatMap((entry, index) => {
    const parsed = parseCoverageBinding(entry, `${currentPath}[${index}]`, errors);
    return parsed ? [parsed] : [];
  });
}

function parseCoverageBinding(value: unknown, currentPath: string, errors: TestplanParseError[]): CoverageBinding | null {
  if (!isRecord(value)) {
    errors.push({ message: 'coverage binding must be an object', path: currentPath });
    return null;
  }

  const type = value.type === undefined ? 'functional' : value.type;
  if (typeof type !== 'string' || !VALID_BINDING_TYPES.has(type as CoverageBindingType)) {
    errors.push({ message: 'coverage type must be a valid binding type', path: `${currentPath}.type` });
    return null;
  }

  const bindingPath = value.path;
  if (typeof bindingPath !== 'string' || bindingPath.length === 0) {
    errors.push({ message: 'coverage path must be a non-empty string', path: `${currentPath}.path` });
    return null;
  }

  const deferred = deferral(value.deferred);
  return { type: type as CoverageBindingType, path: bindingPath, ...(deferred === undefined ? {} : { deferred }) };
}

function requiredText(value: unknown, currentPath: string, errors: TestplanParseError[]): string | null {
  const text = optionalText(value);
  if (text) {
    return text;
  }
  errors.push({ message: 'value must be a non-empty string', path: currentPath });
  return null;
}

/** A text to show. A number or another value gives its text, as covsight prints it. */
function optionalText(value: unknown): string | undefined {
  return value === undefined || value === null ? undefined : planText(value);
}

function optionalStringArray(value: unknown, currentPath: string, errors: TestplanParseError[]): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    errors.push({ message: 'value must be an array of strings', path: currentPath });
    return undefined;
  }

  const items: string[] = [];
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string') {
      errors.push({ message: 'value must be a string', path: `${currentPath}[${index}]` });
      continue;
    }
    items.push(entry);
  }
  return items;
}

function optionalRecord(value: unknown, currentPath: string, errors: TestplanParseError[]): Record<string, unknown> | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (isRecord(value)) {
    return value;
  }
  errors.push({ message: 'value must be an object', path: currentPath });
  return undefined;
}

function optionalStatus(value: unknown, currentPath: string, errors: TestplanParseError[]): TestpointStatus | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string' && VALID_STATUSES.has(value as TestpointStatus)) {
    return value as TestpointStatus;
  }
  errors.push({ message: 'status must be a valid testpoint status', path: currentPath });
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
