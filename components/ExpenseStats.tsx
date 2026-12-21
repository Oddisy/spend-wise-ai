import getUserRecord from '@/app/actions/getUserRecord';
import { formatMinor } from '@/lib/finance/money';
import { periodLabel } from '@/lib/finance/period';

export default async function ExpenseStats() {
  const result = await getUserRecord();
  if (!result.metrics) {
    return <p role="alert" className="p-6 text-red-600 dark:text-red-300">{result.error}</p>;
  }
  const { metrics, period } = result;
  const cards = [
    { label: 'Average per calendar day', icon: '💸', value: metrics.averageCalendarDayMinor },
    { label: 'Highest transaction', icon: '↑', value: metrics.highestMinor },
    { label: 'Lowest transaction', icon: '↓', value: metrics.lowestMinor },
  ];
  return (
    <div className="space-y-6 p-6 md:p-8">
      <div className="flex items-center gap-4">
        <div className="w-12 h-12 bg-slate-200 dark:bg-slate-700 rounded-lg flex items-center justify-center text-2xl text-cyan-600 dark:text-cyan-400">
          📊
        </div>
        <div>
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Expense Overview</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">{periodLabel(period)}</p>
        </div>
      </div>
      {metrics.transactionCount === 0 ? (
        <p>No expenses recorded in this period.</p>
      ) : (
        <>
          <p className="text-sm">
            Total recorded {formatMinor(metrics.totalMinor)} · Transactions {metrics.transactionCount} · Spending days {metrics.spendingDays}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {cards.map(({ label, icon, value }) => (
              <div key={label} className="bg-white dark:bg-slate-800 rounded-xl p-6 shadow hover:shadow-lg transition-shadow">
                <div className="flex items-center gap-4">
                  <span className="text-xl text-cyan-600 dark:text-cyan-400">{icon}</span>
                  <div className="min-w-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400 uppercase">{label}</p>
                    <h3 className="text-2xl font-bold text-slate-900 dark:text-slate-100 break-all">
                      {value === null ? 'Unavailable' : formatMinor(value)}
                    </h3>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
