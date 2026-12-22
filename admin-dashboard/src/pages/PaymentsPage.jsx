import React, { useState, useEffect } from 'react';
import {
  CreditCard,
  AlertCircle,
  Clock,
  CheckCircle2,
  DollarSign,
  History,
  FileText,
  Search,
  ChevronRight,
  Download,
  X
} from 'lucide-react';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function PaymentsPage() {
  const { token } = useAuth();
  const toast = useToast();

  const [outstandingData, setOutstandingData] = useState({ bills: [], total_outstanding: 0 });
  const [loading, setLoading] = useState(true);

  // History modal
  const [historyBill, setHistoryBill] = useState(null);
  const [balanceHistory, setBalanceHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Settle / Update Balance Modal
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [selectedBillToSettle, setSelectedBillToSettle] = useState(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [settling, setSettling] = useState(false);

  const fetchOutstanding = async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/reports/outstanding');
      setOutstandingData(res.data || { bills: [], total_outstanding: 0 });
    } catch (err) {
      console.error('Failed to load outstanding:', err);
      toast.error('Failed to fetch outstanding payment ledger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOutstanding();
  }, []);

  const handleViewHistory = async (bill, e) => {
    e?.stopPropagation();
    setHistoryBill(bill);
    setHistoryLoading(true);
    try {
      const res = await api.get(`/api/bills/${bill.id}/balance-history`);
      setBalanceHistory(res.data || []);
    } catch (err) {
      toast.error('Failed to fetch balance history');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleOpenSettle = (bill, e) => {
    e?.stopPropagation();
    setSelectedBillToSettle(bill);
    setPaymentAmount(bill.balance_amount || '');
    setPaymentNote('');
    setSettleModalOpen(true);
  };

  const handleApplyPayment = async (e) => {
    e.preventDefault();
    if (!selectedBillToSettle || !paymentAmount) return;

    const payAmt = parseFloat(paymentAmount);
    if (isNaN(payAmt) || payAmt <= 0) {
      toast.error('Please enter a valid positive payment amount.');
      return;
    }

    setSettling(true);
    try {
      const curPaid = parseFloat(selectedBillToSettle.amount_paid) || 0;
      const curBal = parseFloat(selectedBillToSettle.balance_amount) || 0;

      const newPaid = curPaid + payAmt;
      const newBal = Math.max(0, curBal - payAmt);

      await api.put(`/api/bills/${selectedBillToSettle.id}/balance`, {
        amount_paid: newPaid,
        balance_amount: newBal,
        note: paymentNote || `Payment of ₹${payAmt} recorded via Admin Control Panel`
      });

      toast.success(`Payment of ₹${payAmt} applied to Bill #${selectedBillToSettle.id}`);
      setSettleModalOpen(false);
      setSelectedBillToSettle(null);
      fetchOutstanding();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to update payment.';
      toast.error(msg);
    } finally {
      setSettling(false);
    }
  };

  const columns = [
    {
      header: 'Bill ID',
      field: 'id',
      render: (row) => <span className="font-bold text-slate-900 dark:text-white">#{row.id}</span>
    },
    {
      header: 'Customer',
      field: 'customer_name',
      render: (row) => <div className="font-bold text-slate-900 dark:text-white">{row.customer_name}</div>
    },
    {
      header: 'Bill Date',
      field: 'created_at',
      render: (row) => <span className="text-xs text-slate-500">{formatDateTime(row.created_at)}</span>
    },
    {
      header: 'Grand Total',
      field: 'total',
      render: (row) => formatCurrency(row.total)
    },
    {
      header: 'Paid',
      field: 'amount_paid',
      render: (row) => <span className="font-semibold text-emerald-600 dark:text-emerald-400">{formatCurrency(row.amount_paid)}</span>
    },
    {
      header: 'Remaining Balance',
      field: 'balance_amount',
      render: (row) => (
        <span className="font-extrabold text-rose-600 dark:text-rose-400">
          {formatCurrency(row.balance_amount)}
        </span>
      )
    },
    {
      header: 'Status',
      field: 'payment_status',
      render: (row) => <StatusBadge status={row.payment_status} />
    },
    {
      header: 'Actions',
      sortable: false,
      render: (row) => (
        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={(e) => handleOpenSettle(row, e)}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60 transition-colors"
          >
            Settle
          </button>
          <button
            onClick={(e) => handleViewHistory(row, e)}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
            title="Balance Change History"
          >
            <History className="w-4 h-4" />
          </button>
          <a
            href={`/api/bills/${row.id}/pdf?token=${token}`}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1 rounded-lg text-slate-400 hover:text-brand-600 transition-colors"
            title="Download PDF"
          >
            <Download className="w-4 h-4" />
          </a>
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
          Outstanding Debt & Payment Tracking
        </h2>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          Monitor unpaid invoices, collect pending dues, and review payment history audit trails
        </p>
      </div>

      {/* Debt Summary Banner */}
      <div className="glass-card rounded-3xl p-6 border border-rose-200/80 dark:border-rose-900/50 bg-gradient-to-r from-rose-50/50 via-white/50 to-amber-50/50 dark:from-rose-950/20 dark:via-slate-900/50 dark:to-amber-950/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-600 text-white flex items-center justify-center font-bold text-xl shrink-0 shadow-lg shadow-rose-600/20">
              <CreditCard className="w-6 h-6" />
            </div>
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                Total Unpaid Market Debt
              </span>
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
                {formatCurrency(outstandingData.total_outstanding || 0)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="p-3 bg-white/80 dark:bg-slate-800/80 rounded-2xl border text-xs">
              <span className="text-slate-400 block font-medium">Unsettled Bills</span>
              <span className="font-extrabold text-slate-900 dark:text-white text-base">
                {outstandingData.bills?.length || 0}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Outstanding Ledger Table */}
      <DataTable
        columns={columns}
        data={outstandingData.bills || []}
        loading={loading}
        searchPlaceholder="Search customer, bill ID..."
        searchKey="customer_name"
        pageSize={12}
      />

      {/* Balance History Modal */}
      {historyBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-3xl max-w-lg w-full p-6 shadow-dropdown border max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
                  <History className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Balance History — Bill #{historyBill.id}
                  </h3>
                  <p className="text-xs text-slate-400">{historyBill.customer_name}</p>
                </div>
              </div>
              <button
                onClick={() => setHistoryBill(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {historyLoading ? (
              <div className="py-12 text-center text-xs text-slate-400 animate-pulse">Loading audit history...</div>
            ) : balanceHistory.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">No balance adjustments logged for this bill.</div>
            ) : (
              <div className="space-y-3">
                {balanceHistory.map((item, idx) => (
                  <div key={idx} className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl text-xs space-y-1">
                    <div className="flex items-center justify-between font-semibold">
                      <span className="text-slate-900 dark:text-white">
                        Balance changed from {formatCurrency(item.old_balance)} → {formatCurrency(item.new_balance)}
                      </span>
                      <span className="text-[10px] text-slate-400">{formatDateTime(item.changed_at)}</span>
                    </div>
                    {item.note && (
                      <p className="text-slate-500 italic text-[11px]">"{item.note}"</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-4 mt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                onClick={() => setHistoryBill(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settle Payment Modal */}
      {settleModalOpen && selectedBillToSettle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-3xl max-w-md w-full p-6 shadow-dropdown border">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Record Debt Payment
                </h3>
                <p className="text-xs text-slate-400">
                  Bill #{selectedBillToSettle.id} ({selectedBillToSettle.customer_name})
                </p>
              </div>
              <button
                onClick={() => setSettleModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleApplyPayment} className="space-y-3 text-xs">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl space-y-1">
                <div className="flex justify-between text-slate-500">
                  <span>Current Outstanding</span>
                  <span className="font-bold text-rose-600">{formatCurrency(selectedBillToSettle.balance_amount)}</span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>Already Paid</span>
                  <span className="font-bold text-emerald-600">{formatCurrency(selectedBillToSettle.amount_paid)}</span>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Payment Amount to Collect (₹ INR) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  max={selectedBillToSettle.balance_amount}
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Payment Note (Optional)
                </label>
                <input
                  type="text"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  placeholder="e.g. Received via UPI / Cash"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setSettleModalOpen(false)}
                  disabled={settling}
                  className="px-4 py-2 rounded-xl font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={settling}
                  className="px-4 py-2 rounded-xl font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors"
                >
                  {settling ? 'Recording...' : 'Apply Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
