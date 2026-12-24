# Changelog

All notable changes to CovSight for VS Code are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [0.3.1] — 2026-12-24

#### Fixed
- Opening a `.cdb` file reads it again. Before, a file that had changed since it was
  first opened showed its old numbers until `Refresh`, also after its tab was closed.
  A click on a database in the side bar reads the file again too, and its open tab,
  the coverage tree, the verdicts and the source marks follow, as they do on `Refresh`.
- A file that can no longer be read shows the error in its tab, not the numbers read
  before.
- While the tab in front shows a file that could not be opened, the side bar shows no
  database. Before, it kept the numbers of the previous one. Going back to the tab of
  a good file selects that file again, and going back to the failed one tries again.
- The "Tests" section shows the date of each test when the file holds it as a number,
  which was shown as "—". Dates read as in covsight's HTML report, such as
  `2026-12-22 22:22:33 UTC`, or without a zone when the file does not record one.
- The hotspots table names the type of a covergroup bin "Coverage", not `0x1`.

Verdicts, gates, the score and the counts have not changed.

---

## [0.3.0] — 2026-12-24

Shows for each testplan row whether it is closed, and why, with the same verdicts as
`covsight testplan closure`. Nothing else needs to be installed.

#### Added
- The testplan tree shows the verdicts of `covsight testplan closure`, without
  covsight installed: each row's state and reason and the gate it blocks; above
  the plan each stage gate with the rows that block it and the known exceptions,
  the coverage score, and what each waiver did.
- The page of a testplan row shows its tests, bins, waivers and the gates it blocks.
  Gates have a page too. An open page follows the plan and the database.
- `CovSight: Choose Waiver File` uses the waivers in a file instead of those stored
  in the database, as `--waivers` does, until VS Code is closed.
  `CovSight: Use the Waivers Stored in the Database` goes back.
- Testplans in the format of the `covsight` command open, as YAML or JSON: any
  priority text, the coverage types `bin`, `expression` and `functional`,
  `must_fail_tests`, `deferred`, `na`, `substitutions`, imports with a `path`, and
  a number as `format_version`. The editor's checks for `.testplan` files know them too.
- The dashboard, the page of a `.cdb` file and the line above the coverage tree
  give the closure score of `covsight show summary`: covergroup bins hit, not
  counting runs that failed or were skipped. The other counts there have not
  changed: like those of `covsight show`, they include every run. So a database
  with failing runs can show two numbers, such as 982 and 964 of 1018 bins.

#### Changed
- With a database open, a testplan row shows its verdict where it showed the
  percentage of its bins. Hits of failing test runs do not count for it.
- The testplan section of the dashboard shows the stage gates and each row's
  verdict and reason, where it showed a percentage with "Met", "At Risk" or
  "Missing". An open dashboard follows the plan, the database and the waivers.
- The example testplans name toggle coverage as `toggle`, not `covergroup`.
- In a coverage path of a testplan, `*` stands for any text, dots included, as in
  the `covsight` command.

---

## [0.2.1] — 2026-12-23

Opens the databases that today's CovSight tools write, and no longer reports
something as covered when it was not measured. Percentages can differ from 0.2.0
for the reasons below.

#### Added
- The dashboard lists the tests in the database, each with its status. A test
  without a recorded status is shown as `unknown`, not as passed.
- A `.cdb` file that can't be read shows the reason in its editor tab.

#### Changed
- Built on the released `@covsight/core` 0.3.5.
- The example databases are in the layout current tools write, and every row of
  the three example testplans matches its database.
- The testplan view updates when the coverage goal or the bin settings change.

#### Fixed
- Excluded bins are no longer counted in totals or listed as uncovered.
- A testplan row whose coverage path is not in the database is an error that names
  the path. Neither the row nor a goal above it is met.
- An item with no bins to cover has nothing to measure; it was shown as 100%.
- Coverage just below the goal, such as 999 of 1000 bins, is no longer rounded up
  to 100% and met.
- Two testplan rows with the same name each show their own coverage. The second one
  used to show the coverage of the first.

---

## [0.2.0] — 2026-05-17

### Complete rewrite — CovSight NCDB backend

This release replaces the legacy `pyucis` SQLite backend with the `@covsight/core`
NCDB engine. It is a breaking change: `.cdb` files must be in NCDB format.

#### Added
- **Coverage Hierarchy** tree view using `@covsight/core` scope model
- **Coverage Dashboard** with summary bar, per-type table, and uncovered hotspots
- **Testplan support** — load `.testplan` / YAML files; view goal/testpoint tree with live coverage percentages
- **Testplan JSON Schema** — full IntelliSense for `.testplan` files when YAML by Red Hat is installed
- **File coverage** published to VS Code Testing panel (statement + branch)
- **Toggle decorations** — gutter color coding for signal toggle coverage
- **Path Mappings** — remap database source paths to workspace paths
- **Coverage filter** commands: show all / covered / uncovered
- **`CovSight: Show Unbound Coverage Scopes`** command
- **Getting Started walkthrough**
- `.cdb` file language registration with custom icon

#### Changed
- Extension renamed from `pyucis-view` to `covsight`
- Publisher changed from `pyucis` to `covsight`
- All command IDs updated: `pyucis.*` → `covsight.*`
- Build system migrated from `tsc` to `esbuild`
- Test framework: Jest (model layer unit tests)
- Minimum VS Code version: 1.88

#### Removed
- SQLite (`sql.js`) backend — replaced by `@covsight/core` NCDB reader
- Custom editor for `.cdb` files — replaced by tree + dashboard views

---

## [0.1.0] — Internal prototype

Initial prototype using `pyucis` SQLite schema. Never published to the Marketplace.
