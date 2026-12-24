import * as vscode from 'vscode';
import { TestplanNode, Tone, TestplanTreeModel, computeTestpointCoverages } from '../model/index.js';
import { DatabaseManager } from './database-manager.js';
import { TestplanManager } from './testplan-manager.js';
import { VerdictManager } from './verdict-manager.js';

const TONE_COLORS: Readonly<Partial<Record<Tone, string>>> = {
    good: 'testing.iconPassed',
    exception: 'charts.blue',
    open: 'charts.yellow',
    bad: 'testing.iconFailed',
};

export class TestplanTreeProvider implements vscode.TreeDataProvider<TestplanNode>, vscode.Disposable {
    private readonly _onDidChangeTreeData = new vscode.EventEmitter<TestplanNode | undefined | null | void>();
    readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
    private model: TestplanTreeModel | null = null;
    private readonly subscriptions: vscode.Disposable[] = [];

    constructor(
        private readonly testplanManager: TestplanManager,
        private readonly dbManager: DatabaseManager,
        private readonly verdictManager: VerdictManager,
    ) {
        this.subscriptions.push(
            verdictManager.onDidChange(() => this.rebuild()),
            vscode.workspace.onDidChangeConfiguration((event) => {
                if (
                    event.affectsConfiguration('covsight.excludeIgnoredBins') ||
                    event.affectsConfiguration('covsight.excludeIllegalBins') ||
                    event.affectsConfiguration('covsight.coverageGoal')
                ) {
                    this.rebuild();
                }
            }),
        );
    }

    refresh(): void {
        this.verdictManager.refresh(); // rebuilds this tree too
    }

    getTreeItem(node: TestplanNode): vscode.TreeItem {
        const item = new vscode.TreeItem(
            node.label,
            node.children.length > 0 || node.kind === 'plan' || node.kind === 'goal'
                ? vscode.TreeItemCollapsibleState.Collapsed
                : vscode.TreeItemCollapsibleState.None,
        );
        item.id = node.nodeId;
        item.contextValue = node.kind;
        item.description = TestplanTreeModel.getNodeDescription(node);
        item.tooltip = TestplanTreeModel.getTooltip(node);
        const color = node.text && TONE_COLORS[node.text.tone];
        item.iconPath = new vscode.ThemeIcon(TestplanTreeModel.getIcon(node), color ? new vscode.ThemeColor(color) : undefined);
        if (node.kind === 'goal' || node.kind === 'testpoint' || node.kind === 'gate') {
            item.command = {
                command: 'covsight.showTestpointDetail',
                title: 'Show Detail',
                arguments: [node],
            };
        }
        return item;
    }

    getChildren(node?: TestplanNode): TestplanNode[] {
        if (!this.model) {
            return [];
        }
        if (!node) {
            return this.model.getRoots();
        }
        return this.model.getChildren(node);
    }

    dispose(): void {
        this.subscriptions.forEach((subscription) => subscription.dispose());
        this._onDidChangeTreeData.dispose();
    }

    private rebuild(): void {
        const plan = this.testplanManager.getActivePlan();
        if (!plan) {
            this.model = null;
            this._onDidChangeTreeData.fire();
            return;
        }

        const ucis = this.dbManager.getActiveDatabase();
        const coverages = ucis
            ? computeTestpointCoverages(plan, ucis, this.dbManager.getFilterOptions())
            : null;

        this.model = new TestplanTreeModel(plan, coverages, this.verdictManager.getVerdicts());
        this._onDidChangeTreeData.fire();
    }
}
