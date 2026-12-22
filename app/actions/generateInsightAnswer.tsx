'use server';
import { readSummary } from '@/lib/finance/read';

export async function generateInsightAnswer(evidenceId: string): Promise<string> {
  try {
    const context = await readSummary();
    if (!context) return 'Please sign in to view your insights.';
    const { userId, summary } = context;
    if (summary.indicators.empty) return 'No expenses recorded in this period.';
    if (summary.indicators.zeroTotal) return 'There is no positive spending to analyse.';
    // Only an ID resolved against this user's fresh summary can reach the provider.
    const { generateAIAnswer } = await import('@/lib/ai');
    return await generateAIAnswer(userId, evidenceId, summary);
  } catch {
    console.error('Insight answer request failed');
    return 'Unable to analyse your expenses. Please try again later.';
  }
}
