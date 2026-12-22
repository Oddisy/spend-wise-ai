import getRecords from '@/app/actions/getRecord';
import { periodLabel } from '@/lib/finance/period';
import LineChart from './LineChart';

export default async function RecordChart() {
  const { records, period, error } = await getRecords();
  return (
    <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl p-4 sm:p-6 rounded-2xl shadow-lg shadow-black/10 border border-slate-200/50 dark:border-slate-700/50 hover:shadow-xl transition">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-9 h-9 bg-linear-to-br from-slate-800 via-slate-700 to-cyan-500 rounded-xl flex items-center justify-center shadow-md">
          📊
        </div>
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Daily recorded spending</h3>
          {period && <p className="text-xs text-slate-500 dark:text-slate-400">{periodLabel(period)}</p>}
        </div>
      </div>
      {error ? (
        <p role="alert" className="p-4 rounded-xl border-l-4 border-red-500 text-red-600 dark:text-red-300">{error}</p>
      ) : records?.length ? (
        <div className="overflow-x-auto">
          <LineChart records={records} />
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Days without entries show zero recorded spending.</p>
        </div>
      ) : (
        <p className="text-center py-8">No expenses recorded in this period.</p>
      )}
    </div>
  );
}
