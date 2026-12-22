'use server';
import { readDashboard } from '@/lib/finance/read';

export default async function getHighestLowestExpense() {
  const result = await readDashboard();
  if (!result.data) return { error: result.error };
  const { highestMinor, lowestMinor } = result.data.metrics;
  return { highestMinor, lowestMinor, period: result.data.period };
}
