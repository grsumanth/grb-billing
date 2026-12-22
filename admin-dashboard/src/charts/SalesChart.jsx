import React, { useState } from 'react';
import ReactECharts from 'echarts-for-react';
import { useTheme } from '../context/ThemeContext';
import { formatCurrency } from '../utils/formatters';

export default function SalesChart({ data = [], loading = false }) {
  const { isDark } = useTheme();
  const [metric, setMetric] = useState('revenue'); // revenue | bill_count | gst | paid | outstanding

  const metricLabels = {
    revenue: { label: 'Total Revenue (₹)', color: '#6366f1', type: 'currency' },
    bill_count: { label: 'Number of Bills', color: '#0ea5e9', type: 'number' },
    gst: { label: 'GST Collected (₹)', color: '#f59e0b', type: 'currency' },
    paid: { label: 'Paid Collections (₹)', color: '#10b981', type: 'currency' },
    outstanding: { label: 'Outstanding Balance (₹)', color: '#f43f5e', type: 'currency' }
  };

  const currentMetric = metricLabels[metric];

  const dates = data.map(d => {
    try {
      const dt = new Date(d.date);
      return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    } catch (e) {
      return d.date;
    }
  });

  const values = data.map(d => parseFloat(d[metric]) || 0);

  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      backgroundColor: isDark ? '#1e293b' : '#ffffff',
      borderColor: isDark ? '#334155' : '#e2e8f0',
      textStyle: {
        color: isDark ? '#f8fafc' : '#0f172a',
        fontSize: 12
      },
      formatter: (params) => {
        const item = params[0];
        const val = currentMetric.type === 'currency' ? formatCurrency(item.value) : item.value;
        return `
          <div style="font-weight:600; margin-bottom:4px;">${item.name}</div>
          <div style="display:flex; align-items:center; gap:6px;">
            <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${currentMetric.color};"></span>
            <span>${currentMetric.label}: <b>${val}</b></span>
          </div>
        `;
      }
    },
    grid: {
      left: '3%',
      right: '4%',
      bottom: '5%',
      top: '12%',
      containLabel: true
    },
    xAxis: {
      type: 'category',
      data: dates,
      axisLine: {
        lineStyle: { color: isDark ? '#334155' : '#cbd5e1' }
      },
      axisLabel: {
        color: isDark ? '#94a3b8' : '#64748b',
        fontSize: 11
      }
    },
    yAxis: {
      type: 'value',
      axisLine: { show: false },
      splitLine: {
        lineStyle: {
          color: isDark ? '#1e293b' : '#f1f5f9',
          type: 'dashed'
        }
      },
      axisLabel: {
        color: isDark ? '#94a3b8' : '#64748b',
        fontSize: 11,
        formatter: (val) => currentMetric.type === 'currency' ? (val >= 1000 ? `₹${(val / 1000).toFixed(0)}k` : `₹${val}`) : val
      }
    },
    series: [
      {
        name: currentMetric.label,
        data: values,
        type: 'line',
        smooth: 0.35,
        showSymbol: values.length <= 15,
        symbolSize: 6,
        itemStyle: {
          color: currentMetric.color
        },
        lineStyle: {
          width: 3,
          color: currentMetric.color
        },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: `${currentMetric.color}40` },
              { offset: 1, color: `${currentMetric.color}00` }
            ]
          }
        }
      }
    ]
  };

  return (
    <div className="glass-card rounded-2xl p-5 border">
      {/* Chart Switcher Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Performance Trend Over Time
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real transactional trend recorded by the billing engine
          </p>
        </div>

        {/* Metric Selector Pills */}
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl overflow-x-auto">
          {Object.entries(metricLabels).map(([key, info]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMetric(key)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                metric === key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {key === 'bill_count' ? 'Bills' : key.charAt(0).toUpperCase() + key.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Chart Canvas */}
      {loading ? (
        <div className="h-72 flex items-center justify-center text-slate-400 animate-pulse text-xs">
          Loading chart data...
        </div>
      ) : data.length === 0 ? (
        <div className="h-72 flex items-center justify-center text-slate-400 text-xs">
          No transactions recorded in this period
        </div>
      ) : (
        <ReactECharts
          option={option}
          style={{ height: '290px', width: '100%' }}
          opts={{ renderer: 'svg' }}
          notMerge={true}
        />
      )}
    </div>
  );
}
