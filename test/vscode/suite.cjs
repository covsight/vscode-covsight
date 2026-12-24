// Runs inside VS Code, against the installed .vsix. See run.cjs.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const file = (name) => path.join(vscode.workspace.workspaceFolders[0].uri.fsPath, name);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, read) {
    for (let i = 0; i < 100; i++) {
        const value = await read();
        if (value) {
            return value;
        }
        await sleep(100);
    }
    throw new Error(`Timed out waiting for ${what}`);
}

/** Every row of a tree view: its label, the text beside it and its icon. */
async function rows(tree, node) {
    const found = [];
    for (const child of (await tree.getChildren(node)) ?? []) {
        const item = await tree.getTreeItem(child);
        found.push({ label: item.label, text: item.description, icon: item.iconPath?.id, tooltip: item.tooltip });
        found.push(...await rows(tree, child));
    }
    return found;
}

async function openInTab(shown, name) {
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file(name)));
    return until(`the page of ${name}`, () => {
        const html = shown.editorHtml(file(name));
        return html && !html.includes('Loading <strong>') ? html : undefined;
    });
}

async function screenshot(name) {
    const dir = process.env.COVSIGHT_SCREENSHOTS;
    if (dir) {
        await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
        await vscode.commands.executeCommand('notifications.clearAll');
        await sleep(3000);
        fs.mkdirSync(dir, { recursive: true });
        execFileSync('import', ['-window', 'root', path.join(dir, `${name}.png`)]);
    }
}

