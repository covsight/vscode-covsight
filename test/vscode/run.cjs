// Packages the extension, installs the .vsix in a fresh VS Code and runs suite.cjs in it.
//
//   npm run test:integration                       the current VS Code
//   VSCODE_VERSION=oldest npm run test:integration  the oldest one package.json allows
//
// COVSIGHT_DATABASES=<dir> uses the databases written there by make_databases.py, and
// compares with the numbers covsight gave for them.
//
// Needs a display (on a server: xvfb-run -a). COVSIGHT_SCREENSHOTS=<dir> also saves
// pictures of the screen, with ImageMagick.
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } = require('@vscode/test-electron');

const root = path.resolve(__dirname, '../..');
const pkg = require(path.join(root, 'package.json'));

async function main() {
    const wanted = process.env.VSCODE_VERSION || 'stable';
    const version = wanted === 'oldest' ? pkg.engines.vscode.replace(/^\D+/, '') : wanted;
    // A short path: VS Code's socket name must stay under 108 characters.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'covsight-'));
    try {
        const vsix = path.join(tmp, 'covsight.vsix');
        execFileSync(process.execPath, [
            path.join(root, 'node_modules/@vscode/vsce/vsce'), 'package', '--no-dependencies', '--out', vsix,
        ], { cwd: root, stdio: 'inherit' });

        const workspace = path.join(tmp, 'workspace');
        fs.cpSync(path.join(__dirname, 'fixtures'), workspace, { recursive: true });
        for (const name of ['uart_ctrl.cdb', 'uart_ctrl.testplan']) {
            fs.copyFileSync(path.join(root, 'examples', name), path.join(workspace, name));
        }
        for (const name of ['bench.cdb', 'bench-plan.json', 'bench-waivers.json']) {
            fs.copyFileSync(path.join(root, 'src/model/__tests__/fixtures/closure', name), path.join(workspace, name));
        }
        if (process.env.COVSIGHT_DATABASES) {
            fs.cpSync(process.env.COVSIGHT_DATABASES, workspace, { recursive: true });
        }

        const dirs = [`--extensions-dir=${path.join(tmp, 'ext')}`, `--user-data-dir=${path.join(tmp, 'user')}`];
        const executable = await downloadAndUnzipVSCode({ version, cachePath: path.join(root, '.vscode-test') });
        const [cli] = resolveCliArgsFromVSCodeExecutablePath(executable);
        const installed = spawnSync(cli, [...dirs, '--install-extension', vsix], { stdio: 'inherit' });
        if (installed.status !== 0) {
            throw new Error('The .vsix did not install');
        }

        // Users need no covsight, so the test must not find one.
        process.env.PATH = process.env.PATH.split(path.delimiter)
            .filter((dir) => !fs.existsSync(path.join(dir, 'covsight'))).join(path.delimiter);

        await runTests({
            vscodeExecutablePath: executable,
            extensionDevelopmentPath: path.join(__dirname, 'host'),
            extensionTestsPath: path.join(__dirname, 'suite.cjs'),
            launchArgs: [workspace, ...dirs, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
                '--force-disable-user-env'], // else VS Code takes the PATH of the login shell
            extensionTestsEnv: {
                COVSIGHT_EXPECT_VERSION: pkg.version,
                COVSIGHT_EXPECT_VSCODE: wanted === 'stable' ? '' : version,
                COVSIGHT_EXTENSIONS_DIR: path.join(tmp, 'ext'),
            },
        });
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
