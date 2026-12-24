import { closureTestpoints, parseTestplan, resolveImports, type ParsedTestplan } from '../TestplanModel';

/** Expected values here are what covsight 0.9.2 (`load_testplan`) gives for the same text. */
function parse(source: string, filePath = '/plans/main.yaml'): ParsedTestplan {
  const parsed = parseTestplan(source, filePath);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  return parsed.plan;
}

const testsOf = (plan: ParsedTestplan): Record<string, readonly string[]> =>
  Object.fromEntries(closureTestpoints(plan).map((row) => [row.name, row.tests]));

describe('plans in the format of covsight', () => {
  it('reads every field of a row that a verdict depends on', () => {
    const plan = parse(`
format_version: 1
testpoints:
  - name: R1
    stage: V2
    desc: what it checks
    priority: P1
    tests: [a]
    must_fail_tests: [b]
    deferred: after M8
    requirements: [REQ-1, {system: jira, item_id: R-2}]
    coverage: [{type: functional, path: cg, deferred: soon}, {type: bin, path: cg.cp.b}, {type: expression, path: m}, {path: any}]
`);
    expect(plan.formatVersion).toBe('1');
    expect(plan.testpoints[0]).toMatchObject({ description: 'what it checks', priority: 'P1', requirements: ['REQ-1', 'jira R-2'] });
    expect(closureTestpoints(plan)).toEqual([{
      name: 'R1', stage: 'V2', na: false, tests: ['a'], mustFailTests: ['b'], deferred: 'after M8',
      coverage: [
        { type: 'functional', path: 'cg', deferred: 'soon' },
        { type: 'bin', path: 'cg.cp.b', deferred: '' },
        { type: 'expression', path: 'm', deferred: '' },
        { type: 'functional', path: 'any', deferred: '' },
      ],
    }]);
  });

  it('knows a row that is not mapped, and a deferral without a reason', () => {
    const rows = closureTestpoints(parse(`
testpoints:
  - {name: word, tests: ["N/A"]}
  - {name: flag, na: yes}
  - {name: mapped, na: no}
  - {name: bare, deferred: true}
  - {name: none, deferred: false}
  - {name: blank, deferred: ""}
`));
    expect(rows.map((row) => row.na)).toEqual([true, true, false, false, false, false]);
    expect(rows[0]?.tests).toEqual([]);
    expect(rows.map((row) => row.deferred)).toEqual(['', '', '', 'no reason given', '', '']);
  });

  it('names a goal by its title, or by its id without one', () => {
    const plan = parse('goals: [{id: g1, title: Reset, desc: all resets, status: ""}, {id: g2, title: ""}]');
    expect(plan.goals.map((goal) => goal.name)).toEqual(['Reset', 'g2']);
    expect(plan.goals[0]?.description).toBe('all resets');
  });

  it('gives the rows of the plan first, then those of each goal before its sub-goals', () => {
    const rows = closureTestpoints(parse(`
goals:
  - title: a
    goals: [{title: b, testpoints: [{name: third}]}]
    testpoints: [{name: second}]
testpoints: [{name: first}]
`));
    expect(rows.map((row) => row.name)).toEqual(['first', 'second', 'third']);
  });

  it('fills in {key} in test names, in every combination, and leaves unknown keys', () => {
    expect(testsOf(parse(`
substitutions: {seed: [1, 2], mode: [x, y], none: ~}
testpoints: [{name: R, tests: ["t_{seed}_{mode}", "{seed}{seed}", "{other}{none}", plain]}]
`))).toEqual({ R: ['t_1_x', 't_1_y', 't_2_x', 't_2_y', '11', '22', '{other}{none}', 'plain'] });
  });

  it('reads unquoted values as PyYAML does, since they become part of test names', () => {
    expect(testsOf(parse(`
substitutions: {v: [on, "on", 1.0, 2.50, 1e5, 010, 08, 1_000, 0x1F, 1:30, -3, .5, 2026-01-02, 12345678901234567890]}
testpoints: [{name: R, tests: ["{v}"]}]
`))).toEqual({
      R: ['True', 'on', '1.0', '2.5', '1e5', '8', '08', '1000', '31', '90', '-3', '0.5', '2026-01-02', '12345678901234567890'],
    });
  });

  it('opens JSON that is not YAML, and takes the last of a repeated key', () => {
    expect(testsOf(parse('{\n\t"testpoints": [\n\t\t{"name": "a", "name": "b", "tests": ["t"]}\n\t]\n}'))).toEqual({ b: ['t'] });
    expect(testsOf(parse('testpoints: [{name: a, name: b, tests: [t]}]'))).toEqual({ b: ['t'] });
  });

  it('reads an imported file once, and fills in its names from the plan that is opened', async () => {
    const files: Record<string, string> = {
      '/plans/sub/a.yaml': 'substitutions: {x: own, k: own}\nimports: [{path: ../c.yaml}]\ntestpoints: [{name: A, tests: ["{x}_{k}"]}]',
      '/plans/c.yaml': 'testpoints: [{name: C, tests: ["{x}"]}]',
    };
    const plan = parse(`
substitutions: {x: root}
imports: [{path: sub/a.yaml, substitutions: {x: entry}}, c.yaml]
testpoints: [{name: M}]
`);
    const resolved = await resolveImports(plan, async (file) => files[file] ?? Promise.reject(new Error(`no ${file}`)));
    if (!resolved.ok) {
      throw new Error(JSON.stringify(resolved.errors));
    }
    expect(testsOf(resolved.plan)).toEqual({ M: [], A: ['root_{k}'], C: ['root'] });
    expect(closureTestpoints(resolved.plan)).toHaveLength(3);
    expect(parse('import_testplans: [c.yaml]').importPaths).toEqual(['/plans/c.yaml']);
  });
});
