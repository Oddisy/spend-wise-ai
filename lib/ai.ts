import 'server-only';
import type { FinancialSummary } from './finance/summary';
import type { AIInsight, Classification } from './ai/contracts';
import { infer } from './ai/service';
import { categoryTask, insightTask, answerTask } from './ai/tasks';

export type { AIInsight, Classification } from './ai/contracts';

const demo = 'Offline demo · ';
const limited = 'Request limit reached. Please try again later.';

export async function categorizeExpense(
  userId: string, description: string, signal?: AbortSignal
): Promise<Classification> {
  const result = await infer(userId, categoryTask(description), signal);
  if (!result.ok) {
    if (result.reason === 'rate_limited') return { status: 'rate_limited', retryAfter: result.retryAfter };
    return { status: result.reason === 'invalid_output' ? 'invalid_output' : 'unavailable' };
  }
  return result.data === null
    ? { status: 'ambiguous', mock: result.mock }
    : { status: 'success', category: result.data, mock: result.mock };
}

export async function generateExpenseInsights(userId: string, summary: FinancialSummary): Promise<AIInsight[]> {
  const result = await infer(userId, insightTask(summary));
  if (!result.ok) {
    return [{
      id: 'fallback-1', type: 'info', title: 'AI Analysis Unavailable',
      message: result.reason === 'rate_limited' ? limited : 'Unable to generate personalised insights right now. Please try again later.',
    }];
  }
  return result.data.map(({ evidenceId, fact, message }) => ({
    id: `ai-${Date.now()}-${evidenceId}`, type: 'tip',
    title: (result.mock ? demo : '') + fact, message, evidenceId,
  }));
}

export async function generateAIAnswer(
  userId: string, evidenceId: string, summary: FinancialSummary
): Promise<string> {
  const task = answerTask(summary, evidenceId);
  if (!task) return 'This fact is unavailable. Please refresh your insights.';
  const result = await infer(userId, task);
  if (!result.ok) {
    return result.reason === 'rate_limited' ? limited : 'Unable to explain this insight right now. Please try again later.';
  }
  return (result.mock ? demo : '') + result.data;
}
