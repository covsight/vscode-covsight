import {
    BinVerdict, ClosureRow, GateResult, Goal, PlanVerdicts, TestVerdict, Testpoint, TestplanNode, Tone,
    blocksGate, collectGoalTestpoints, countOf, scoreText, toneOf,
} from '../../model/index.js';

/** A page lists at most this many bins. */
const MAX_BINS = 1000;

const TONE_CLASS: Readonly<Record<Tone, string>> = {
    good: 'pass-text', exception: 'known-text', open: 'warn-text', bad: 'fail-text', neutral: '',
};

const BIN_CLASS: Readonly<Record<BinVerdict['status'], string>> = {
    unhit: 'fail-text', waived: 'known-text', infeasible: 'known-text', hit: 'pass-text',
};

type Judged = PlanVerdicts & { ok: true };

/**
 * The page of a testpoint, goal or gate.
 *
 * @param verdicts Null while no database is open.
 */
export function renderNodeDetail(node: TestplanNode, verdicts: PlanVerdicts | null): string {
    switch (node.kind) {
        case 'gate':
            return renderGateDetail(node.detail as GateResult);
        case 'testpoint':
            return renderTestpointDetail(node.detail as Testpoint, verdicts);
        default:
            return renderGoalDetail(node.detail as Goal, verdicts);
    }
}

/** The page of a node that was shown before, and is not in the tree now. */
export function renderNodeGone(shown: TestplanNode, verdicts: PlanVerdicts | null): string {
    // Without verdicts there are no gates, whatever the plan says.
    return page(shown.label, shown.kind === 'gate' && !verdicts?.ok
        ? metadata([noVerdict(verdicts)])
        : '<p class="empty-message">This is no longer in the open testplan.</p>');
}

/** The plan's part of the dashboard: the gates and every row, or why there are no verdicts. */
export function renderPlanSection(verdicts: PlanVerdicts): string {
    if (!verdicts.ok) {
        return section('Testplan Closure', metadata([noVerdict(verdicts)]));
    }
    const { gates, rows, score, notes } = verdicts.result;
    return section('Testplan Closure', `
        ${metadata([
        ['Score', escapeHtml(scoreText(score))],
        ['Waivers', verdicts.waiverFile ? `from ${escapeHtml(verdicts.waiverFile)}` : 'those stored in the database'],
        ...notes.map((note): [string, string] => ['Note', escapeHtml(note)]),
    ])}
        ${table(['Gate', 'Verdict', 'Summary'], gates.map((gate) =>
        [escapeHtml(gate.stage), gateText(gate), escapeHtml(gate.message)]), 'No row has a stage, so there are no gates.')}
        ${rowsTable(rows, verdicts, 'The plan has no rows.')}`);
}

function gateText(gate: GateResult): string {
    return gate.passed ? '<span class="pass-text">passed</span>' : '<span class="fail-text">blocked</span>';
}

function renderTestpointDetail(testpoint: Testpoint, verdicts: PlanVerdicts | null): string {
    const row = verdicts?.ok ? verdicts.rowOf(testpoint) : undefined;
    const custom = Object.entries(testpoint.custom ?? {})
        .map(([key, value]) => [escapeHtml(key), `<code>${escapeHtml(formatValue(value))}</code>`]);
    return page(testpoint.name, `
    ${metadata([
        ...(row && verdicts?.ok ? verdictFields(row, verdicts) : [noVerdict(verdicts)]),
        ['Stage', escapeHtml(testpoint.stage || 'none')],
        ['Status in the plan', escapeHtml(testpoint.status)],
        ['Owner', escapeHtml(testpoint.owner ?? 'Unassigned')],
        ['Priority', escapeHtml(testpoint.priority ?? 'Not set')],
    ])}
    ${row && row.errors.length > 0 ? section('Errors', renderStringList(row.errors, '')) : ''}
    ${section('Description', `<p>${escapeHtml(testpoint.description ?? 'No description provided.')}</p>`)}
    ${section('Tests', row ? testsTable(row.tests) : plannedTests(testpoint))}
    ${section('Coverage in the plan', coverageTable(testpoint, row))}
    ${row && verdicts?.ok ? section('Bins', binsTable(row.bins, verdicts)) : ''}
    ${section('Requirements', renderStringList(testpoint.requirements, 'No requirements linked.'))}
    ${section('Custom Fields', table(['Field', 'Value'], custom, 'No custom fields.'))}`);
}

