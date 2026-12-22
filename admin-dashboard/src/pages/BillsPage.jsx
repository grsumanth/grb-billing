import React, { useState, useEffect } from 'react';
import {
  Download,
  Eye,
  Trash2,
  Printer,
  FileText,
  Search,
  Filter,
  CheckCircle2,
  X,
  Calendar,
  AlertTriangle
} from 'lucide-react';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import ConfirmDialog from '../components/ConfirmDialog';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function BillsPage() {
  const { token, user } = useAuth();
  const toast = useToast();

  const [bills, setBills] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all'); // all | paid | partial | unpaid

  // Selected bill for view details modal
  const [selectedBill, setSelectedBill] = useState(null);
  const [billDetailsLoading, setBillDetailsLoading] = useState(false);

  // Soft cancel dialog state
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [billToCancel, setBillToCancel] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const fetchBills = async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/bills');
      setBills(res.data || []);
    } catch (err) {
      console.error('Failed to fetch bills:', err);
      toast.error('Failed to fetch bills ledger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBills();
  }, []);

  const handleViewBill = async (billId) => {
    setBillDetailsLoading(true);
    try {
      const res = await api.get(`/api/bills/${billId}`);
      setSelectedBill(res.data);
    } catch (err) {
      toast.error('Failed to load bill details');
    } finally {
      setBillDetailsLoading(false);
    }
  };

  const handleCancelBill = async () => {
    if (!billToCancel) return;
    setCancelling(true);
    try {
      await api.delete(`/api/bills/${billToCancel.id}`, {
        data: { reason: cancelReason || 'Cancelled by administrator' }
      });
      toast.success(`Bill #${billToCancel.id} cancelled successfully.`);
      setCancelModalOpen(false);
      setBillToCancel(null);
      setCancelReason('');
      fetchBills();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to cancel bill';
      toast.error(msg);
    } finally {
      setCancelling(false);
    }
  };

  const filteredBills = bills.filter(b => {
    if (statusFilter === 'all') return true;
    return (b.payment_status || 'unpaid').toLowerCase() === statusFilter;
  });

  const columns = [
    {
      header: 'Bill ID',
      field: 'id',
      render: (row) => (
        <span className="font-bold text-slate-900 dark:text-white">
          #{row.id}
        </span>
      )
    },
    {
      header: 'Date & Time',
      field: 'created_at',
      render: (row) => (
        <span className="text-xs text-slate-600 dark:text-slate-400">
          {formatDateTime(row.created_at)}
        </span>
      )
    },
    {
      header: 'Customer',
      field: 'customer_name',
      render: (row) => (
        <div>
          <div className="font-semibold text-slate-900 dark:text-white">{row.customer_name}</div>
          {row.customer_phone && (
            <div className="text-[11px] text-slate-400">{row.customer_phone}</div>
          )}
        </div>
      )
    },
    {
      header: 'Subtotal',
      field: 'subtotal',
      render: (row) => formatCurrency(row.subtotal)
    },
    {
      header: 'GST',
      field: 'gst_amount',
      render: (row) => (
        <span className="text-xs text-slate-500">
          {formatCurrency(row.gst_amount)} ({row.gst_percent || 0}%)
        </span>
      )
    },
    {
      header: 'Grand Total',
      field: 'total',
      render: (row) => (
        <span className="font-bold text-slate-900 dark:text-white">
          {formatCurrency(row.total)}
        </span>
      )
    },
    {
      header: 'Paid',
      field: 'amount_paid',
      render: (row) => (
        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
          {formatCurrency(row.amount_paid)}
        </span>
      )
    },
    {
      header: 'Balance',
      field: 'balance_amount',
      render: (row) => (
        <span className={`font-semibold ${parseFloat(row.balance_amount) > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'}`}>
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
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => handleViewBill(row.id)}
            className="p-1.5 rounded-lg text-slate-500 hover:text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-950/50 transition-colors"
            title="View Details"
          >
            <Eye className="w-4 h-4" />
          </button>
          <a
            href={`/api/bills/${row.id}/pdf?token=${token}`}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition-colors"
            title="Download PDF"
          >
            <Download className="w-4 h-4" />
          </a>
          <button
            onClick={() => {
              setBillToCancel(row);
              setCancelModalOpen(true);
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
            title="Cancel Bill"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Billing & Invoices Ledger
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Audit and inspect all transactional sales and customer receipts
          </p>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl self-start sm:self-auto">
          {['all', 'paid', 'partial', 'unpaid'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-all ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {st === 'all' ? 'All Invoices' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Main Ledger Table */}
      <DataTable
        columns={columns}
        data={filteredBills}
        loading={loading}
        searchPlaceholder="Search by customer name, bill ID, phone..."
        searchKey="customer_name"
        pageSize={12}
        onRowClick={(row) => handleViewBill(row.id)}
      />

      {/* Bill Details Modal */}
      {selectedBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-3xl max-w-2xl w-full p-6 shadow-dropdown border max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Bill Invoice #{selectedBill.id}
                  </h3>
                  <div className="text-xs text-slate-400">
                    Created on {formatDateTime(selectedBill.created_at)}
                  </div>
                </div>
              </div>

              <button
                onClick={() => setSelectedBill(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Customer & Status Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-slate-50 dark:bg-slate-800/40 rounded-2xl mb-4 text-xs">
              <div>
                <span className="text-slate-400 block font-medium">Customer</span>
                <span className="font-bold text-slate-900 dark:text-white text-sm">{selectedBill.customer_name}</span>
              </div>
              <div>
                <span className="text-slate-400 block font-medium">Phone Number</span>
                <span className="font-semibold text-slate-700 dark:text-slate-300">{selectedBill.customer_phone || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 block font-medium">Payment Status</span>
                <div className="mt-0.5"><StatusBadge status={selectedBill.payment_status} /></div>
              </div>
              <div>
                <span className="text-slate-400 block font-medium">Backup Status</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{selectedBill.backup_status || 'Saved'}</span>
              </div>
            </div>

            {/* Itemized Table */}
            <div className="mb-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Item Breakdown</h4>
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100/60 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">Unit</th>
                      <th className="px-3 py-2 text-center">Qty</th>
                      <th className="px-3 py-2 text-right">Price</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                    {selectedBill.items?.map((item, idx) => (
                      <tr key={idx} className="table-row-hover">
                        <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200">{item.product_name}</td>
                        <td className="px-3 py-2 text-slate-500">{item.type}</td>
                        <td className="px-3 py-2 text-center font-bold">{item.quantity}</td>
                        <td className="px-3 py-2 text-right">{formatCurrency(item.price)}</td>
                        <td className="px-3 py-2 text-right font-bold">{formatCurrency(item.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Financial Totals */}
            <div className="p-4 bg-slate-50 dark:bg-slate-800/40 rounded-2xl space-y-1.5 text-xs mb-6">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Subtotal</span>
                <span>{formatCurrency(selectedBill.subtotal)}</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>GST ({selectedBill.gst_percent || 0}%)</span>
                <span>{formatCurrency(selectedBill.gst_amount)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
                <span>Grand Total</span>
                <span>{formatCurrency(selectedBill.total)}</span>
              </div>
              <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold pt-1">
                <span>Amount Paid</span>
                <span>{formatCurrency(selectedBill.amount_paid)}</span>
              </div>
              <div className="flex justify-between text-rose-600 dark:text-rose-400 font-bold">
                <span>Remaining Balance</span>
                <span>{formatCurrency(selectedBill.balance_amount)}</span>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3">
              <a
                href={`/api/bills/${selectedBill.id}/pdf?token=${token}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF Receipt</span>
              </a>
              <button
                onClick={() => setSelectedBill(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Soft Cancel Confirmation Modal */}
      {cancelModalOpen && billToCancel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-2xl max-w-md w-full p-6 shadow-dropdown border">
            <div className="flex items-center gap-3 mb-3 text-rose-600">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Soft-Cancel Bill #{billToCancel.id}?
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-4 leading-relaxed">
              This invoice will be marked as cancelled in the ledger. The record will be permanently retained for security audit logs.
            </p>
            <div className="mb-4">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Reason for cancellation
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Customer return, wrong billing item..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => {
                  setCancelModalOpen(false);
                  setBillToCancel(null);
                }}
                disabled={cancelling}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
              >
                Keep Bill
              </button>
              <button
                onClick={handleCancelBill}
                disabled={cancelling}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white"
              >
                {cancelling ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
