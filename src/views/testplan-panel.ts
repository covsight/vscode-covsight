import * as vscode from 'vscode';
import { ParsedTestplan, PlanVerdicts, TestplanNode, TestplanNodeKind, TestplanTreeModel } from '../model/index.js';
import { renderNodeDetail, renderNodeGone } from './html/testplan-detail.js';
import { WebviewPanelManager } from './webview-base.js';

const NO_PLAN: PlanVerdicts = { ok: false, message: 'no testplan is open' };
const TITLES: Readonly<Partial<Record<TestplanNodeKind, string>>> = { testpoint: 'Testpoint: ', goal: 'Goal: ' };

export class TestplanPanel extends WebviewPanelManager {
    private static instance: TestplanPanel | undefined;
    private shown: TestplanNode | undefined;

    private constructor(context: vscode.ExtensionContext) {
        super(context, 'covsight.testplanDetail', 'Testplan Detail');
    }

    public static getInstance(context: vscode.ExtensionContext): TestplanPanel {
        if (!TestplanPanel.instance) {
            TestplanPanel.instance = new TestplanPanel(context);
        }
        return TestplanPanel.instance;
    }

    showNode(node: TestplanNode, verdicts: PlanVerdicts | null): void {
        this.shown = node;
        this.showPanel(renderNodeDetail(node, verdicts), `${TITLES[node.kind] ?? ''}${node.label}`);
    }

    /** Brings an open page up to date with the plan and the database, without raising it. */
    refresh(plan: ParsedTestplan | null, verdicts: PlanVerdicts | null): void {
        if (!this.panel || !this.shown) {
            return;
        }
        const node = plan ? new TestplanTreeModel(plan, null, verdicts).find(this.shown) : undefined;
        this.panel.webview.html = node ? renderNodeDetail(node, verdicts) : renderNodeGone(this.shown, plan ? verdicts : NO_PLAN);
        this.shown = node ?? this.shown;
    }

    /** The HTML of the open page. */
    currentHtml(): string | undefined {
        return this.panel?.webview.html;
    }

    update(data: unknown): void {
        void data;
    }
}