function renderGoalDetail(goal: Goal, verdicts: PlanVerdicts | null): string {
    const testpoints = collectGoalTestpoints(goal);
    const rows = verdicts?.ok ? testpoints.flatMap((testpoint) => verdicts.rowOf(testpoint) ?? []) : [];
    const judged = rows.filter((row) => row.state !== 'na');
    const passing = judged.filter((row) => !blocksGate(row.state)).length;
    return page(goal.name, `
    ${metadata([
        verdicts?.ok ? ['Rows', `${passing} of ${countOf(judged.length, 'row')} pass`] : noVerdict(verdicts),
        ['Owner', escapeHtml(goal.owner ?? 'Unassigned')],
        ['Sub-goals', String(goal.goals.length)],
        ['Testpoints', String(testpoints.length)],
    ])}
    ${section('Description', `<p>${escapeHtml(goal.description ?? 'No description provided.')}</p>`)}
    ${section('Testpoints', verdicts?.ok
        ? rowsTable(rows, verdicts, 'No testpoints.')
        : table(['Testpoint', 'Stage', 'Description'], testpoints.map((testpoint) =>
            [testpoint.name, testpoint.stage || 'none', testpoint.description ?? ''].map(escapeHtml)), 'No testpoints.'))}`);
}

function renderGateDetail(gate: GateResult): string {
    const exceptions = [
        ...gate.mustFail.map((row) => ['must-fail test', row] as const),
        ...gate.deferred.map((row) => ['put off', row] as const),
        ...gate.excused.map((row) => ['part waived, infeasible or put off', row] as const),
    ];
    return page(`Gate ${gate.stage}`, `
    ${metadata([
        ['Verdict', gateText(gate)],
        ['Summary', escapeHtml(gate.message)],
        ['Rows', `${gate.covered} of this stage and the ones before it`],
        ['Not looked at', `${countOf(gate.notCovered, 'row')} of later stages or without a stage`],
    ])}
    ${section('Blocking rows', table(['Testpoint', 'Stage', 'State', 'Reason'], gate.blocking.map((row) => rowCells(row, false)), 'None.'))}
    ${section('Known exceptions', `<p>These rows do not block the gate, but they are not a clean result.</p>
        ${table(['Testpoint', 'Stage', 'State', 'Reason', 'Why it is an exception'],
        exceptions.map(([why, row]) => [...rowCells(row, true), why]), 'None.')}`)}`);
}

function verdictFields(row: ClosureRow, verdicts: Judged): [string, string][] {
    const gates = verdicts.result.gates.filter((gate) => gate.blocking.includes(row)).map((gate) => gate.stage);
    let blocks = 'no gate';
    if (gates.length > 0) {
        blocks = gates.map((stage) => `gate ${stage}`).join(', ');
    } else if (blocksGate(row.state)) {
        blocks = 'no gate: the row has no stage';
    }
    return [
        ['Verdict', stateText(row, isExcused(row, verdicts))],
        ['Reason', escapeHtml(row.reason)],
        ['Blocks', escapeHtml(blocks)],
    ];
}

function noVerdict(verdicts: PlanVerdicts | null): [string, string] {
    return ['Verdict', escapeHtml(verdicts && !verdicts.ok ? `no verdict: ${verdicts.message}` : 'no verdict: no coverage database is open')];
}

/** Whether the row passes only because some of its coverage is waived, infeasible or put off. */
function isExcused(row: ClosureRow, verdicts: Judged): boolean {
    return !blocksGate(row.state)
        && (row.deferredCoverage.size > 0 || row.bins.some((bin) => bin.status === 'waived' || bin.status === 'infeasible')
            || verdicts.result.gates.some((gate) => gate.excused.includes(row)));
}

