import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  Phone,
  Mail,
  MapPin,
  FileText,
  CreditCard,
  Download,
  Calendar,
  Package,
  TrendingUp
} from 'lucide-react';
import StatusBadge from '../components/StatusBadge';
import { TableSkeleton } from '../components/SkeletonLoader';
import { ErrorState } from '../components/EmptyState';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function CustomerDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchCustomerHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get(`/api/reports/customer-history/${id}`);
      setData(res.data);
    } catch (err) {
      console.error('Customer history fetch error:', err);
      setError('Failed to load customer transaction history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCustomerHistory();
  }, [id]);

  if (error) {
    return <ErrorState message={error} onRetry={fetchCustomerHistory} />;
  }

  if (loading || !data) {
    return (
      <div className="space-y-6">
        <div className="h-6 bg-slate-200 dark:bg-slate-800 rounded w-48 animate-pulse"></div>
        <div className="h-40 glass-card rounded-2xl animate-pulse"></div>
        <TableSkeleton rows={5} cols={6} />
      </div>
    );
  }

  const { customer, bills = [], topProducts = [] } = data;

  const totalSpent = bills.reduce((s, b) => s + (parseFloat(b.total) || 0), 0);
  const totalPaid = bills.reduce((s, b) => s + (parseFloat(b.amount_paid) || 0), 0);
  const totalOutstanding = bills.reduce((s, b) => s + (parseFloat(b.balance_amount) || 0), 0);

  return (
    <div className="space-y-6">
      {/* Back Button */}
      <button
        onClick={() => navigate('/customers')}
        className="inline-flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Customer Directory</span>
      </button>

      {/* Customer Profile Card */}
      <div className="glass-card rounded-3xl p-6 border">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          {/* Left: Info */}
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-brand-600 text-white flex items-center justify-center font-bold text-xl shrink-0 shadow-lg shadow-brand-600/20">
              {customer.name ? customer.name[0].toUpperCase() : 'C'}
            </div>
            <div>
              <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                {customer.name}
              </h2>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                <span className="flex items-center gap-1"><Phone className="w-3.5 h-3.5 text-slate-400" />{customer.phone}</span>
                {customer.email && <span className="flex items-center gap-1"><Mail className="w-3.5 h-3.5 text-slate-400" />{customer.email}</span>}
                {customer.address && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-slate-400" />{customer.address}</span>}
              </div>
            </div>
          </div>

          {/* Right: Financial Aggregates */}
          <div className="grid grid-cols-3 gap-4 pt-4 lg:pt-0 border-t lg:border-t-0 border-slate-200 dark:border-slate-800 text-xs">
            <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-2xl">
              <span className="text-slate-400 block font-medium">Lifetime Purchases</span>
              <span className="font-extrabold text-slate-900 dark:text-white text-base">{formatCurrency(totalSpent)}</span>
            </div>
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-2xl text-emerald-700 dark:text-emerald-400">
              <span className="block font-medium">Total Paid</span>
              <span className="font-extrabold text-base">{formatCurrency(totalPaid)}</span>
            </div>
            <div className="p-3 bg-rose-50 dark:bg-rose-950/40 rounded-2xl text-rose-700 dark:text-rose-400">
              <span className="block font-medium">Current Outstanding</span>
              <span className="font-extrabold text-base">{formatCurrency(totalOutstanding)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Invoices History */}
        <div className="lg:col-span-2 glass-card rounded-2xl p-5 border">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
            Transaction Invoices History ({bills.length})
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Complete billing records for this customer
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/60 dark:bg-slate-800/60 text-slate-500 font-semibold uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2.5 rounded-l-lg">Bill ID</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Total</th>
                  <th className="px-3 py-2.5">Paid</th>
                  <th className="px-3 py-2.5">Balance</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right rounded-r-lg">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                {bills.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center py-8 text-slate-400">
                      No invoices recorded for this customer yet
                    </td>
                  </tr>
                ) : (
                  bills.map((bill) => (
                    <tr key={bill.id} className="table-row-hover">
                      <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white">#{bill.id}</td>
                      <td className="px-3 py-2.5 text-slate-500">{formatDateTime(bill.created_at)}</td>
                      <td className="px-3 py-2.5 font-bold">{formatCurrency(bill.total)}</td>
                      <td className="px-3 py-2.5 text-emerald-600 font-semibold">{formatCurrency(bill.amount_paid)}</td>
                      <td className="px-3 py-2.5 font-semibold text-rose-600">{formatCurrency(bill.balance_amount)}</td>
                      <td className="px-3 py-2.5"><StatusBadge status={bill.payment_status} /></td>
                      <td className="px-3 py-2.5 text-right">
                        <a
                          href={`/api/bills/${bill.id}/pdf?token=${token}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 p-1 rounded-lg text-slate-500 hover:text-brand-600 transition-colors"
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

        {/* Right Col: Top Products Ordered */}
        <div className="glass-card rounded-2xl p-5 border flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
              Top Products Purchased
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Items most frequently bought by {customer.name}
            </p>

            <div className="space-y-3">
              {topProducts.length === 0 ? (
                <div className="text-center py-8 text-slate-400 text-xs">
                  No product items recorded
                </div>
              ) : (
                topProducts.map((p, idx) => (
                  <div
                    key={idx}
                    className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-6 h-6 rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400 flex items-center justify-center font-bold text-[10px]">
                        #{idx + 1}
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">{p.product_name}</div>
                        <div className="text-[10px] text-slate-400">{p.type || 'Piece'}</div>
                      </div>
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white text-right">
                      {p.total_qty} units
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
