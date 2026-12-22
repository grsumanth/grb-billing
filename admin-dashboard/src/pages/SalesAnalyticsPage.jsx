import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  BarChart3,
  Calendar,
  IndianRupee,
  Layers,
  ArrowUpRight,
  RefreshCw
} from 'lucide-react';
import ReactECharts from 'echarts-for-react';
import SalesChart from '../charts/SalesChart';
import DataTable from '../components/DataTable';
import { useTheme } from '../context/ThemeContext';
import { formatCurrency, formatNumber } from '../utils/formatters';
import api from '../services/api';

export default function SalesAnalyticsPage() {
  const { isDark } = useTheme();

  const [days, setDays] = useState(30);
  const [dailyData, setDailyData] = useState([]);
  const [productAnalytics, setProductAnalytics] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchAnalytics = async () => {
    setLoading(true);
    try {
      const [dailyRes, prodRes] = await Promise.all([
        api.get(`/api/reports/daily?days=${days}`),
        api.get(`/api/reports/product-analytics?range=${days <= 7 ? 'week' : 'month'}`)
      ]);
      setDailyData(dailyRes.data || []);
      setProductAnalytics(prodRes.data || []);
    } catch (err) {
      console.error('Failed to load analytics:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, [days]);

  // Aggregate totals
  const totalRevenue = dailyData.reduce((s, d) => s + (parseFloat(d.revenue) || 0), 0);
  const totalBills = dailyData.reduce((s, d) => s + (parseInt(d.bill_count, 10) || 0), 0);
  const totalGST = dailyData.reduce((s, d) => s + (parseFloat(d.gst) || 0), 0);
  const totalPaid = dailyData.reduce((s, d) => s + (parseFloat(d.paid) || 0), 0);
  const totalOutstanding = dailyData.reduce((s, d) => s + (parseFloat(d.outstanding) || 0), 0);

  // Stacked Bar Comparison Chart (Paid vs Outstanding)
  const comparisonOption = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: isDark ? '#1e293b' : '#ffffff',
      borderColor: isDark ? '#334155' : '#e2e8f0',
      textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
    },
    legend: {
      top: '0%',
      textStyle: { color: isDark ? '#94a3b8' : '#64748b', fontSize: 11 }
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
      data: dailyData.map(d => {
        try {
          const dt = new Date(d.date);
          return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
        } catch (e) {
          return d.date;
        }
      }),
      axisLine: { lineStyle: { color: isDark ? '#334155' : '#cbd5e1' } },
      axisLabel: { color: isDark ? '#94a3b8' : '#64748b', fontSize: 10 }
    },
    yAxis: {
      type: 'value',
      axisLine: { show: false },
      splitLine: { lineStyle: { color: isDark ? '#1e293b' : '#f1f5f9', type: 'dashed' } },
      axisLabel: {
        color: isDark ? '#94a3b8' : '#64748b',
        fontSize: 10,
        formatter: (v) => `₹${v >= 1000 ? (v / 1000).toFixed(0) + 'k' : v}`
      }
    },
    series: [
      {
        name: 'Paid Amount',
        type: 'bar',
        stack: 'total',
        data: dailyData.map(d => parseFloat(d.paid) || 0),
        itemStyle: { color: '#10b981' }
      },
      {
        name: 'Outstanding Balance',
        type: 'bar',
        stack: 'total',
        data: dailyData.map(d => parseFloat(d.outstanding) || 0),
        itemStyle: { color: '#f43f5e' }
      }
    ]
  };

  const productColumns = [
    {
      header: 'Product Name',
      field: 'product_name',
      render: (row) => <span className="font-bold text-slate-900 dark:text-white">{row.product_name}</span>
    },
    {
      header: 'Quantity Sold',
      field: 'quantity_sold',
      render: (row) => <span className="font-bold text-indigo-600 dark:text-indigo-400">{formatNumber(row.quantity_sold)} units</span>
    },
    {
      header: 'Revenue Generated',
      field: 'revenue_generated',
      render: (row) => <span className="font-bold text-slate-900 dark:text-white">{formatCurrency(row.revenue_generated)}</span>
    },
    {
      header: 'Invoices Count',
      field: 'bill_count',
      render: (row) => <span className="text-slate-500">{row.bill_count} bills</span>
    }
  ];

  return (
    <div className="space-y-6">
      {/* Header & Period Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Sales & Revenue Analytics
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Deep-dive financial trends and item sales velocity
          </p>
        </div>

        {/* Days Switcher */}
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl self-start sm:self-auto">
          {[
            { label: '7 Days', val: 7 },
            { label: '30 Days', val: 30 },
            { label: '90 Days', val: 90 },
            { label: '1 Year', val: 365 }
          ].map(opt => (
            <button
              key={opt.val}
              onClick={() => setDays(opt.val)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                days === opt.val
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Aggregate Scorecards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <div className="glass-card rounded-2xl p-4 border text-xs">
          <span className="text-slate-400 block font-medium">Period Revenue</span>
          <span className="text-lg font-extrabold text-indigo-600 dark:text-indigo-400">{formatCurrency(totalRevenue)}</span>
        </div>
        <div className="glass-card rounded-2xl p-4 border text-xs">
          <span className="text-slate-400 block font-medium">Bills Created</span>
          <span className="text-lg font-extrabold text-slate-900 dark:text-white">{formatNumber(totalBills)}</span>
        </div>
        <div className="glass-card rounded-2xl p-4 border text-xs">
          <span className="text-slate-400 block font-medium">GST Collected</span>
          <span className="text-lg font-extrabold text-amber-600 dark:text-amber-400">{formatCurrency(totalGST)}</span>
        </div>
        <div className="glass-card rounded-2xl p-4 border text-xs">
          <span className="text-slate-400 block font-medium">Cash Collected</span>
          <span className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400">{formatCurrency(totalPaid)}</span>
        </div>
        <div className="glass-card rounded-2xl p-4 border text-xs col-span-2 sm:col-span-1">
          <span className="text-slate-400 block font-medium">Period Outstanding</span>
          <span className="text-lg font-extrabold text-rose-600 dark:text-rose-400">{formatCurrency(totalOutstanding)}</span>
        </div>
      </div>

      {/* Main Timeline Chart */}
      <SalesChart data={dailyData} loading={loading} />

      {/* Stacked Comparison Chart */}
      <div className="glass-card rounded-2xl p-5 border">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
          Cash Collections vs. Outstanding Balances
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          Daily stacked breakdown of realized cash flow vs pending credit
        </p>

        {loading ? (
          <div className="h-64 flex items-center justify-center text-slate-400 text-xs animate-pulse">Loading comparison chart...</div>
        ) : dailyData.length === 0 ? (
          <div className="h-64 flex items-center justify-center text-slate-400 text-xs">No transactions recorded in this period</div>
        ) : (
          <ReactECharts
            option={comparisonOption}
            style={{ height: '280px', width: '100%' }}
            opts={{ renderer: 'svg' }}
            notMerge={true}
          />
        )}
      </div>

      {/* Product Analytics Table */}
      <div>
        <h3 className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight mb-3">
          Product Sales Velocity
        </h3>
        <DataTable
          columns={productColumns}
          data={productAnalytics}
          loading={loading}
          searchPlaceholder="Search product analytics..."
          searchKey="product_name"
          pageSize={10}
        />
      </div>
    </div>
  );
}