function stateText(row: ClosureRow, excused: boolean): string {
    const known = excused && toneOf(row.state) === 'good';
    return `<span class="${TONE_CLASS[known ? 'exception' : toneOf(row.state)]}">${row.state}</span>${known ? ' (with known exceptions)' : ''}`;
}

function rowCells(row: ClosureRow, excused: boolean): string[] {
    return [escapeHtml(row.testpoint.name), escapeHtml(row.testpoint.stage || 'none'), stateText(row, excused), escapeHtml(row.reason)];
}

function rowsTable(rows: ClosureRow[], verdicts: Judged, empty: string): string {
    return table(['Testpoint', 'Stage', 'State', 'Reason'], rows.map((row) => rowCells(row, isExcused(row, verdicts))), empty);
}

function testsTable(tests: TestVerdict[]): string {
    return table(['Test', 'Result', 'Runs passed', 'Runs failed', 'Skipped', 'Names in the database'], tests.map((test) => [
        escapeHtml(test.name) + (test.mustFail ? ' (must fail: shows a known bug)' : ''),
        testResult(test),
        String(test.passed), String(test.failed), String(test.skipped),
        test.runs.map((name) => escapeHtml(name) + (test.neverRan.includes(name) ? ' (skipped)' : '')).join('<br>') || 'none',
    ]), 'No tests listed.');
}

function testResult({ status, mustFail }: TestVerdict): string {
    if (status === 'not_run') {
        return '<span class="warn-text">not run</span>';
    }
    if (mustFail) {
        return status === 'failed' ? '<span class="known-text">failed, as expected</span>' : '<span class="fail-text">passed, but must fail</span>';
    }
    return `<span class="${status === 'passed' ? 'pass-text' : 'fail-text'}">${status}</span>`;
}

function plannedTests(testpoint: Testpoint): string {
    return renderStringList([
        ...(testpoint.tests ?? []),
        ...(testpoint.mustFailTests ?? []).map((name) => `${name} (must fail: shows a known bug)`),
    ], 'No tests listed.');
}

function coverageTable(testpoint: Testpoint, row: ClosureRow | undefined): string {
    const putOff = (binding: Testpoint['coverage'][number]): string =>
        row?.deferredCoverage.get(binding.path) ?? (binding.deferred || testpoint.deferred || '');
    return table(['Type', 'Path', 'Put off because'],
        testpoint.coverage.map((binding) => [binding.type, binding.path, putOff(binding)].map(escapeHtml)),
        'The plan names no coverage.');
}

/** The bins, the ones that need attention first. */
function binsTable(bins: BinVerdict[], verdicts: Judged): string {
    const order = (['unhit', 'waived', 'infeasible', 'hit'] as const).map((status) => bins.filter((bin) => bin.status === status));
    const sorted = order.flat();
    const counts = order.filter((group) => group.length > 0).map((group) => `${group.length} ${group[0]!.status}`).join(', ');
    const more = sorted.length - MAX_BINS;
    return `${bins.length > 0 ? `<p>${countOf(bins.length, 'bin')}: ${counts}. Hits of failing runs do not count.</p>` : ''}
        ${table(['Bin', 'Status', 'Count', 'Goal', 'Waiver'], sorted.slice(0, MAX_BINS).map((bin) => [
        `<span title="${escapeHtml(bin.path)}">${escapeHtml(bin.name)}</span>`,
        `<span class="${BIN_CLASS[bin.status]}">${bin.status}</span>`,
        String(bin.count), String(bin.atLeast), waiverText(bin, verdicts),
    ]), 'No bins to judge.')}
        ${more > 0 ? `<p>${countOf(more, 'more bin')} not listed.</p>` : ''}`;
}

