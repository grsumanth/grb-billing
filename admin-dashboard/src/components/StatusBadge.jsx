import React from 'react';
import { PAYMENT_STATUS_CONFIG } from '../utils/constants';

export default function StatusBadge({ status }) {
  const normalized = (status || 'unpaid').toLowerCase();
  const config = PAYMENT_STATUS_CONFIG[normalized] || PAYMENT_STATUS_CONFIG.unpaid;

  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${config.bg}`}>
      <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${
        normalized === 'paid' ? 'bg-emerald-500' : normalized === 'partial' ? 'bg-amber-500' : 'bg-rose-500'
      }`} />
      {config.label}
    </span>
  );
}
