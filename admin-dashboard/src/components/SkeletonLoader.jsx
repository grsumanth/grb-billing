import React from 'react';

export function TableSkeleton({ rows = 5, cols = 6 }) {
  return (
    <div className="w-full animate-pulse">
      <div className="h-10 bg-slate-100 dark:bg-slate-800/80 rounded-xl mb-3"></div>
      <div className="space-y-2">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="h-14 bg-slate-100/60 dark:bg-slate-800/40 rounded-xl flex items-center px-4 gap-4">
            {Array.from({ length: cols }).map((_, c) => (
              <div key={c} className="h-4 bg-slate-200 dark:bg-slate-700/60 rounded flex-1"></div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardSkeleton() {
  return (
    <div className="glass-card rounded-2xl p-5 border animate-pulse">
      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-28 mb-3"></div>
      <div className="h-8 bg-slate-200 dark:bg-slate-800 rounded w-36 mb-2"></div>
      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-20"></div>
    </div>
  );
}

export function ChartSkeleton() {
  return (
    <div className="glass-card rounded-2xl p-6 border animate-pulse">
      <div className="flex justify-between items-center mb-6">
        <div className="h-5 bg-slate-200 dark:bg-slate-800 rounded w-40"></div>
        <div className="h-8 bg-slate-200 dark:bg-slate-800 rounded w-48"></div>
      </div>
      <div className="h-72 bg-slate-100 dark:bg-slate-800/50 rounded-xl flex items-end p-4 gap-3">
        {Array.from({ length: 12 }).map((_, i) => (
          <div
            key={i}
            className="flex-1 bg-slate-200 dark:bg-slate-700/50 rounded-t"
            style={{ height: `${20 + (i * 7) % 70}%` }}
          ></div>
        ))}
      </div>
    </div>
  );
}
