import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  IndianRupee,
  FileText,
  CreditCard,
  Users,
  Package,
  Percent,
  ArrowUpRight,
  Download,
  Eye,
  RefreshCw
} from 'lucide-react';
import KPICard from '../components/KPICard';
import SalesChart from '../charts/SalesChart';
import TopProductsChart from '../charts/TopProductsChart';
import PaymentStatusChart from '../charts/PaymentStatusChart';
import StatusBadge from '../components/StatusBadge';
import { ErrorState } from '../components/EmptyState';
import { useDateFilter } from '../context/DateFilterContext';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function DashboardPage() {
  const { getDateParams, getRangeLabel } = useDateFilter();
  const { token } = useAuth();

  const [kpiData, setKpiData] = useState(null);
  const [dailyData, setDailyData] = useState([]);
  const [topProducts, setTopProducts] = useState([]);
  const [recentBills, setRecentBills] = useState([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchDashboardData = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = getDateParams();

      // Parallel data fetching for high performance
      const [kpiRes, dailyRes, topProdRes, recentRes] = await Promise.all([
        api.get('/api/reports/dashboard-kpis', { params }),
        api.get('/api/reports/daily?days=30'),
        api.get('/api/reports/top-products?limit=7'),
        api.get('/api/reports/recent-bills?limit=6')
      ]);

      setKpiData(kpiRes.data);
      setDailyData(dailyRes.data || []);
      setTopProducts(topProdRes.data || []);
      setRecentBills(recentRes.data || []);
    } catch (err) {
      console.error('Failed to load dashboard data:', err);
      setError('Unable to fetch live billing data from the server. Please check your connection.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, [getDateParams().range, getDateParams().start_date, getDateParams().end_date]);

  if (error) {
    return <ErrorState message={error} onRetry={fetchDashboardData} />;
  }

  const current = kpiData?.current || {};
  const changes = kpiData?.changes || {};
  const overall = kpiData?.overall || {};

  return (
    <div className="space-y-6">
      {/* Top Welcome Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Business Command Center
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Real-time financial pulse for <span className="font-semibold text-slate-800 dark:text-slate-200">{getRangeLabel()}</span>
          </p>
        </div>

        <button
          onClick={fetchDashboardData}
          disabled={loading}
          className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold glass-card hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-slate-700 dark:text-slate-300"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Data</span>
        </button>
      </div>

      {/* 6 Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {/* 1. Total Sales */}
        <KPICard
          title="Total Sales"
          value={formatCurrency(current.total_sales || 0)}
          changePct={changes.sales_pct}
          icon={IndianRupee}
          color="brand"
          loading={loading}
        />

        {/* 2. Total Bills */}
        <KPICard
          title="Total Bills"
          value={current.bill_count || 0}
          changePct={changes.bills_pct}
          icon={FileText}
          color="cyan"
          loading={loading}
        />

        {/* 3. Outstanding Market Debt */}
        <KPICard
          title="Outstanding Debt"
          value={formatCurrency(overall.total_outstanding_debt || 0)}
          subtitle={`${overall.customers_with_debt || 0} customers with balance`}
          icon={CreditCard}
          color="rose"
          loading={loading}
          inverse={true}
        />

        {/* 4. Total Customers */}
        <KPICard
          title="Total Customers"
          value={overall.total_customers || 0}
          subtitle={`+${overall.new_customers_in_period || 0} new in period`}
          icon={Users}
          color="emerald"
          loading={loading}
        />

        {/* 5. Product Catalog */}
        <KPICard
          title="Product Items"
          value={overall.total_products || 0}
          subtitle="Catalog models active"
          icon={Package}
          color="purple"
          loading={loading}
        />

        {/* 6. GST Collected */}
        <KPICard
          title="GST Collected"
          value={formatCurrency(current.gst_collected || 0)}
          changePct={changes.gst_pct}
          icon={Percent}
          color="amber"
          loading={loading}
        />
      </div>

      {/* Main Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Sales Timeline Trend */}
        <div className="lg:col-span-2">
          <SalesChart data={dailyData} loading={loading} />
        </div>

        {/* Cash vs Debt Split */}
        <div>
          <PaymentStatusChart
            paid={current.amount_paid || 0}
            outstanding={current.outstanding || 0}
            loading={loading}
          />
        </div>
      </div>

      {/* Bottom Row: Top Products + Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Top Selling Products */}
        <div>
          <TopProductsChart data={topProducts} loading={loading} />
        </div>

        {/* Recent Invoices Table */}
        <div className="lg:col-span-2 glass-card rounded-2xl p-5 border flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recent Invoices (Today)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Latest transactional bills recorded at the counter
                </p>
              </div>

              <Link
                to="/bills"
                className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
              >
                <span>View All Invoices</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100/60 dark:bg-slate-800/60 text-slate-500 uppercase tracking-wider text-[10px] font-semibold">
                  <tr>
                    <th className="px-3 py-2.5 rounded-l-lg">Bill ID</th>
                    <th className="px-3 py-2.5">Customer</th>
                    <th className="px-3 py-2.5">Total</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Time</th>
                    <th className="px-3 py-2.5 text-right rounded-r-lg">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                  {recentBills.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-slate-400">
                        No invoices generated today yet
                      </td>
                    </tr>
                  ) : (
                    recentBills.map((bill) => (
                      <tr key={bill.id} className="table-row-hover">
                        <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white">
                          #{bill.id}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-800 dark:text-slate-200 truncate max-w-[140px]">
                          {bill.customer_name}
                        </td>
                        <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white">
                          {formatCurrency(bill.total)}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={bill.payment_status} />
                        </td>
                        <td className="px-3 py-2.5 text-slate-500 text-[11px]">
                          {formatDateTime(bill.created_at)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <a
                            href={`/api/bills/${bill.id}/pdf?token=${token}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 p-1 rounded-lg text-slate-500 hover:text-brand-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title="Download PDF"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </a>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
