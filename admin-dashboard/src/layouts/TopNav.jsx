import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Sun,
  Moon,
  Menu,
  ShieldCheck,
  Bell,
  RefreshCw,
  Receipt
} from 'lucide-react';
import DateRangePicker from '../components/DateRangePicker';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';

export default function TopNav({ onMenuToggle }) {
  const location = useLocation();
  const { isDark, toggleTheme } = useTheme();
  const { user } = useAuth();
  const [backupStatus, setBackupStatus] = useState(null);

  useEffect(() => {
    async function checkBackup() {
      try {
        const res = await api.get('/api/reports/backup-drive-status');
        setBackupStatus(res.data);
      } catch (err) {
        setBackupStatus({ configured: false });
      }
    }
    checkBackup();
    const interval = setInterval(checkBackup, 60000); // every 1 min
    return () => clearInterval(interval);
  }, []);

  const getPageTitle = (pathname) => {
    const titles = {
      '/': 'Executive Overview',
      '/bills': 'Bills & Invoices Ledger',
      '/customers': 'Customer Management & Credit',
      '/products': 'Product Catalog & Pricing',
      '/analytics': 'Sales & Revenue Analytics',
      '/payments': 'Outstanding Debt & Collections',
      '/reports': 'Financial & Business Reports',
      '/gallery': 'Product Image Gallery',
      '/backups': 'Cloud Backup & Disaster Recovery',
      '/audit-logs': 'Security Audit & Event Logs',
      '/health': 'System Health & Infrastructure',
      '/settings': 'Store & Admin Settings',
    };
    if (pathname.startsWith('/customers/')) return 'Customer Transaction History';
    return titles[pathname] || 'Owner Control Center';
  };

  return (
    <header className="h-16 glass-card sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800/80 px-4 sm:px-6 flex items-center justify-between gap-4">
      {/* Left: Mobile Menu + Page Title */}
      <div className="flex items-center gap-3">
        <button
          onClick={onMenuToggle}
          className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex flex-col">
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
            {getPageTitle(location.pathname)}
          </h1>
        </div>
      </div>

      {/* Right Controls: Date Filter + Backup Status + Theme Toggle */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Global Date Filter */}
        <DateRangePicker />

        {/* Cloud Backup Status Indicator */}
        <div
          className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border ${
            backupStatus?.configured
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800'
          }`}
          title={backupStatus?.configured ? 'Google Drive Cloud Sync is Active' : 'Google Drive client not configured'}
        >
          <span className={`w-2 h-2 rounded-full ${backupStatus?.configured ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
          <span className="hidden xl:inline">{backupStatus?.configured ? 'Drive Backup Active' : 'Backup Offline'}</span>
        </div>

        {/* Dark/Light Mode Switcher */}
        <button
          type="button"
          onClick={toggleTheme}
          className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors border border-slate-200 dark:border-slate-800"
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        >
          {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
        </button>

        {/* Staff POS Shortcut button for quick access */}
        <a
          href="/dashboard.html"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-all shadow-sm"
        >
          <Receipt className="w-3.5 h-3.5" />
          <span>New Bill</span>
        </a>
      </div>
    </header>
  );
}
