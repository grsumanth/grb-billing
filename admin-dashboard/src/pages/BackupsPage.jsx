import React, { useState, useEffect } from 'react';
import {
  DatabaseBackup,
  RefreshCw,
  Download,
  Upload,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  FileJson,
  ShieldCheck
} from 'lucide-react';
import ConfirmDialog from '../components/ConfirmDialog';
import { useToast } from '../context/ToastContext';
import { formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function BackupsPage() {
  const toast = useToast();

  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [gdriveFiles, setGdriveFiles] = useState([]);
  const [filesLoading, setFilesLoading] = useState(false);

  // Restore Modal State
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreFileId, setRestoreFileId] = useState(null);
  const [restoring, setRestoring] = useState(false);

  const fetchBackupStatus = async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/reports/backup-drive-status');
      setStatus(res.data);
    } catch (err) {
      console.error('Failed to load backup status:', err);
      toast.error('Failed to load backup status');
    } finally {
      setLoading(false);
    }
  };

  const fetchGdriveFiles = async () => {
    setFilesLoading(true);
    try {
      const res = await api.get('/api/reports/backup-drive-list');
      setGdriveFiles(res.data || []);
    } catch (err) {
      // If GDrive is not configured or fails, keep empty
      setGdriveFiles([]);
    } finally {
      setFilesLoading(false);
    }
  };

  useEffect(() => {
    fetchBackupStatus();
    fetchGdriveFiles();
  }, []);

  const handleManualBackup = async () => {
    setTriggering(true);
    try {
      const res = await api.post('/api/reports/backup-drive');
      toast.success(res.data?.message || 'Cloud backup process completed successfully.');
      fetchBackupStatus();
      fetchGdriveFiles();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to trigger cloud backup.';
      toast.error(msg);
    } finally {
      setTriggering(false);
    }
  };

  const handleExportJSON = async () => {
    try {
      const res = await api.get('/api/reports/backup-export');
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(res.data, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', dataStr);
      downloadAnchor.setAttribute('download', `GRB_Backup_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      toast.success('Database backup JSON exported successfully.');
    } catch (err) {
      toast.error('Failed to export database backup.');
    }
  };

  const handleRestoreFromDrive = async () => {
    if (!restoreFileId) return;
    setRestoring(true);
    try {
      await api.post('/api/reports/backup-drive-restore', {
        file_id: restoreFileId,
        confirm: true
      });
      toast.success('Database restored successfully from Google Drive backup.');
      setRestoreModalOpen(false);
      setRestoreFileId(null);
      fetchBackupStatus();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to restore database.';
      toast.error(msg);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
          Cloud Backup & Disaster Recovery Center
        </h2>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          Automated off-site replication to Google Drive and instant database snapshots
        </p>
      </div>

      {/* Cloud Status Card */}
      <div className="glass-card rounded-3xl p-6 border">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className={`w-14 h-14 rounded-2xl flex items-center justify-center font-bold text-xl shrink-0 shadow-lg ${
              status?.configured
                ? 'bg-emerald-600 text-white shadow-emerald-600/20'
                : 'bg-amber-600 text-white shadow-amber-600/20'
            }`}>
              <DatabaseBackup className="w-7 h-7" />
            </div>

            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Google Drive Cloud Replication
                </span>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  status?.configured
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-300 dark:border-amber-800'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${status?.configured ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                  {status?.configured ? 'Connected & Active' : 'OAuth Credentials Required'}
                </span>
              </div>

              <div className="text-lg font-bold text-slate-900 dark:text-white mt-1">
                {status?.configured
                  ? 'Automated background worker syncing paid receipts'
                  : 'Local server storage active, Cloud mirror idle'}
              </div>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleManualBackup}
              disabled={triggering || !status?.configured}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-all shadow-sm disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${triggering ? 'animate-spin' : ''}`} />
              <span>{triggering ? 'Syncing Drive...' : 'Run Backup Now'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportJSON}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-all shadow-sm"
            >
              <Download className="w-4 h-4" />
              <span>Export Full JSON</span>
            </button>
          </div>
        </div>

        {/* Status Metrics Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-2xl">
            <span className="text-slate-400 block font-medium">Total Invoices</span>
            <span className="text-base font-extrabold text-slate-900 dark:text-white">{status?.total_bills || 0}</span>
          </div>
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-2xl text-emerald-700 dark:text-emerald-400">
            <span className="block font-medium">Cloud Mirrored</span>
            <span className="text-base font-extrabold">{status?.backed_up || 0}</span>
          </div>
          <div className="p-3 bg-amber-50 dark:bg-amber-950/40 rounded-2xl text-amber-700 dark:text-amber-400">
            <span className="block font-medium">Waiting for Full Payment</span>
            <span className="text-base font-extrabold">{status?.waiting_payment || 0}</span>
          </div>
          <div className="p-3 bg-rose-50 dark:bg-rose-950/40 rounded-2xl text-rose-700 dark:text-rose-400">
            <span className="block font-medium">Failed / Retry Pending</span>
            <span className="text-base font-extrabold">{status?.failed || 0}</span>
          </div>
        </div>
      </div>

      {/* Cloud Restore Points */}
      <div className="glass-card rounded-2xl p-6 border">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
          Google Drive Restore Points & Full Snapshots
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          Select a previous database archive to rollback or recover data
        </p>

        {filesLoading ? (
          <div className="py-8 text-center text-xs text-slate-400 animate-pulse">Loading drive restore archives...</div>
        ) : gdriveFiles.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            No cloud snapshots found on Google Drive yet. Click "Run Backup Now" to create your first snapshot.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden text-xs">
            {gdriveFiles.map(file => (
              <div key={file.id} className="p-3 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <div className="flex items-center gap-3">
                  <FileJson className="w-5 h-5 text-indigo-500" />
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">{file.name}</div>
                    <div className="text-[10px] text-slate-400">Created: {formatDateTime(file.createdTime)}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setRestoreFileId(file.id);
                    setRestoreModalOpen(true);
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 hover:bg-rose-100 transition-colors"
                >
                  Restore From This Snapshot
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Restore Confirmation Dialog */}
      <ConfirmDialog
        isOpen={restoreModalOpen}
        title="Restore Database from Google Drive?"
        message="WARNING: This operation will overwrite all existing customer and billing data with the selected snapshot. An automatic safety backup will be created before the restore executes."
        confirmLabel="Proceed with Restore"
        confirmVariant="danger"
        loading={restoring}
        onConfirm={handleRestoreFromDrive}
        onCancel={() => {
          setRestoreModalOpen(false);
          setRestoreFileId(null);
        }}
      />
    </div>
  );
}
