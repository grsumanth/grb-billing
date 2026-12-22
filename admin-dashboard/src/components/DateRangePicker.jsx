import React, { useState, useRef, useEffect } from 'react';
import { Calendar, ChevronDown, Check } from 'lucide-react';
import { useDateFilter } from '../context/DateFilterContext';
import { DATE_RANGES } from '../utils/constants';

export default function DateRangePicker() {
  const {
    range,
    setRange,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    getRangeLabel
  } = useDateFilter();

  const [isOpen, setIsOpen] = useState(false);
  const [customStart, setCustomStart] = useState(startDate || new Date().toISOString().split('T')[0]);
  const [customEnd, setCustomEnd] = useState(endDate || new Date().toISOString().split('T')[0]);
  const dropdownRef = useRef(null);

  // Close on click outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectPreset = (presetId) => {
    setRange(presetId);
    if (presetId !== 'custom') {
      setIsOpen(false);
    }
  };

  const handleApplyCustom = (e) => {
    e.preventDefault();
    if (customStart && customEnd) {
      setStartDate(customStart);
      setEndDate(customEnd);
      setRange('custom');
      setIsOpen(false);
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold glass-card hover:bg-slate-100 dark:hover:bg-slate-800 transition-all border shadow-sm text-slate-800 dark:text-slate-200"
      >
        <Calendar className="w-4 h-4 text-brand-500" />
        <span className="font-medium">{getRangeLabel()}</span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-72 p-2 rounded-2xl glass-card shadow-dropdown border border-slate-200 dark:border-slate-800 z-50 animate-in fade-in zoom-in-95 duration-150">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 px-3 py-1.5">
            Select Date Range
          </div>

          <div className="space-y-0.5 mb-2">
            {DATE_RANGES.map(preset => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                  range === preset.id
                    ? 'bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 font-semibold'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                }`}
              >
                <span>{preset.label}</span>
                {range === preset.id && <Check className="w-3.5 h-3.5" />}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <form onSubmit={handleApplyCustom} className="p-2 border-t border-slate-200 dark:border-slate-800 space-y-2 mt-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border bg-white dark:bg-slate-900 dark:border-slate-700 text-slate-900 dark:text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border bg-white dark:bg-slate-900 dark:border-slate-700 text-slate-900 dark:text-white"
                  required
                />
              </div>
              <button
                type="submit"
                className="w-full py-1.5 px-3 rounded-lg text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors"
              >
                Apply Range
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
