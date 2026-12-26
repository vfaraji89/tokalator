import * as vscode from 'vscode';

/**
 * One open tab and its estimated tokens.
 */
export interface TabInfo {
  uri: vscode.Uri;
  label: string;
  languageId: string;
  relativePath: string;
  estimatedTokens: number;
  tokensSampled?: boolean;
  isActive: boolean;
  isDirty: boolean;
}

/**
 * Budget breakdown by category.
 */
export interface BudgetBreakdown {
  files: number;
  systemPrompt: number;
  instructions: number;
  outputReservation: number;
}

/**
 * Estimated cost for the current context state.
 */
export interface CostEstimate {
  inputTokens: number;
  outputTokens: number;
  inputCost: number;        // $ for input tokens
  outputCost: number;       // $ for estimated output tokens
  totalCost: number;        // inputCost + outputCost
  effectiveCost: number;    // equals inputCost; cache hits are not observable
  inputCostPerMTok: number; // model rate for display
  outputCostPerMTok: number;
  cachedInputCostPerMTok: number; // cache-read rate; equals input rate when uncached
}

/**
 * Full snapshot of the context window state at a point in time.
 */
export interface ContextSnapshot {
  timestamp: number;
  activeFile: TabInfo | null;
  tabs: TabInfo[];
  totalEstimatedTokens: number;
  tokensSampled?: boolean;
  windowCapacity: number;
  usagePercent: number;
  modelId: string;
  modelLabel: string;
  tokenizerType: string;
  tokenizerLabel: string;
  budgetBreakdown: BudgetBreakdown;
  costEstimate: CostEstimate;
}

/**
 * Events emitted by the ContextMonitor.
 */
export interface ContextMonitorEvents {
  onDidUpdateSnapshot: vscode.Event<ContextSnapshot>;
}
