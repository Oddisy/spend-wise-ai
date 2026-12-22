'use server';
import type { AIInsight } from '@/lib/ai';
import { readSummary } from '@/lib/finance/read';

export async function getAIInsights(): Promise<AIInsight[]> {
  try {
    const context = await readSummary();
    if (!context) {
      return [{ id: 'auth-1', type: 'warning', title: 'Sign in required', message: 'Please sign in to view your insights.' }];
    }
    const { userId, summary } = context;
    if (summary.indicators.empty) {
      return [{
        id: 'welcome-1', type: 'info', title: 'No expenses recorded in this period',
        message: 'Add an expense to get personalised spending insights.',
      }];
    }
    if (summary.indicators.zeroTotal) {
      return [{
        id: 'zero', type: 'info', title: 'Recorded spending totals $0.00',
        message: 'There is no positive spending to analyse in this period.',
      }];
    }
    const { generateExpenseInsights } = await import('@/lib/ai');
    return await generateExpenseInsights(userId, summary);
  } catch {
    console.error('Insight retrieval failed');
    return [{
      id: 'error-1', type: 'warning', title: 'Insights Temporarily Unavailable',
      message: 'Unable to analyse your expenses. Please try again later.',
    }];
  }
}
