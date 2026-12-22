import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  Search,
  Filter,
  User,
  Clock,
  Globe,
  FileCode,
  CheckCircle,
  XCircle,
  Eye,
  X
} from 'lucide-react';
import DataTable from '../components/DataTable';
import { useToast } from '../context/ToastContext';
import { formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function AuditLogsPage() {
  const toast = useToast();

  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');

  // Selected Log Details Modal
  const [selectedLog, setSelectedLog] = useState(null);

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const params = { limit: 150 };
      if (actionFilter) params.action = actionFilter;
      if (userFilter) params.user = userFilter;

      const res = await api.get('/api/reports/audit-logs', { params });
      setLogs(res.data || []);
    } catch (err) {
      console.error('Failed to load audit logs:', err);
      toast.error('Failed to load security audit logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, [actionFilter, userFilter]);

  const getActionBadge = (action) => {
    if (action?.includes('CANCEL') || action?.includes('DELETE') || action?.includes('FAILED')) {
      return 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 border-rose-200 dark:border-rose-800';
    }
    if (action?.includes('LOGIN') || action?.includes('CREATED')) {
      return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800';
    }
    if (action?.includes('PAYMENT') || action?.includes('RESTORE')) {
      return 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border-amber-200 dark:border-amber-800';
    }
    return 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800';
  };

  const columns = [
    {
      header: 'Timestamp',
      field: 'created_at',
      render: (row) => (
        <span className="text-xs text-slate-500 font-mono">
          {formatDateTime(row.created_at)}
        </span>
      )
    },
    {
      header: 'Operator',
      field: 'username',
      render: (row) => (
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[10px] font-bold">
            {row.username ? row.username[0].toUpperCase() : 'S'}
          </div>
          <span className="font-semibold text-slate-900 dark:text-white">
            {row.username || 'System Daemon'}
          </span>
        </div>
      )
    },
    {
      header: 'Security Action',
      field: 'action',
      render: (row) => (
        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border ${getActionBadge(row.action)}`}>
          {row.action}
        </span>
      )
    },
    {
      header: 'Resource Target',
      field: 'resource_type',
      render: (row) => (
        <span className="text-xs text-slate-600 dark:text-slate-400 capitalize">
          {row.resource_type ? `${row.resource_type} #${row.resource_id || ''}` : '—'}
        </span>
      )
    },
    {
      header: 'IP Address',
      field: 'ip_address',
      render: (row) => (
        <span className="text-xs text-slate-500 font-mono">
          {row.ip_address || '127.0.0.1'}
        </span>
      )
    },
    {
      header: 'Context',
      sortable: false,
      render: (row) => (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setSelectedLog(row);
          }}
          className="p-1 text-slate-400 hover:text-brand-600 transition-colors"
          title="Inspect Payload"
        >
          <Eye className="w-4 h-4" />
        </button>
      )
    }
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Security & Audit Activity Logs
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Immutable log trail of administrative actions, billing modifications, and logins
          </p>
        </div>

        {/* Action filter dropdown */}
        <div className="flex items-center gap-2 self-start sm:self-auto text-xs">
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500 font-semibold"
          >
            <option value="">All Security Actions</option>
            <option value="LOGIN_SUCCESS">Logins (Success)</option>
            <option value="LOGIN_FAILED">Logins (Failed)</option>
            <option value="BILL_CREATED">Bill Invoices Created</option>
            <option value="BILL_PAYMENT_UPDATED">Payment & Balance Adjustments</option>
            <option value="BILL_CANCELLED">Bills Cancelled</option>
            <option value="BACKUP_DRIVE_TRIGGERED">Drive Backups</option>
            <option value="DB_RESTORE_FROM_DRIVE">Database Restores</option>
            <option value="ADMIN_CREATED_USER">Staff Created</option>
          </select>
        </div>
      </div>

      {/* Main Audit Table */}
      <DataTable
        columns={columns}
        data={logs}
        loading={loading}
        searchPlaceholder="Search audit events by operator, action, IP..."
        pageSize={15}
        onRowClick={(row) => setSelectedLog(row)}
      />

      {/* Payload Modal */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-3xl max-w-lg w-full p-6 shadow-dropdown border">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Audit Event Payload
                </h3>
                <p className="text-xs text-slate-400">{formatDateTime(selectedLog.created_at)}</p>
              </div>
              <button
                onClick={() => setSelectedLog(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs mb-6">
              <div className="flex justify-between p-2.5 bg-slate-50 dark:bg-slate-800/40 rounded-xl">
                <span className="text-slate-500 font-medium">Event Action</span>
                <span className="font-bold text-slate-900 dark:text-white">{selectedLog.action}</span>
              </div>
              <div className="flex justify-between p-2.5 bg-slate-50 dark:bg-slate-800/40 rounded-xl">
                <span className="text-slate-500 font-medium">Operator Account</span>
                <span className="font-bold text-slate-900 dark:text-white">{selectedLog.username || 'System'}</span>
              </div>
              <div className="flex justify-between p-2.5 bg-slate-50 dark:bg-slate-800/40 rounded-xl">
                <span className="text-slate-500 font-medium">Client IP Address</span>
                <span className="font-mono text-slate-900 dark:text-white">{selectedLog.ip_address || '127.0.0.1'}</span>
              </div>

              <div>
                <span className="block text-slate-500 font-medium mb-1.5">Context Metadata</span>
                <pre className="p-3 bg-slate-950 text-emerald-400 rounded-xl font-mono text-[11px] overflow-x-auto max-h-48">
                  {JSON.stringify(typeof selectedLog.metadata === 'string' ? JSON.parse(selectedLog.metadata || '{}') : selectedLog.metadata || {}, null, 2)}
                </pre>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => setSelectedLog(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
