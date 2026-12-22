import { expenseCategory } from '@/lib/expenseValidation';
import { dateKey, shiftDay, type AnalysisPeriod } from './period';
import { addMinor, roundedRatio, toMinor } from './money';

export interface Transaction {
  date: Date;
  amount: number;
  category?: string;
}

export interface DailyTotal {
  date: string;
  totalMinor: number;
}

export function calculateFinancials(rows: readonly Transaction[], period: AnalysisPeriod) {
  const days = new Map<string, number>();
  for (let i = 0; i < period.calendarDays; i++) {
    days.set(shiftDay(period.startInclusive, i), 0);
  }
  if (shiftDay(period.startInclusive, period.calendarDays) !== period.endExclusive) {
    throw new RangeError('Inconsistent financial period');
  }

  let totalMinor = 0;
  let transactionCount = 0;
  let highestMinor: number | null = null;
  let lowestMinor: number | null = null;
  const categoryTotals = new Map<string, number>();

  for (const row of rows) {
    const day = dateKey(row.date);
    const previous = days.get(day);
    if (previous === undefined) continue;

    const amount = toMinor(row.amount);
    totalMinor = addMinor(totalMinor, amount);
    days.set(day, addMinor(previous, amount));
    transactionCount++;
    highestMinor = highestMinor === null ? amount : Math.max(highestMinor, amount);
    lowestMinor = lowestMinor === null ? amount : Math.min(lowestMinor, amount);

    // Legacy free-form categories could contain personal data or instructions.
    if (row.category !== undefined) {
      const parsed = expenseCategory.safeParse(row.category);
      const key = parsed.success ? parsed.data : 'Other';
      categoryTotals.set(key, addMinor(categoryTotals.get(key) ?? 0, amount));
    }
  }

  const daily: DailyTotal[] = Array.from(days, ([date, totalMinor]) => ({ date, totalMinor }));
  const spendingDays = daily.filter(day => day.totalMinor > 0).length;
  const categories = expenseCategory.options.flatMap(category => {
    const amount = categoryTotals.get(category);
    if (amount === undefined) return [];
    const basisPoints = roundedRatio(amount, totalMinor, 10_000);
    return [{
      id: `category:${category}` as const,
      category, totalMinor: amount,
      percentage: basisPoints === null ? null : basisPoints / 100,
    }];
  });

  return {
    period,
    metrics: {
      totalMinor, transactionCount, spendingDays, highestMinor, lowestMinor,
      averageCalendarDayMinor: roundedRatio(totalMinor, period.calendarDays),
      averageSpendingDayMinor: roundedRatio(totalMinor, spendingDays),
      averageTransactionMinor: roundedRatio(totalMinor, transactionCount),
    },
    daily,
    categories,
  };
}

export type Analysis = ReturnType<typeof calculateFinancials>;
