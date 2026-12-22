import React, { useState, useEffect } from 'react';
import {
  BarChart3,
  FileSpreadsheet,
  Download,
  Calendar,
  Layers,
  Filter,
  CheckCircle,
  FileText
} from 'lucide-react';
import DataTable from '../components/DataTable';
import { useDateFilter } from '../context/DateFilterContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatNumber, formatDate } from '../utils/formatters';
import api from '../services/api';

export default function ReportsPage() {
  const { getDateParams, getRangeLabel } = useDateFilter();
  const toast = useToast();

  const [tab, setTab] = useState('sales'); // sales | products | customers | gst | outstanding
  const [reportData, setReportData] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchReportData = async () => {
    setLoading(true);
    try {
      if (tab === 'sales') {
        const res = await api.get('/api/reports/daily?days=60');
        setReportData(res.data || []);
      } else if (tab === 'products') {
        const res = await api.get('/api/reports/product-analytics');
        setReportData(res.data || []);
      } else if (tab === 'customers') {
        const res = await api.get('/api/reports/customer-analytics?sort=purchases_desc');
        setReportData(res.data || []);
      } else if (tab === 'gst') {
        const res = await api.get('/api/reports/daily?days=90');
        setReportData(res.data || []);
      } else if (tab === 'outstanding') {
        const res = await api.get('/api/v1/admin/outstanding-balances');
        setReportData(res.data?.data || res.data || []);
      }
    } catch (err) {
      console.error('Report fetch error:', err);
      toast.error('Failed to load report data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReportData();
  }, [tab, getDateParams().range]);

  // Export to CSV helper
  const handleExportCSV = () => {
    if (!reportData || reportData.length === 0) {
      toast.error('No data available to export');
      return;
    }

    try {
      const headers = Object.keys(reportData[0]);
      const rows = reportData.map(obj => 
        headers.map(h => JSON.stringify(obj[h] ?? '')).join(',')
      );
      const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement('a');
      link.setAttribute('href', encodedUri);
      link.setAttribute('download', `GRB_Report_${tab}_${new Date().toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success('Report CSV exported successfully');
    } catch (e) {
      toast.error('Export failed');
    }
  };

  // Columns per tab
  const getColumns = () => {
    if (tab === 'sales') {
      return [
        { header: 'Date', field: 'date', render: (r) => formatDate(r.date) },
        { header: 'Bills Count', field: 'bill_count', render: (r) => `${r.bill_count} bills` },
        { header: 'Gross Revenue', field: 'revenue', render: (r) => <span className="font-bold">{formatCurrency(r.revenue)}</span> },
        { header: 'GST Tax', field: 'gst', render: (r) => formatCurrency(r.gst) },
        { header: 'Paid Collections', field: 'paid', render: (r) => <span className="text-emerald-600 font-semibold">{formatCurrency(r.paid)}</span> },
        { header: 'Outstanding', field: 'outstanding', render: (r) => <span className="text-rose-600 font-semibold">{formatCurrency(r.outstanding)}</span> },
      ];
    } else if (tab === 'products') {
      return [
        { header: 'Product Item', field: 'product_name', render: (r) => <span className="font-bold">{r.product_name}</span> },
        { header: 'Quantity Sold', field: 'quantity_sold', render: (r) => `${formatNumber(r.quantity_sold)} units` },
        { header: 'Total Revenue', field: 'revenue_generated', render: (r) => <span className="font-bold">{formatCurrency(r.revenue_generated)}</span> },
        { header: 'Bills Containing Item', field: 'bill_count', render: (r) => `${r.bill_count} bills` },
      ];
    } else if (tab === 'customers') {
      return [
        { header: 'Customer', field: 'customer_name', render: (r) => <span className="font-bold">{r.customer_name}</span> },
        { header: 'Phone', field: 'phone', render: (r) => r.phone || '—' },
        { header: 'Lifetime Purchases', field: 'total_purchases', render: (r) => <span className="font-bold">{formatCurrency(r.total_purchases)}</span> },
        { header: 'Total Paid', field: 'total_paid', render: (r) => <span className="text-emerald-600 font-semibold">{formatCurrency(r.total_paid)}</span> },
        { header: 'Outstanding Debt', field: 'total_outstanding', render: (r) => <span className="text-rose-600 font-bold">{formatCurrency(r.total_outstanding)}</span> },
        { header: 'Invoices', field: 'bill_count', render: (r) => `${r.bill_count} bills` },
      ];
    } else if (tab === 'outstanding') {
      return [
        {
          header: 'Customer',
          field: 'customer_name',
          render: (r) => (
            <div>
              <div className="font-bold text-slate-900 dark:text-white">{r.customer_name}</div>
              <div className="text-[11px] text-slate-400 font-mono">{r.phone || 'No phone'}</div>
            </div>
          )
        },
        { header: 'Address', field: 'address', render: (r) => r.address || '—' },
        { header: 'Open Invoices', field: 'open_bills', render: (r) => `${r.open_bills} open bills` },
        { header: 'Total Billed', field: 'total_billed', render: (r) => formatCurrency(r.total_billed) },
        { header: 'Total Paid', field: 'total_paid', render: (r) => <span className="text-emerald-600 font-semibold">{formatCurrency(r.total_paid)}</span> },
        {
          header: 'Outstanding Due',
          field: 'total_outstanding',
          render: (r) => (
            <span className="font-bold text-rose-600 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1 rounded-lg">
              {formatCurrency(r.total_outstanding)}
            </span>
          )
        },
        { header: 'Last Bill Date', field: 'last_bill_date', render: (r) => formatDate(r.last_bill_date) }
      ];
    } else {
      // GST Report
      return [
        { header: 'Date', field: 'date', render: (r) => formatDate(r.date) },
        { header: 'Bills Count', field: 'bill_count', render: (r) => `${r.bill_count} bills` },
        { header: 'Taxable Revenue', field: 'revenue', render: (r) => formatCurrency(parseFloat(r.revenue) - parseFloat(r.gst)) },
        { header: 'GST Tax Collected', field: 'gst', render: (r) => <span className="font-bold text-amber-600">{formatCurrency(r.gst)}</span> },
        { header: 'Invoice Total', field: 'revenue', render: (r) => <span className="font-bold">{formatCurrency(r.revenue)}</span> },
      ];
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Financial & Business Reports
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Generate and export structured ledgers for accounting and tax audit compliance
          </p>
        </div>

        <button
          onClick={handleExportCSV}
          disabled={loading || reportData.length === 0}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-colors shadow-sm self-start sm:self-auto disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
          <span>Export CSV</span>
        </button>
      </div>

      {/* Tabs Switcher */}
      <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1.5 rounded-2xl overflow-x-auto">
        {[
          { id: 'sales', label: 'Sales & Revenue Report' },
          { id: 'products', label: 'Product Performance Report' },
          { id: 'customers', label: 'Customer Balances Report' },
          { id: 'outstanding', label: 'Outstanding Customer Balances' },
          { id: 'gst', label: 'GST Tax Audit Report' },
        ].map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
              tab === t.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Main Report Table */}
      <DataTable
        columns={getColumns()}
        data={reportData}
        loading={loading}
        searchPlaceholder={`Search ${tab} report records...`}
        pageSize={15}
      />
    </div>
  );
}
