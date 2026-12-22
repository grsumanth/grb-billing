import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { DateFilterProvider } from './context/DateFilterContext';
import { ToastProvider } from './context/ToastContext';

// Layout (eagerly loaded — always visible)
import AdminLayout from './layouts/AdminLayout';

// Login page (eagerly loaded — entry point for unauthenticated users)
import LoginPage from './pages/LoginPage';

// All other pages are lazy-loaded for code-splitting
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const BillsPage = lazy(() => import('./pages/BillsPage'));
const CustomersPage = lazy(() => import('./pages/CustomersPage'));
const CustomerDetailPage = lazy(() => import('./pages/CustomerDetailPage'));
const ProductsPage = lazy(() => import('./pages/ProductsPage'));
const SalesAnalyticsPage = lazy(() => import('./pages/SalesAnalyticsPage'));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const GalleryPage = lazy(() => import('./pages/GalleryPage'));
const BackupsPage = lazy(() => import('./pages/BackupsPage'));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage'));
const SystemHealthPage = lazy(() => import('./pages/SystemHealthPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-[50vh]">
      <div className="flex flex-col items-center gap-3">
        <div className="w-8 h-8 border-3 border-brand-500 border-t-transparent rounded-full animate-spin"></div>
        <span className="text-xs font-semibold tracking-wider text-slate-400">Loading page...</span>
      </div>
    </div>
  );
}

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-900 text-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-brand-500 border-t-transparent rounded-full animate-spin"></div>
          <span className="text-xs font-semibold tracking-wider text-slate-400">Verifying Admin Session...</span>
        </div>
      </div>
    );
  }

  if (!user || user.role !== 'admin') {
    return <Navigate to="/login" replace />;
  }

  return children;
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <DateFilterProvider>
            <BrowserRouter>
              <Suspense fallback={<PageLoader />}>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />

                  <Route
                    path="/"
                    element={
                      <ProtectedRoute>
                        <AdminLayout />
                      </ProtectedRoute>
                    }
                  >
                    <Route index element={<DashboardPage />} />
                    <Route path="bills" element={<BillsPage />} />
                    <Route path="customers" element={<CustomersPage />} />
                    <Route path="customers/:id" element={<CustomerDetailPage />} />
                    <Route path="products" element={<ProductsPage />} />
                    <Route path="analytics" element={<SalesAnalyticsPage />} />
                    <Route path="payments" element={<PaymentsPage />} />
                    <Route path="reports" element={<ReportsPage />} />
                    <Route path="gallery" element={<GalleryPage />} />
                    <Route path="backups" element={<BackupsPage />} />
                    <Route path="audit-logs" element={<AuditLogsPage />} />
                    <Route path="health" element={<SystemHealthPage />} />
                    <Route path="settings" element={<SettingsPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Route>
                </Routes>
              </Suspense>
            </BrowserRouter>
          </DateFilterProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
