import * as vscode from 'vscode';
import { PlanVerdicts, judgePlan } from '../model/index.js';
import { DatabaseManager } from './database-manager.js';
import { TestplanManager } from './testplan-manager.js';

/** Judges the active testplan on the active database, once for all views. */
export class VerdictManager implements vscode.Disposable {
    private readonly _onDidChange = new vscode.EventEmitter<void>();
    /** The plan, the database or the verdicts are no longer the same. */
    readonly onDidChange = this._onDidChange.event;
    private readonly subscriptions: vscode.Disposable[];
    /** Undefined until a view asks. */
    private verdicts: PlanVerdicts | null | undefined;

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
            this.verdicts = plan && db ? judgePlan(plan, db) : null;
        }
        return this.verdicts;
    }

    refresh(): void {
        this.verdicts = undefined;
        this._onDidChange.fire();
    }

    dispose(): void {
        this.subscriptions.forEach((subscription) => subscription.dispose());
        this._onDidChange.dispose();
    }
}
