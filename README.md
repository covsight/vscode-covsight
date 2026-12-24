# CovSight for VS Code

**CovSight** is a Visual Studio Code extension for viewing functional and code coverage data from simulation databases. It is part of the [CovSight ecosystem](https://covsight.github.io) — a set of open-source tools for coverage-driven verification.

---

## Features

- 🗄️ **Coverage Hierarchy** — Browse covergroups, coverpoints, crosses, toggle signals, branches, FSMs, and assertion monitors in a tree view
- 📊 **Coverage Dashboard** — Overall summary bar, per-type breakdown table, and uncovered hotspots
- 🖊️ **Inline Source Annotations** — Toggle coverage displayed as gutter decorations; file coverage published to VS Code's Testing panel
- 📋 **Testplan Integration** — Load a YAML or JSON testplan; see for each testpoint whether it is closed and why, and which stage gates pass. The verdicts are those of `covsight testplan closure`
- ✅ **YAML IntelliSense** — Full schema validation and autocomplete for `.testplan` files (requires [YAML by Red Hat](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml))
- 🔍 **Workspace Discovery** — Automatically detects `.cdb` files in the workspace

---

## Requirements

- **VS Code** ≥ 1.88
- **Recommended:** [YAML by Red Hat](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml) for testplan IntelliSense

---

## Getting Started

1. **Open your workspace** containing one or more `.cdb` files. CovSight discovers them automatically.
2. **Click a database** in the *Coverage Databases* panel to activate it — the *Coverage Hierarchy* populates.
3. **Open a testplan** with `CovSight: Open Testplan` to see the verdict of each testpoint in the *Testplan* panel.

> Run the **CovSight: Getting Started** walkthrough (`Help › Walkthroughs`) for a guided introduction.

---

## Coverage Hierarchy

The *Coverage Hierarchy* panel (Explorer sidebar) shows the full scope tree.

### Icon Legend

| Icon | Scope Type |
|------|------------|
| `package` | Instance / Module |
| `graph` | Covergroup / Coverinstance |
| `graph-line` | Coverpoint |
| `symbol-structure` | Cross coverage |
| `symbol-boolean` | Toggle signal |
| `git-branch` | Branch / Condition / Expression |
| `symbol-enum` | FSM states / transitions |

Each node shows a **coverage percentage** (covered bins / total bins). The icon color reflects status: green = goal met, red = not met, no color = nothing to measure. Excluded bins are not counted. Hits of every run are counted, those of failed runs too; when that makes a difference, a line above the tree gives the closure score, which leaves them out.

### Filter Commands

| Command | Description |
|---------|-------------|
| `CovSight: Show All Items` | Clear filter — show everything |
| `CovSight: Show Uncovered Items` | Show only scopes below the coverage goal |
| `CovSight: Show Covered Items` | Show only fully-covered scopes |

---

## Source Annotations

CovSight publishes **file coverage** to VS Code's built-in Testing panel. Open any source file that appears in the database — coverage is shown in the editor gutter and summary bar.

For **toggle signals**, CovSight adds gutter decorations color-coded by direction:
- 🟢 Both `0→1` and `1→0` transitions hit
- 🟡 Only one direction hit
- 🔴 Neither direction hit

Toggle decorations are toggled with `CovSight: Toggle Source Decorations` (default off).

---

## Testplan

A CovSight testplan says which tests and which coverage show that a feature is verified. CovSight reads the format of the `covsight` command, as YAML or JSON. Files named `*.testplan`, `*testplan*.yaml` or `*testplan*.yml` are found in the workspace; open any other with `CovSight: Open Testplan`.

### Structure

```yaml
format_version: 1
name: uart
goals:
  - id: functional
    title: Functional verification
    testpoints:
      - name: uart_reset
        stage: V1
        priority: high
        tests: [uart_smoke, uart_reset_test]
        coverage:
          - type: covergroup
            path: uart_env.uart_reset_cg

testpoints:
  - name: uart_baud
    stage: V1
    tests: [uart_smoke]
    coverage:
      - type: coverpoint
        path: cg_uart.cp_baud
      - type: coverpoint
        path: cg_uart.cp_parity
        deferred: parity is added in the next release
  - name: uart_dma
    stage: V2
    deferred: DMA is planned for the next chip
  - name: uart_break
    stage: V2
    must_fail_tests: [uart_break_bug_test]
  - name: uart_irda
    stage: V2
    na: true
```

| Field | Description |
|-------|-------------|
| `stage` | The stage whose gate needs the testpoint: `V1`, `V2`, `V2S`, `V3`, or a name of your own, which comes after `V3` |
| `tests` | Tests that must pass. `name` also means its seeds (`name_1`, `name_2`); `name_*` means every test that starts with `name_` |
| `coverage` | Coverage that must be hit |
| `must_fail_tests` | Tests that show a known bug. When one passes, the testpoint is `failing`: the bug may be fixed |
| `deferred` | Why a testpoint, or one entry of its `coverage`, is not expected yet |
| `na` | `true` when the testpoint does not apply to this design |

### Coverage Binding Types

| Type | Description |
|------|-------------|
| `covergroup` | Entire covergroup scope |
| `coverpoint` | Specific coverpoint |
| `cross` | Cross coverage point |
| `functional` | Any of the three above, or one bin |
| `bin` | One bin |
| `assertion` | SVA assertion |
| `toggle` | Signal toggle scope |
| `line` | Statement/line coverage |
| `branch` | Branch coverage |
| `expression` | Expression or condition coverage |

A path can be the full path in the database, or start at the covergroup (`cg_uart.cp_baud`). In a path, `*` stands for any text, dots included (`top.*.reset_cg`), and `?` for one character.

### Verdicts

With a database open, each testpoint shows a state and the reason for it. They are the verdicts of `covsight testplan closure`, which need not be installed. The first state in this table that fits is the one shown.

| State | Meaning | Stage gate |
|-------|---------|------------|
| `na` | The plan says that it does not apply | passes |
| `error` | The plan names coverage that is not in the database, or not of that type | blocks |
| `failing` | A test failed, or a test that must fail passed | blocks |
| `deferred` | The plan says that it is not expected yet, and why | passes, listed |
| `not_run` | A test has no run in the database, or was skipped | blocks |
| `open` | The tests passed, but a bin is not hit and not waived | blocks |
| `closed` | All tests passed, and every bin is hit, waived or infeasible | passes |
| `tests_only` | All tests passed; the plan names no coverage | passes |
| `must_fail` | It has only tests that must fail, and they failed | passes, listed |
| `no_test` | No test is mapped to it, or none of the coverage it names was seen (all of it is waived) | blocks |

Hits of test runs that failed or were skipped do not count. When they cannot be told apart, a note under *Functional coverage* says so.

Click a testpoint for its page: its tests, bins and waivers, and the gates it blocks.

### Stage Gates

Above the testpoints is one gate for each stage. A gate looks at the testpoints of its stage and of all stages before it, and passes when none of them blocks. Open it in the tree, or click it for its page, to see the testpoints that block it and the **known exceptions**: those that it let pass although they are deferred, must fail, or have waived or deferred coverage.

### Waivers

A waiver accepts bins that are not hit. CovSight uses the waivers stored in the database. To use a file instead, as `covsight testplan closure --waivers` does, take one of these from the `…` menu of the *Testplan* panel, or from the Command Palette:

| Command | Description |
|---------|-------------|
| `CovSight: Choose Waiver File` | Use the waivers in a JSON file. CovSight follows changes to the file |
| `CovSight: Use the Waivers Stored in the Database` | Go back to the stored waivers |

The choice lasts until VS Code is closed or reloaded. *Waivers* in the tree names the file in use and lists each waiver with what it did. When the waivers cannot be read, no verdicts are shown, and the tree says why.

### Testpoint Status

`status` is what the author of the plan says about the work. It has no effect on the verdict.

| Status | Meaning |
|--------|---------|
| `planned` | Not yet started |
| `in_progress` | Work underway |
| `complete` | Objectives met |
| `waived` | Will not be implemented |

---

## Dashboard

Open the Coverage Dashboard from the *Coverage Hierarchy* toolbar or with `CovSight: Show Coverage Dashboard`.

Sections:
- **Overall Coverage** — bins covered, counting every run, and below it the closure score: covergroup bins hit, not counting runs that failed or were skipped. Both are the numbers of `covsight show summary`; with code coverage in the database, the first includes that too
- **By Type** — coverage percentage per scope type
- **Hotspots** — lowest-hit uncovered bins (most actionable gaps)
- **Testplan Closure** — the stage gates, and the verdict and reason of each row (when a testplan is loaded)
- **Tests** — each test in the database with its status, date and CPU time; `unknown` means that the database has no status for the test

---

## Configuration

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `covsight.autoDetect` | boolean | `true` | Auto-discover `.cdb` files on workspace open |
| `covsight.filePatterns` | string[] | `["**/*.cdb"]` | Glob patterns for database discovery |
| `covsight.coverageGoal` | number | `100` | Target coverage percentage (0–100) |
| `covsight.warningThreshold` | number | `80` | Percentage below which items show a warning |
| `covsight.excludeIgnoredBins` | boolean | `true` | Exclude `IGNOREBIN` from calculations |
| `covsight.excludeIllegalBins` | boolean | `true` | Exclude `ILLEGALBIN` from calculations |
| `covsight.defaultFilter` | string | `"all"` | Default tree filter: `all`, `covered`, or `uncovered` |
| `covsight.pathMappings` | object | `{}` | Map database source paths to workspace paths |
| `covsight.showDecorations` | boolean | `false` | Enable toggle decorations by default |

---

## Path Mappings

If your `.cdb` file was produced on a different machine or with different absolute paths, use `covsight.pathMappings` to remap them:

```json
"covsight.pathMappings": {
  "/ci/build/rtl/": "/home/me/projects/myblock/rtl/"
}
```

The longest matching prefix wins. Paths that do not match any mapping are passed through unchanged.

---

## Recommended Extensions

- [YAML by Red Hat](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml) — provides IntelliSense, hover documentation, and validation for `.testplan` files using the bundled JSON schema.

---

## Known Limitations

- **Single active database** — only one `.cdb` can be active at a time; multi-database merge is not yet supported.
- **Testplans come from files** — a testplan stored in the database is not shown; open the plan file.
- **No write support** — CovSight is read-only; it cannot modify coverage data.
- **Toggle decorations require source paths** — the database must contain file path information for inline annotations to work.
