import * as path from 'path';
import * as vscode from 'vscode';
import { PlanVerdicts, WaiverFile, judgePlan, parseWaiverFile } from '../model/index.js';
import { DatabaseManager } from './database-manager.js';
import { TestplanManager } from './testplan-manager.js';

/** Judges the active testplan on the active database, once for all views. */
export class VerdictManager implements vscode.Disposable {
    private readonly _onDidChange = new vscode.EventEmitter<void>();
    /** The plan, the database, the waivers or the verdicts are no longer the same. */
    readonly onDidChange = this._onDidChange.event;
    private readonly subscriptions: vscode.Disposable[];
    /** Undefined until a view asks. */
    private verdicts: PlanVerdicts | null | undefined;
    /** Used instead of the waivers stored in the database. */
    private waiverFile: WaiverFile | undefined;
    private watcher: vscode.Disposable | undefined;

    constructor(private readonly testplanManager: TestplanManager, private readonly dbManager: DatabaseManager) {
        this.subscriptions = [
            testplanManager.onActivePlanChanged(() => this.refresh()),
            dbManager.onActiveDatabaseChanged(() => this.refresh()),
        ];
    }

    /** Null while no plan or no database is open. */
    getVerdicts(): PlanVerdicts | null {
        if (this.verdicts === undefined) {
            const plan = this.testplanManager.getActivePlan();
            const db = this.dbManager.getActiveDatabase();
            this.verdicts = plan && db ? judgePlan(plan, db, this.waiverFile) : null;
        }
        return this.verdicts;
    }

    /** Uses the waivers of a file, and follows its changes. A file that cannot be used changes nothing. */
    async chooseWaivers(filePath: string): Promise<boolean> {
        const file = await readWaiverFile(filePath);
        if (!file.ok) {
            vscode.window.showErrorMessage(`The waivers were not changed. ${file.message}`);
            return false;
        }
        this.setWaiverFile(file);
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(path.dirname(filePath)), path.basename(filePath)));
        const reread = async (): Promise<void> => {
            const changed = await readWaiverFile(filePath);
            if (this.watcher === watcher) { // else another choice was made meanwhile
                // When it can no longer be used there are no verdicts, rather than those of its old content.
                this.waiverFile = changed;
                this.refresh();
            }
        };
        watcher.onDidChange(reread);
        watcher.onDidCreate(reread);
        watcher.onDidDelete(reread);
        this.watcher = watcher;
        return true;
    }

    useStoredWaivers(): void {
        this.setWaiverFile(undefined);
    }

    refresh(): void {
        this.verdicts = undefined;
        this._onDidChange.fire();
    }

    dispose(): void {
        this.watcher?.dispose();
        this.subscriptions.forEach((subscription) => subscription.dispose());
        this._onDidChange.dispose();
    }

    private setWaiverFile(file: WaiverFile | undefined): void {
        this.watcher?.dispose();
        this.watcher = undefined;
        this.waiverFile = file;
        void vscode.commands.executeCommand('setContext', 'covsight.waiverFileChosen', file !== undefined);
        this.refresh();
    }
}

async function readWaiverFile(filePath: string): Promise<WaiverFile> {
    try {
        const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(filePath));
        return parseWaiverFile(new TextDecoder('utf-8').decode(bytes), filePath);
    } catch (err) {
        return { path: filePath, ok: false, message: `${filePath}: ${err instanceof Error ? err.message : String(err)}` };
    }
}
