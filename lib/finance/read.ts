import { auth } from '@clerk/nextjs/server';
import { cache } from 'react';
import { db } from '@/lib/db';
import { calculateFinancials } from './analysis';
import { analysisPeriod, dateFilter } from './period';
import { buildSummary } from './summary';

async function scope() {
  const { userId } = await auth();
  if (!userId) return null;
  const period = analysisPeriod();
  return { period, where: { userId, date: dateFilter(period) } };
}

// React cache shares the chart and statistics snapshot within one server render only.
export const readDashboard = cache(async () => {
  try {
    const context = await scope();
    if (!context) return { error: 'Please sign in to view expenses.' } as const;
    const rows = await db.record.findMany({
      where: context.where,
      select: { date: true, amount: true },
    });
    return { data: calculateFinancials(rows, context.period) } as const;
  } catch {
    console.error('Financial analysis unavailable');
    return { error: 'Unable to calculate spending. Please try again later.' } as const;
  }
});

export async function readSummary() {
  const context = await scope();
  if (!context) return null;
  const rows = await db.record.findMany({
    where: context.where,
    select: { date: true, amount: true, category: true },
  });
  // Keep the limiter identity separate from the only object sent to inference.
  return { userId: context.where.userId, summary: buildSummary(rows, context.period) };
}
