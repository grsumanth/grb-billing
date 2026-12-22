import React from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { formatPercentage } from '../utils/formatters';

export default function KPICard({
  title,
  value,
  previousValue,
  changePct,
  icon: Icon,
  color = 'brand',
  subtitle,
  loading = false,
  inverse = false // If true, positive % is considered red/bad (like debt increase)
}) {
  if (loading) {
    return (
      <div className="glass-card rounded-2xl p-5 border animate-pulse">
        <div className="flex items-center justify-between mb-3">
          <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-28"></div>
          <div className="w-10 h-10 bg-slate-200 dark:bg-slate-800 rounded-xl"></div>
        </div>
        <div className="h-8 bg-slate-200 dark:bg-slate-800 rounded w-36 mb-2"></div>
        <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-20"></div>
      </div>
    );
  }

  const hasChange = changePct !== undefined && changePct !== null;
  const isPositive = Number(changePct) > 0;
  const isNeutral = Number(changePct) === 0;

  // Good vs bad trend color
  const isGood = inverse ? !isPositive : isPositive;
  const trendColor = isNeutral
    ? 'text-slate-500 bg-slate-100 dark:bg-slate-800'
    : isGood
    ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50'
    : 'text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50';

  const iconColors = {
    brand: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400',
    emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
    amber: 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
    rose: 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400',
    cyan: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400',
    purple: 'bg-purple-50 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400',
  };

  return (
    <div className="glass-card rounded-2xl p-5 transition-all duration-200 hover:shadow-card-hover group">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {title}
        </span>
        {Icon && (
          <div className={`p-2.5 rounded-xl transition-transform group-hover:scale-110 duration-200 ${iconColors[color] || iconColors.brand}`}>
            <Icon className="w-5 h-5" />
          </div>
        )}
      </div>

      <div className="flex items-baseline justify-between gap-2">
        <div className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          {value}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2 text-xs flex-wrap">
        {hasChange && (
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${trendColor}`}>
            {isNeutral ? (
              <Minus className="w-3 h-3" />
            ) : isPositive ? (
              <TrendingUp className="w-3 h-3" />
            ) : (
              <TrendingDown className="w-3 h-3" />
            )}
            {formatPercentage(changePct)}
          </span>
        )}
        <span className="text-slate-500 dark:text-slate-400 truncate">
          {subtitle || 'vs previous period'}
        </span>
      </div>
    </div>
  );
}
