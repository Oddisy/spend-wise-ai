import { calculateFinancials, type Analysis, type Transaction } from './analysis';
import { formatMinor } from './money';
import type { AnalysisPeriod } from './period';

type CategoryTotal = Analysis['categories'][number];

// Metric keys and category IDs are stable evidence references, never database IDs.
// Preformat money so the model cannot confuse stored units with minor units.
export interface FinancialSummary {
  period: AnalysisPeriod;
  transactionCount: number;
  indicators: { empty: boolean; zeroTotal: boolean; fewerThanTwoSpendingDays: boolean };
  metrics: {
    total: string;
    spendingDays: number;
    calendarAverage: string | null;
    spendingAverage: string | null;
    transactionAverage: string | null;
    highest: string | null;
    lowest: string | null;
  };
  categories: (Omit<CategoryTotal, 'totalMinor'> & { total: string })[];
}

function display(value: number | null) {
  return value === null ? null : formatMinor(value);
}

export function buildSummary(
  rows: readonly Required<Transaction>[],
  period: AnalysisPeriod
): FinancialSummary {
  const { metrics: m, categories } = calculateFinancials(rows, period);
  return {
    period,
    transactionCount: m.transactionCount,
    indicators: {
      empty: m.transactionCount === 0,
      zeroTotal: m.totalMinor === 0,
      fewerThanTwoSpendingDays: m.spendingDays < 2,
    },
    metrics: {
      total: formatMinor(m.totalMinor),
      spendingDays: m.spendingDays,
      calendarAverage: display(m.averageCalendarDayMinor),
      spendingAverage: display(m.averageSpendingDayMinor),
      transactionAverage: display(m.averageTransactionMinor),
      highest: display(m.highestMinor),
      lowest: display(m.lowestMinor),
    },
    categories: categories.map(({ id, category, totalMinor, percentage }) => ({
      id, category, total: formatMinor(totalMinor), percentage,
    })),
  };
}

// Reconstruct the displayed claim from the current user's facts. Never interpolate
// untrusted model text or an arbitrary property name into the financial claim.
export function evidenceFor(summary: FinancialSummary, id: string): string | undefined {
  const { metrics, transactionCount } = summary;
  const facts: Record<keyof FinancialSummary['metrics'], string | null> = {
    total: `Recorded spending was ${metrics.total} across ${transactionCount} transaction${transactionCount === 1 ? '' : 's'}.`,
    spendingDays: `You recorded spending on ${metrics.spendingDays} of ${summary.period.calendarDays} days.`,
    calendarAverage: metrics.calendarAverage && `Average recorded spending per calendar day was ${metrics.calendarAverage}.`,
    spendingAverage: metrics.spendingAverage && `Average spending per active day was ${metrics.spendingAverage}.`,
    transactionAverage: metrics.transactionAverage && `The average transaction was ${metrics.transactionAverage}.`,
    highest: metrics.highest && `The largest recorded transaction was ${metrics.highest}.`,
    lowest: metrics.lowest && `The smallest recorded transaction was ${metrics.lowest}.`,
  };
  if (typeof id !== 'string') return undefined;
  if (Object.hasOwn(facts, id)) return facts[id as keyof typeof facts] ?? undefined;
  const item = summary.categories.find(item => item.id === id);
  if (!item) return undefined;
  const share = item.percentage === null ? '' : ` (${item.percentage}% of recorded spending)`;
  return `${item.category} totalled ${item.total}${share}.`;
}
