'use server';
import { readDashboard } from '@/lib/finance/read';

export default async function getRecords() {
  const result = await readDashboard();
  if (!result.data) return { error: result.error };
  const { daily, metrics, period } = result.data;
  return { records: metrics.transactionCount ? daily : [], period };
}
