import React from 'react';
import ReactECharts from 'echarts-for-react';
import { useTheme } from '../context/ThemeContext';
import { formatCurrency } from '../utils/formatters';

export default function TopProductsChart({ data = [], loading = false }) {
  const { isDark } = useTheme();

  const productNames = data.slice(0, 7).map(d => d.product_name).reverse();
  const revenues = data.slice(0, 7).map(d => parseFloat(d.total_revenue || d.revenue_generated) || 0).reverse();

  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: isDark ? '#1e293b' : '#ffffff',
      borderColor: isDark ? '#334155' : '#e2e8f0',
      textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
      formatter: (params) => {
        const item = params[0];
        return `<b>${item.name}</b><br/>Revenue: ${formatCurrency(item.value)}`;
      }
    },
    grid: {
      left: '3%',
      right: '8%',
      bottom: '3%',
      top: '5%',
      containLabel: true
    },
    xAxis: {
      type: 'value',
      axisLine: { show: false },
      splitLine: {
        lineStyle: { color: isDark ? '#1e293b' : '#f1f5f9', type: 'dashed' }
      },
      axisLabel: {
        color: isDark ? '#94a3b8' : '#64748b',
        fontSize: 10,
        formatter: (v) => `₹${v >= 1000 ? (v / 1000).toFixed(0) + 'k' : v}`
      }
    },
    yAxis: {
      type: 'category',
      data: productNames,
      axisLine: { lineStyle: { color: isDark ? '#334155' : '#cbd5e1' } },
      axisLabel: {
        color: isDark ? '#cbd5e1' : '#475569',
        fontSize: 11,
        formatter: (name) => name.length > 14 ? name.substring(0, 13) + '…' : name
      }
    },
    series: [
      {
        type: 'bar',
        data: revenues,
        itemStyle: {
          borderRadius: [0, 6, 6, 0],
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 1,
            y2: 0,
            colorStops: [
              { offset: 0, color: '#6366f1' },
              { offset: 1, color: '#818cf8' }
            ]
          }
        },
        barWidth: '50%'
      }
    ]
  };

  return (
    <div className="glass-card rounded-2xl p-5 border flex flex-col">
      <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
        Top Selling Products
      </h3>
      <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
        Highest revenue generating items
      </p>

      {loading ? (
        <div className="h-64 flex items-center justify-center text-slate-400 animate-pulse text-xs">
          Loading top products...
        </div>
      ) : data.length === 0 ? (
        <div className="h-64 flex items-center justify-center text-slate-400 text-xs">
          No product sales recorded yet
        </div>
      ) : (
        <ReactECharts
          option={option}
          style={{ height: '260px', width: '100%' }}
          opts={{ renderer: 'svg' }}
          notMerge={true}
        />
      )}
    </div>
  );
}
