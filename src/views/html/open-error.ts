import { escapeHtml } from './dashboard.js';

/** The page shown in place of the dashboard when a database can't be read. */
export function renderOpenError(name: string, message: string): string {
    return `<!DOCTYPE html><html><body style="font-family:var(--vscode-font-family);padding:20px">
<p style="color:var(--vscode-errorForeground)">Could not open <strong>${escapeHtml(name)}</strong>. No coverage is shown for it.</p>
<p>${escapeHtml(message)}</p></body></html>`;
}
