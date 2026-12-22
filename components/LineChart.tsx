'use client'
import type { DailyTotal } from '@/lib/finance/analysis';
import { formatMinor } from '@/lib/finance/money';
import type { ChartOptions, ChartData } from 'chart.js';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';

ChartJS.register(
  CategoryScale,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

const LineChart = ({ records }: { records: DailyTotal[] }) => {
  const data: ChartData<'line'> = {
    labels: records.map(day => day.date),
    datasets: [
      {
        data: records.map(day => day.totalMinor),
        borderColor: '#14b8a6',
        backgroundColor: 'rgba(20, 184, 166, 0.2)',
        tension: 0,
        pointRadius: 5,
        pointHoverRadius: 7,
        pointBackgroundColor: '#14b8a6',
        fill: true,
      },
    ],
  };

  const options: ChartOptions<'line'> = {
    responsive: true,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: context => formatMinor(context.parsed.y ?? 0) } },
      title: { display: false },
    },
    scales: {
      x: {
        title: {
          display: true,
          text: 'Date',
          font: { size: 14, weight: 'bold' },
          color: '#334155',
        },
        ticks: { color: '#64748b' },
        grid: { display: false },
      },
      y: {
        title: {
          display: true,
          text: 'Daily spending ($)',
          font: { size: 16, weight: 'bold' },
          color: '#334155',
        },
        ticks: {
          color: '#64748b', precision: 0,
          callback: value => formatMinor(Number(value)),
        },
        grid: { color: '#e5e7eb' },
        min: 0,
      },
    },
  };

  return <Line data={data} options={options} />;
};

export default LineChart;
