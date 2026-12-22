import React from 'react';
import ReactECharts from 'echarts-for-react';
import { useTheme } from '../context/ThemeContext';
import { formatCurrency } from '../utils/formatters';

export default function PaymentStatusChart({ paid = 0, outstanding = 0, loading = false }) {
  const { isDark } = useTheme();

  const total = paid + outstanding;
  const paidPct = total > 0 ? ((paid / total) * 100).toFixed(0) : 0;

  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      backgroundColor: isDark ? '#1e293b' : '#ffffff',
      borderColor: isDark ? '#334155' : '#e2e8f0',
      textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
      formatter: (params) => {
        return `<b>${params.name}</b><br/>Amount: ${formatCurrency(params.value)} (${params.percent}%)`;
      }
    },
    legend: {
      bottom: '0%',
      left: 'center',
      textStyle: {
        color: isDark ? '#94a3b8' : '#64748b',
        fontSize: 11
      }
    },
    series: [
      {
        name: 'Collections Breakdown',
        type: 'pie',
        radius: ['52%', '78%'],
        center: ['50%', '42%'],
        avoidLabelOverlap: false,
        itemStyle: {
          borderRadius: 8,
          borderColor: isDark ? '#0f172a' : '#ffffff',
          borderWidth: 2
        },
        label: {
          show: false
        },
        data: [
          { value: paid, name: 'Paid Collections', itemStyle: { color: '#10b981' } },
          { value: outstanding, name: 'Unpaid Outstanding', itemStyle: { color: '#f43f5e' } }
        ]
      }
    ]
  };

  return (
    <div className="glass-card rounded-2xl p-5 border flex flex-col justify-between">
      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
          Cash vs. Outstanding Split
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
          Collected revenue vs unpaid market credit
        </p>
      </div>

      {loading ? (
        <div className="h-64 flex items-center justify-center text-slate-400 animate-pulse text-xs">
          Loading split...
        </div>
      ) : total === 0 ? (
        <div className="h-64 flex items-center justify-center text-slate-400 text-xs">
          No billing figures to calculate split
        </div>
      ) : (
        <div className="relative">
          <ReactECharts
            option={option}
            style={{ height: '240px', width: '100%' }}
            opts={{ renderer: 'svg' }}
            notMerge={true}
          />
          <div className="absolute top-[38%] left-1/2 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none">
            <div className="text-xl font-bold text-slate-900 dark:text-white">{paidPct}%</div>
            <div className="text-[10px] text-slate-400 font-semibold uppercase">Recovered</div>
          </div>
        </div>
      )}
    </div>
  );
}