function waiverText(bin: BinVerdict, verdicts: Judged): string {
    if (!bin.waiver && !bin.stale && (bin.status === 'hit' || bin.status === 'unhit')) {
        return '';
    }
    // An id may be used twice; then the waiver that covers this bin is meant.
    const use = verdicts.result.waivers.find((candidate) =>
        candidate.waiver.id === bin.waiver && [...candidate.bins, ...candidate.staleBins].includes(bin.name));
    const text = `${bin.waiver || 'no id'}: ${use?.waiver.rationale || 'no reason given'}`;
    return escapeHtml(bin.stale ? `${text} (not needed: the bin is hit)` : text);
}

/** The arguments other than the title are HTML. */
function page(title: string, body: string): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
    <title>${escapeHtml(title)}</title>
    <style>${baseStyles}</style>
</head>
<body>
    <h1>${escapeHtml(title)}</h1>${body}
</body>
</html>`;
}

function metadata(fields: [string, string][]): string {
    return `<div class="metadata">${fields.map(([label, html]) => `
        <div class="metadata-row"><span class="metadata-label">${label}</span><span class="metadata-value">${html}</span></div>`).join('')}
    </div>`;
}

function section(title: string, html: string): string {
    return `<section class="section">
        <h2>${title}</h2>
        ${html}
    </section>`;
}

function table(headers: string[], rows: string[][], empty: string): string {
    if (rows.length === 0) {
        return `<p class="empty-message">${empty}</p>`;
    }
    return `<table>
            <thead><tr>${headers.map((header) => `<th>${header}</th>`).join('')}</tr></thead>
            <tbody>${rows.map((cells) => `
                <tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}
            </tbody>
        </table>`;
}

/** For {@link renderPlanSection} in a page with styles of its own. */
export const verdictStyles = `
    .empty-message {
        color: var(--vscode-descriptionForeground);
        font-style: italic;
    }
    .pass-text {
        color: var(--vscode-testing-iconPassed);
        font-weight: bold;
    }
    .warn-text {
        color: var(--vscode-testing-iconQueued);
        font-weight: bold;
    }
    .known-text {
        color: var(--vscode-charts-blue);
        font-weight: bold;
    }
    .fail-text {
        color: var(--vscode-testing-iconFailed);
        font-weight: bold;
    }
`;

const baseStyles = `
    body {
        font-family: var(--vscode-font-family, sans-serif);
        font-size: var(--vscode-font-size, 13px);
        color: var(--vscode-foreground);
        background-color: var(--vscode-editor-background);
        padding: 20px;
        line-height: 1.5;
    }
    h1, h2 {
        color: var(--vscode-foreground);
    }
    h1 {
        border-bottom: 1px solid var(--vscode-panel-border);
        padding-bottom: 8px;
    }
    .metadata {
        background-color: var(--vscode-input-background);
        padding: 12px;
        border-radius: 4px;
        margin: 15px 0;
    }
    .metadata-row {
        display: flex;
        gap: 12px;
        margin: 4px 0;
    }
    .metadata-label {
        font-weight: bold;
        min-width: 110px;
    }
    .metadata-value {
        flex: 1;
    }
    .section {
        margin: 24px 0;
    }
    table {
        width: 100%;
        border-collapse: collapse;
        margin-top: 12px;
    }
    th, td {
        border: 1px solid var(--vscode-panel-border);
        padding: 8px 10px;
        text-align: left;
        vertical-align: top;
    }
    th {
        background-color: var(--vscode-editor-selectionBackground);
    }
    ul {
        margin: 12px 0;
        padding-left: 20px;
    }
    code {
        white-space: pre-wrap;
    }
${verdictStyles}`;

function renderStringList(values: string[] | undefined, emptyText: string): string {
    if (!values || values.length === 0) {
        return `<p class="empty-message">${escapeHtml(emptyText)}</p>`;
    }
    return `<ul>${values.map((value) => `<li>${escapeHtml(value)}</li>`).join('')}</ul>`;
}

function formatValue(value: unknown): string {
    return typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? String(value);
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