const tests = {
    async 'the installed package is the one that runs'(shown, extension) {
        assert.equal(extension.packageJSON.version, process.env.COVSIGHT_EXPECT_VERSION);
        const dir = fs.realpathSync(process.env.COVSIGHT_EXTENSIONS_DIR);
        assert.ok(fs.realpathSync(extension.extensionPath).startsWith(dir), extension.extensionPath);
        if (process.env.COVSIGHT_EXPECT_VSCODE) {
            assert.equal(vscode.version, process.env.COVSIGHT_EXPECT_VSCODE);
        }
    },

    async "a database written by today's tools shows its counts and its tests"(shown) {
        const html = await openInTab(shown, 'new.cdb');
        assert.match(html, /1 \/ 2 bins covered \(50%\)/);
        assert.match(html, /<td>t_pass<\/td>\s*<td>OK<\/td>/);
        assert.match(html, /<td>t_fail<\/td>\s*<td>FATAL<\/td>/);

        const tree = await rows(shown.coverageTree);
        assert.deepEqual(tree.map((row) => [row.label, row.text]), [['cp', '50%']]);
        assert.match(tree[0].tooltip, /1\/2/);

        await vscode.commands.executeCommand('covsight.showDashboard');
        assert.match(await until('the dashboard', () => shown.dashboardHtml()), /1 \/ 2 bins covered \(50%\)/);
        await vscode.commands.executeCommand('workbench.action.closeEditorsInOtherGroups');
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await openInTab(shown, 'new.cdb');
        await vscode.commands.executeCommand('covsight.coverage.focus');
        await screenshot('new');
    },

    async 'a plan row with a wrong path is an error, the others say what is missing'(shown) {
        await vscode.commands.executeCommand('covsight.openTestplan', vscode.Uri.file(file('wrong-path.testplan')));
        const tree = await rows(shown.testplanTree);
        const row = (label) => tree.find((candidate) => candidate.label === label);
        assert.equal(row('measured')?.text, 'no_test · no test is mapped to it · 1 of 2 bins hit');
        assert.notEqual(row('measured').icon, 'error');
        assert.match(row('misspelled')?.text, /^error · no\.such\.point: not in the database/);
        assert.equal(row('misspelled').icon, 'error');
    },

    async 'every row of an example plan has a verdict'(shown) {
        assert.match(await openInTab(shown, 'uart_ctrl.cdb'), /15 \/ 19 bins covered/);
        await vscode.commands.executeCommand('covsight.openTestplan', vscode.Uri.file(file('uart_ctrl.testplan')));
        const plan = await rows(shown.testplanTree);
        assert.equal(plan.find((row) => row.label === 'stop_bits_both_modes')?.text, 'closed · 1 test passed, 2 bins hit');
        assert.match(plan.find((row) => row.label === 'parity_all_modes')?.text, /^not_run · not run: uart_parity_modes/);
        assert.deepEqual((await rows(shown.testplanTree)).filter((row) => ['error', 'warning'].includes(row.icon)), []);
        await vscode.commands.executeCommand('covsight.showDashboard');
        assert.match(await until('the plan in the dashboard', () => shown.dashboardHtml()), /Testplan Closure[^]*<td>stop_bits_both_modes<\/td>[^]*closed[^]*1 test passed, 2 bins hit/);
        await vscode.commands.executeCommand('covsight.testplan.focus');
        await screenshot('plan');
    },

    async 'a chosen waiver file is used instead of the stored waivers, and followed'(shown) {
        const run = (command, name) => vscode.commands.executeCommand(command, ...(name ? [vscode.Uri.file(file(name))] : []));
        const waivers = async () => (await rows(shown.testplanTree)).find((row) => row.label === 'Waivers')?.text;
        await openInTab(shown, 'bench.cdb');
        await run('covsight.openTestplan', 'bench-plan.json');
        const stored = await waivers();

        // The counts include failing runs, the closure score does not; both are those of `covsight show summary`.
        const both = /982 \/ 1018 bins covered[^]*Closure: 964 of 1018 bins hit \(94\.7%\)/;
        assert.match(shown.editorHtml(file('bench.cdb')), both);
        assert.match(shown.coverageMessage(), /^Closure: 964 of 1018 bins hit \(94\.7%\), not counting runs that failed/);
        await vscode.commands.executeCommand('covsight.showDashboard');
        assert.match(shown.dashboardHtml(), both);
        assert.doesNotMatch(stored ?? '', /from /);

        await run('covsight.chooseWaivers', 'bench-waivers.json');
        assert.match(await waivers(), /applied.* · from bench-waivers\.json$/);

        // The page of a gate follows the waivers too.
        const gate = (await shown.testplanTree.getChildren()).find((node) => node.label === 'Gate V2');
        const { command } = await shown.testplanTree.getTreeItem(gate);
        await vscode.commands.executeCommand(command.command, ...command.arguments);
        assert.match(shown.testplanPageHtml(), /Gate V2[^]*blocked[^]*PAUSE-1/);
        await screenshot('gate');
        assert.match(shown.dashboardHtml(), /96\.6% without 20 waived or infeasible[^]*from [^<]*bench-waivers\.json[^]*<td>V2<\/td>[^]*blocked/);

        const text = fs.readFileSync(file('bench-waivers.json'), 'utf8');
        fs.writeFileSync(file('bench-waivers.json'), '{}');
        await until('the broken file to be noticed', () => /no verdict: .*not a waiver file/.test(shown.testplanPageHtml()));
        assert.equal((await rows(shown.testplanTree))[0].label, 'No verdicts');
        assert.match(shown.dashboardHtml(), /no verdict: .*not a waiver file/);
        fs.writeFileSync(file('bench-waivers.json'), text);
        await until('the repaired file to be noticed', async () => /from bench-waivers/.test(await waivers()));

        await vscode.commands.executeCommand('covsight.showDashboard');
        await vscode.commands.executeCommand('covsight.coverage.focus');
        await screenshot('dashboard');

        await run('covsight.useStoredWaivers');
        assert.equal(await waivers(), stored);
    },

    async 'without covsight installed, every verdict is that of covsight testplan closure'(shown) {
        assert.equal(spawnSync('covsight', ['--version']).error?.code, 'ENOENT', 'a covsight is on the PATH');
        const numbers = file('expected-closure.json');
        if (!fs.existsSync(numbers)) {
            assert.ok(!process.env.COVSIGHT_DATABASES, 'expected-closure.json is missing');
            console.log('  (skipped: COVSIGHT_DATABASES is not set)');
            return;
        }
        const expected = JSON.parse(fs.readFileSync(numbers, 'utf8'));
        await openInTab(shown, 'bench.cdb');
        await vscode.commands.executeCommand('covsight.openTestplan', vscode.Uri.file(file('bench-plan.json')));
        await vscode.commands.executeCommand('covsight.chooseWaivers', vscode.Uri.file(file('bench-waivers.json')));

        const top = await shown.testplanTree.getChildren();
        const items = await Promise.all(top.map((node) => shown.testplanTree.getTreeItem(node)));
        const text = (label) => items.find((item) => item.label === label)?.description;

        const gates = Object.values(expected.gates);
        assert.deepEqual(items.filter((item) => item.label.startsWith('Gate ')).map((item) => item.label), gates.map((gate) => `Gate ${gate.stage}`));
        for (const gate of gates) {
            assert.match(text(`Gate ${gate.stage}`), gate.passed ? /^passed/ : /^blocked/);
            const children = await rows(shown.testplanTree, top[items.findIndex((item) => item.label === `Gate ${gate.stage}`)]);
            const end = children.findIndex((row) => row.label === 'Known exceptions');
            assert.deepEqual(children.slice(0, end < 0 ? undefined : end).map((row) => row.label), gate.blocking);
        }

        const { score } = expected;
        assert.equal(text('Functional coverage'), `${score.hit} of ${score.total} bins hit (${score.percent.toFixed(1)}%)`
            + ` · ${score.adjusted_percent.toFixed(1)}% without ${score.waived + score.infeasible} waived or infeasible`);

        // The rows of the plan come after the gates, the score and the waivers.
        const plan = [];
        for (const node of top.slice(items.findIndex((item) => item.label === 'Waivers') + 1)) {
            const item = await shown.testplanTree.getTreeItem(node);
            plan.push({ label: item.label, text: item.description, kind: node.kind }, ...await rows(shown.testplanTree, node));
        }
        const verdicts = plan.filter((row) => row.kind !== 'goal');
        assert.equal(verdicts.length, expected.testpoints.length);
        expected.testpoints.forEach((row, i) => {
            assert.equal(verdicts[i].label, row.name);
            const start = `${row.status} · ${row.reason}`;
            assert.ok(verdicts[i].text === start || verdicts[i].text.startsWith(`${start} · `), `${row.name}: ${verdicts[i].text}, not ${start}`);
        });
        console.log(`  (${verdicts.length} rows, ${gates.length} gates and the score compared)`);

        // Pictures of what a user sees: the tree, and the page of the row that blocks a gate.
        await vscode.commands.executeCommand('covsight.testplan.focus');
        const blocking = (await shown.testplanTree.getChildren(top[items.findIndex((item) => item.label === 'Gate V2')]))[0];
        const { command } = await shown.testplanTree.getTreeItem(blocking);
        await vscode.commands.executeCommand(command.command, ...command.arguments);
        assert.match(shown.testplanPageHtml(), /PAUSE-1[^]*gate V2/);
        await screenshot('row');
        await vscode.commands.executeCommand('covsight.useStoredWaivers');
    },

    async 'a database of PSS covergroups shows 51 of 85 bins'(shown) {
        assert.match(await openInTab(shown, 'random.cdb'), /51 \/ 85 bins covered \(60%\)/);
        assert.equal(shown.coverageMessage(), undefined);
    },

    async 'the counts are those of covsight show summary'(shown) {
        const numbers = file('expected.json');
        if (!fs.existsSync(numbers)) {
            assert.ok(!process.env.COVSIGHT_DATABASES, 'expected.json is missing');
            console.log('  (skipped: COVSIGHT_DATABASES is not set)');
            return;
        }
        for (const [name, [covered, total]] of Object.entries(JSON.parse(fs.readFileSync(numbers, 'utf8')))) {
            assert.ok((await openInTab(shown, name)).includes(`${covered} / ${total} bins covered`), `${name}: ${covered} / ${total}`);
        }
    },

    async 'a file that is not a database says so in its tab'(shown) {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        const html = await openInTab(shown, 'not-a-database.cdb');
        assert.match(html, /Could not open <strong>not-a-database\.cdb<\/strong>/);
        assert.match(html, /zip/i);
        assert.doesNotMatch(html, /bins covered/);
        await screenshot('not-a-database');
    },
};

exports.run = async () => {
    const extension = vscode.extensions.getExtension('covsight.covsight');
    assert.ok(extension, 'CovSight is not installed');
    const shown = await extension.activate();
    console.log(`VS Code ${vscode.version}, CovSight ${extension.packageJSON.version}`);
    let failed = 0;
    for (const [name, test] of Object.entries(tests)) {
        try {
            await test(shown, extension);
            console.log(`  ok    ${name}`);
        } catch (err) {
            failed++;
            console.error(`  FAIL  ${name}\n${err.stack}`);
        }
    }
    if (failed > 0) {
        throw new Error(`${failed} of ${Object.keys(tests).length} tests failed`);
    }
};
