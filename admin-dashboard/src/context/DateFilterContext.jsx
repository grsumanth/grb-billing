import React, { createContext, useContext, useState } from 'react';

const DateFilterContext = createContext(null);

export function DateFilterProvider({ children }) {
  const [range, setRange] = useState('today');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const getDateParams = () => {
    const params = { range };
    if (range === 'custom' && startDate && endDate) {
      params.start_date = startDate;
      params.end_date = endDate;
    }
    return params;
  };

  const getRangeLabel = () => {
    const map = {
      today: 'Today',
      yesterday: 'Yesterday',
      '7d': 'Last 7 Days',
      '30d': 'Last 30 Days',
      this_month: 'This Month',
      last_month: 'Last Month',
      custom: startDate && endDate ? `${startDate} to ${endDate}` : 'Custom Range'
    };
    return map[range] || 'Today';
  };

  return (
    <DateFilterContext.Provider value={{
      range,
      setRange,
      startDate,
      setStartDate,
      endDate,
      setEndDate,
      getDateParams,
      getRangeLabel
    }}>
      {children}
    </DateFilterContext.Provider>
  );
}

export function useDateFilter() {
  const context = useContext(DateFilterContext);
  if (!context) {
    throw new Error('useDateFilter must be used within a DateFilterProvider');
  }
  return context;
}
