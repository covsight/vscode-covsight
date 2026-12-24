import * as path from 'path';
import * as vscode from 'vscode';
import { MemUCIS } from '@covsight/core';
import { DatabaseManager } from './database-manager.js';
import { buildDashboardHtml } from '../views/coverage-dashboard.js';
import { renderOpenError } from '../views/html/open-error.js';
import { escapeHtml } from '../views/html/dashboard.js';

/**
 * Custom read-only editor for `.cdb` files.
 * When a user opens a `.cdb` in VS Code (click, drag, etc.) this provider
 * intercepts the open, loads the database via DatabaseManager, and renders
 * the coverage dashboard directly in the editor tab.
 */
export class CdbEditorProvider implements vscode.CustomReadonlyEditorProvider<vscode.CustomDocument>, vscode.Disposable {
    static readonly viewType = 'covsight.cdbEditor';

    private readonly tabs = new Map<string, Tab>();
    private readonly subscriptions: vscode.Disposable[];

    constructor(private readonly manager: DatabaseManager) {
        this.subscriptions = [
            // Also fires when the active database was read again.
            manager.onActiveDatabaseChanged((dbPath) => {
                const database = manager.getActiveDatabase();
                if (dbPath && database) {
                    this.showDatabase(dbPath, database);
                }
            }),
            manager.onReadFailed(({ dbPath, message }) => {
                const tab = this.tabs.get(dbPath);
                if (tab) {
                    tab.shown = undefined;
                    tab.panel.webview.html = renderOpenError(path.basename(dbPath), message);
                }
            }),
        ];
    }

    /** The page the tab of this file shows now, or undefined when it has no tab. */
    currentHtml(dbPath: string): string | undefined {
        return this.tabs.get(dbPath)?.panel.webview.html;
    }

    openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
        return { uri, dispose: () => {} };
    }

    async resolveCustomEditor(
        document: vscode.CustomDocument,
        webviewPanel: vscode.WebviewPanel,
        _token: vscode.CancellationToken,
    ): Promise<void> {
        webviewPanel.webview.options = { enableScripts: false };
        const dbPath = document.uri.fsPath;
        const tab: Tab = { panel: webviewPanel, shown: undefined, loading: false };

        this.tabs.set(dbPath, tab);
        webviewPanel.onDidDispose(() => {
            if (this.tabs.get(dbPath) === tab) {
                this.tabs.delete(dbPath);
            }
        });

        // The side bar follows the .cdb tab in front, also when that tab shows an error.
        webviewPanel.onDidChangeViewState((e) => {
            if (!e.webviewPanel.active || tab.loading) {
                return;
            }
            if (this.manager.isOpen(dbPath)) {
                this.manager.setActiveDatabase(dbPath);
            } else {
                // It could not be read, or was closed. Try again; until then nothing is selected.
                this.manager.setActiveDatabase(null);
                void this.load(dbPath, tab);
            }
        });

        webviewPanel.webview.html = loadingHtml(path.basename(dbPath));
        await this.load(dbPath, tab);
    }

    dispose(): void {
        this.subscriptions.forEach((subscription) => subscription.dispose());
    }

    /** Reads the file into its tab, and selects it, or nothing when it can't be read. */
    private async load(dbPath: string, tab: Tab): Promise<void> {
        tab.loading = true;
        let database: MemUCIS | undefined;
        try {
            database = await this.manager.readDatabase(dbPath);
        } catch {
            // onReadFailed has put the message in the tab.
        } finally {
            tab.loading = false;
        }
        if (this.tabs.get(dbPath) !== tab) {
            return; // closed meanwhile
        }
        if (database) {
            this.showDatabase(dbPath, database);
        }
        // The tab that was in front before can still say that it is active, so ask this one first.
        if (tab.panel.active || ![...this.tabs.values()].some((other) => other.panel.active)) {
            this.manager.setActiveDatabase(database ? dbPath : null);
        }
    }

    private showDatabase(dbPath: string, database: MemUCIS): void {
        const tab = this.tabs.get(dbPath);
        if (tab && tab.shown !== database) {
            tab.shown = database;
            tab.panel.webview.html = buildDashboardHtml(database, dbPath, this.manager.getFilterOptions());
        }
    }
}

interface Tab {
    panel: vscode.WebviewPanel;
    /** What the page was made from; undefined while it shows no numbers. */
    shown: MemUCIS | undefined;
    loading: boolean;
}

function loadingHtml(name: string): string {
    return `<!DOCTYPE html><html><body style="font-family:var(--vscode-font-family);padding:20px">
<p>Loading <strong>${escapeHtml(name)}</strong>…</p></body></html>`;
}
