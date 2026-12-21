'use server';
import { readDashboard } from '@/lib/finance/read';

export default async function getUserRecord() {
  const result = await readDashboard();
  if (!result.data) return { error: result.error };
  const { metrics, period } = result.data;
  return { metrics, period };
}
