import * as path from 'path';
import * as vscode from 'vscode';
import { MemUCIS } from '@covsight/core';
import { DEFAULT_FILTER_OPTIONS, FilterOptions, NcdbManager, PathMapper } from '../model/index.js';

export class DatabaseManager implements vscode.Disposable {
    private readonly ncdbManager: NcdbManager;
    private readonly _onActiveDatabaseChanged = new vscode.EventEmitter<string | null>();
    private readonly _onDatabaseOpened = new vscode.EventEmitter<string>();
    private readonly _onDatabaseClosed = new vscode.EventEmitter<string>();
    private readonly _onReadFailed = new vscode.EventEmitter<{ dbPath: string; message: string }>();
    private readonly unsubscribers: Array<() => void> = [];

    readonly onActiveDatabaseChanged: vscode.Event<string | null> = this._onActiveDatabaseChanged.event;
    readonly onDatabaseOpened: vscode.Event<string> = this._onDatabaseOpened.event;
    readonly onDatabaseClosed: vscode.Event<string> = this._onDatabaseClosed.event;
    readonly onReadFailed = this._onReadFailed.event;

    constructor() {
        const loader = async (filePath: string): Promise<Uint8Array> => {
            const uri = vscode.Uri.file(filePath);
            return vscode.workspace.fs.readFile(uri);
        };

        this.ncdbManager = new NcdbManager(loader);
        this.unsubscribers.push(
            this.ncdbManager.onActiveDatabaseChanged.subscribe((dbPath) => this._onActiveDatabaseChanged.fire(dbPath)),
            this.ncdbManager.onDatabaseOpened.subscribe((dbPath) => this._onDatabaseOpened.fire(dbPath)),
            this.ncdbManager.onDatabaseClosed.subscribe((dbPath) => this._onDatabaseClosed.fire(dbPath)),
        );
    }

    /**
     * Reads a database from its file, also when it is already open, without selecting it.
     *
     * Throws the library's message when the file can't be read, for callers that
     * have a place to show it. What was read from the file before is then closed,
     * so that no view goes on showing it.
     */
    async readDatabase(dbPath: string): Promise<MemUCIS> {
        let database: MemUCIS;
        try {
            database = await this.ncdbManager.openDatabase(dbPath);
        } catch (err) {
            this.ncdbManager.closeDatabase(dbPath);
            this._onReadFailed.fire({ dbPath, message: err instanceof Error ? err.message : String(err) });
            throw err;
        }
        vscode.window.showInformationMessage(`Opened database: ${path.basename(dbPath)}`);
        return database;
    }

    /**
     * Reads a database from its file and makes it the active one; a failure is shown
     * as a notification and returns false. Another active database then stays active.
     */
    async openDatabase(dbPath: string): Promise<boolean> {
        try {
            await this.readDatabase(dbPath);
            this.ncdbManager.setActiveDatabase(dbPath);
            return true;
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(message);
            return false;
        }
    }

    closeDatabase(dbPath: string): void {
        this.ncdbManager.closeDatabase(dbPath);
    }

    /** Reads an open database again; a failure is shown as a notification and returns false. */
    async refreshDatabase(dbPath: string): Promise<boolean> {
        try {
            await this.ncdbManager.refreshDatabase(dbPath);
            return true;
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`${message}. The views still show what was read before.`);
            return false;
        }
    }

    setActiveDatabase(dbPath: string | null): void {
        try {
            this.ncdbManager.setActiveDatabase(dbPath);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(message);
        }
    }

    getActiveDatabase(): MemUCIS | null {
        return this.ncdbManager.getActiveDatabase();
    }

    getActiveDatabasePath(): string | null {
        return this.ncdbManager.getActiveDatabasePath();
    }

    getOpenDatabases(): string[] {
        return this.ncdbManager.getOpenDatabases();
    }

    isOpen(dbPath: string): boolean {
        return this.ncdbManager.isOpen(dbPath);
    }

    closeAll(): void {
        this.ncdbManager.closeAll();
    }

    getFilterOptions(): FilterOptions {
        const config = vscode.workspace.getConfiguration('covsight');
        return {
            excludeIgnoredBins: config.get<boolean>('excludeIgnoredBins', DEFAULT_FILTER_OPTIONS.excludeIgnoredBins),
            excludeIllegalBins: config.get<boolean>('excludeIllegalBins', DEFAULT_FILTER_OPTIONS.excludeIllegalBins),
            coverageGoal: config.get<number>('coverageGoal', DEFAULT_FILTER_OPTIONS.coverageGoal),
        };
    }

    getPathMapper(): PathMapper {
        const config = vscode.workspace.getConfiguration('covsight');
        const mappings = config.get<Record<string, string>>('pathMappings', {});
        return PathMapper.fromConfig(mappings);
    }

    dispose(): void {
        this.ncdbManager.closeAll();
        for (const unsubscribe of this.unsubscribers) {
            unsubscribe();
        }
        this._onActiveDatabaseChanged.dispose();
        this._onDatabaseOpened.dispose();
        this._onDatabaseClosed.dispose();
        this._onReadFailed.dispose();
    }
}
