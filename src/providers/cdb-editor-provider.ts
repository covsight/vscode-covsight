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
export class CdbEditorProvider implements vscode.CustomReadonlyEditorProvider<vscode.CustomDocument> {
    static readonly viewType = 'covsight.cdbEditor';

    constructor(private readonly manager: DatabaseManager) {}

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
        const dbName = path.basename(dbPath);

        webviewPanel.webview.html = loadingHtml(dbName);

        // loadDatabase also makes it the active database
        let ucis: MemUCIS;
        try {
            ucis = await this.manager.loadDatabase(dbPath);
        } catch (err) {
            webviewPanel.webview.html = renderOpenError(dbName, err instanceof Error ? err.message : String(err));
            return;
        }

        const opts = this.manager.getFilterOptions();
        webviewPanel.webview.html = buildDashboardHtml(ucis, dbPath, opts);

        // Mirror the Coverage Hierarchy view to whichever .cdb tab is active.
        // When the user switches between open .cdb tabs, this fires and updates
        // the active database so the Coverage Tree, decorations, etc. follow.
        webviewPanel.onDidChangeViewState((e) => {
            if (e.webviewPanel.active) {
                this.manager.setActiveDatabase(dbPath);
            }
        });
    }
}

function loadingHtml(name: string): string {
    return `<!DOCTYPE html><html><body style="font-family:var(--vscode-font-family);padding:20px">
<p>Loading <strong>${escapeHtml(name)}</strong>…</p></body></html>`;
}
