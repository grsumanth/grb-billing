import React, { useState, useEffect } from 'react';
import {
  Settings,
  User,
  Lock,
  Users,
  UserPlus,
  Shield,
  Key,
  Trash2,
  CheckCircle,
  AlertCircle,
  Save,
  X,
  Laptop,
  LogOut,
  RefreshCw,
  Power
} from 'lucide-react';
import DataTable from '../components/DataTable';
import ConfirmDialog from '../components/ConfirmDialog';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function SettingsPage() {
  const { user, updateUser } = useAuth();
  const toast = useToast();

  // Profile Form State
  const [profileName, setProfileName] = useState(user?.name || '');
  const [profilePhone, setProfilePhone] = useState(user?.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Security PIN Form State
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  // Staff Users State
  const [staffUsers, setStaffUsers] = useState([]);
  const [staffLoading, setStaffLoading] = useState(true);

  // Staff Sessions State (Module 7: Session Management UI)
  const [staffSessions, setStaffSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionToRevoke, setSessionToRevoke] = useState(null);
  const [revokingSession, setRevokingSession] = useState(false);
  const [userToRevokeAllSessions, setUserToRevokeAllSessions] = useState(null);
  const [revokingAllSessions, setRevokingAllSessions] = useState(false);

  // Add Staff Modal
  const [addStaffOpen, setAddStaffOpen] = useState(false);
  const [staffForm, setStaffForm] = useState({ name: '', username: '', pin: '', role: 'user', phone: '' });
  const [addingStaff, setAddingStaff] = useState(false);

  // Reset PIN Modal
  const [resetPinModalOpen, setResetPinModalOpen] = useState(false);
  const [targetStaffForReset, setTargetStaffForReset] = useState(null);
  const [adminAssignedPin, setAdminAssignedPin] = useState('');
  const [resettingPin, setResettingPin] = useState(false);

  // Delete User Modal
  const [deleteUserModalOpen, setDeleteUserModalOpen] = useState(false);
  const [userToDelete, setUserToDelete] = useState(null);
  const [deletingUser, setDeletingUser] = useState(false);

  const fetchStaffUsers = async () => {
    setStaffLoading(true);
    try {
      const res = await api.get('/api/v1/admin/users').catch(() => api.get('/api/auth/users'));
      setStaffUsers(res.data?.data || res.data || []);
    } catch (err) {
      console.error('Failed to load staff accounts:', err);
    } finally {
      setStaffLoading(false);
    }
  };

  const fetchStaffSessions = async () => {
    setSessionsLoading(true);
    try {
      const res = await api.get('/api/v1/admin/staff-sessions');
      setStaffSessions(res.data?.data || res.data || []);
    } catch (err) {
      console.error('Failed to load active sessions:', err);
    } finally {
      setSessionsLoading(false);
    }
  };

  useEffect(() => {
    fetchStaffUsers();
    fetchStaffSessions();
  }, []);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!profileName.trim()) {
      toast.error('Name cannot be empty.');
      return;
    }

    setSavingProfile(true);
    try {
      const res = await api.put('/api/profile', {
        name: profileName.trim(),
        phone: profilePhone.trim() || null
      });
      updateUser(res.data);
      toast.success('Profile details updated successfully.');
    } catch (err) {
      toast.error('Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUpdatePin = async (e) => {
    e.preventDefault();
    if (!currentPin || !newPin) {
      toast.error('Please enter both current PIN and new PIN.');
      return;
    }
    if (newPin !== confirmPin) {
      toast.error('New PIN confirmation does not match.');
      return;
    }
    if (!/^\d{4,8}$/.test(newPin)) {
      toast.error('Security PIN must be between 4 and 8 digits.');
      return;
    }

    setSavingPin(true);
    try {
      await api.put('/api/profile/password', {
        currentPin,
        newPin
      });
      toast.success('Security PIN updated successfully.');
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to update PIN.';
      toast.error(msg);
    } finally {
      setSavingPin(false);
    }
  };

  const handleAddStaff = async (e) => {
    e.preventDefault();
    if (!staffForm.name || !staffForm.username || !staffForm.pin) {
      toast.error('Name, username, and PIN are required.');
      return;
    }

    setAddingStaff(true);
    try {
      await api.post('/api/auth/users', staffForm);
      toast.success(`Staff account for "${staffForm.name}" created.`);
      setAddStaffOpen(false);
      setStaffForm({ name: '', username: '', pin: '', role: 'user', phone: '' });
      fetchStaffUsers();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to create staff account.';
      toast.error(msg);
    } finally {
      setAddingStaff(false);
    }
  };

  const handleToggleRole = async (targetUser) => {
    const newRole = targetUser.role === 'admin' ? 'user' : 'admin';
    try {
      await api.patch(`/api/v1/admin/users/${targetUser.id}/role`, { role: newRole })
        .catch(() => api.put(`/api/auth/users/${targetUser.id}/role`, { role: newRole }));
      toast.success(`User role updated to ${newRole}.`);
      fetchStaffUsers();
      fetchStaffSessions();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to update user role.';
      toast.error(msg);
    }
  };

  const handleToggleStatus = async (targetUser) => {
    if (targetUser.id === user?.id) {
      toast.error('You cannot deactivate your own account.');
      return;
    }
    const nextStatus = targetUser.is_active === false ? true : false;
    try {
      await api.patch(`/api/v1/admin/users/${targetUser.id}/status`, { is_active: nextStatus });
      toast.success(`User @${targetUser.username} ${nextStatus ? 'activated' : 'deactivated'}.`);
      fetchStaffUsers();
      fetchStaffSessions();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to update user status.';
      toast.error(msg);
    }
  };

  const handleAdminResetPin = async (e) => {
    e.preventDefault();
    if (!adminAssignedPin || !/^\d{4,8}$/.test(adminAssignedPin)) {
      toast.error('PIN must be between 4 and 8 digits.');
      return;
    }

    setResettingPin(true);
    try {
      await api.patch(`/api/v1/admin/users/${targetStaffForReset.id}/reset-pin`, {
        new_pin: adminAssignedPin
      }).catch(() => api.put(`/api/auth/users/${targetStaffForReset.id}/reset-pin`, {
        newPin: adminAssignedPin
      }));
      toast.success(`PIN reset for ${targetStaffForReset.username}. All active sessions revoked.`);
      setResetPinModalOpen(false);
      setTargetStaffForReset(null);
      setAdminAssignedPin('');
      fetchStaffSessions();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to reset PIN.';
      toast.error(msg);
    } finally {
      setResettingPin(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!userToDelete) return;
    setDeletingUser(true);
    try {
      await api.delete(`/api/v1/admin/users/${userToDelete.id}`)
        .catch(() => api.delete(`/api/auth/users/${userToDelete.id}`));
      toast.success(`Staff account deactivated & removed.`);
      setDeleteUserModalOpen(false);
      setUserToDelete(null);
      fetchStaffUsers();
      fetchStaffSessions();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to delete user account.';
      toast.error(msg);
    } finally {
      setDeletingUser(false);
    }
  };

  const handleRevokeSingleSession = async () => {
    if (!sessionToRevoke) return;
    setRevokingSession(true);
    try {
      await api.delete(`/api/v1/admin/sessions/${sessionToRevoke.id}`);
      toast.success('Session terminated successfully.');
      setSessionToRevoke(null);
      fetchStaffSessions();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to revoke session.';
      toast.error(msg);
    } finally {
      setRevokingSession(false);
    }
  };

  const handleRevokeUserSessions = async () => {
    if (!userToRevokeAllSessions) return;
    setRevokingAllSessions(true);
    try {
      const res = await api.delete(`/api/v1/admin/users/${userToRevokeAllSessions.id}/sessions`)
        .catch(() => api.post(`/api/auth/users/${userToRevokeAllSessions.id}/revoke-sessions`));
      toast.success(res.data?.message || 'All sessions revoked for user.');
      setUserToRevokeAllSessions(null);
      fetchStaffSessions();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to revoke user sessions.';
      toast.error(msg);
    } finally {
      setRevokingAllSessions(false);
    }
  };

  const staffColumns = [
    {
      header: 'Staff Member',
      field: 'name',
      render: (row) => (
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-brand-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
            {row.name ? row.name[0].toUpperCase() : 'U'}
          </div>
          <div>
            <div className="font-bold text-slate-900 dark:text-white">{row.name}</div>
            <div className="text-[11px] text-slate-400 font-mono">@{row.username}</div>
          </div>
        </div>
      )
    },
    {
      header: 'Role Privilege',
      field: 'role',
      render: (row) => (
        <button
          onClick={() => handleToggleRole(row)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all ${
            row.role === 'admin'
              ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300 border-purple-300 dark:border-purple-800'
              : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700'
          }`}
          title="Click to toggle role"
        >
          <Shield className="w-3 h-3" />
          <span>{row.role === 'admin' ? 'Administrator' : 'Cashier / Staff'}</span>
        </button>
      )
    },
    {
      header: 'Account Status',
      field: 'is_active',
      render: (row) => {
        const isActive = row.is_active !== false;
        return (
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                isActive
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                  : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border-rose-300 dark:border-rose-800'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${isActive ? 'bg-emerald-500' : 'bg-rose-500'}`}></span>
              <span>{isActive ? 'Active' : 'Disabled'}</span>
            </span>
            {row.id !== user?.id && (
              <button
                onClick={() => handleToggleStatus(row)}
                className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white underline transition-colors"
                title={isActive ? 'Deactivate user' : 'Activate user'}
              >
                {isActive ? 'Deactivate' : 'Activate'}
              </button>
            )}
          </div>
        );
      }
    },
    {
      header: 'Phone',
      field: 'phone',
      render: (row) => row.phone || '—'
    },
    {
      header: 'Created On',
      field: 'created_at',
      render: (row) => <span className="text-xs text-slate-500">{formatDateTime(row.created_at)}</span>
    },
    {
      header: 'Actions',
      sortable: false,
      render: (row) => (
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setTargetStaffForReset(row);
              setAdminAssignedPin('');
              setResetPinModalOpen(true);
            }}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors"
            title="Reset Staff PIN"
          >
            Reset PIN
          </button>
          <button
            onClick={() => setUserToRevokeAllSessions(row)}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-700 dark:text-amber-300 transition-colors"
            title="Revoke all login sessions for this staff member"
          >
            Revoke Sessions
          </button>
          {row.id !== user?.id && (
            <button
              onClick={() => {
                setUserToDelete(row);
                setDeleteUserModalOpen(true);
              }}
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
              title="Delete User"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      )
    }
  ];

  const sessionColumns = [
    {
      header: 'Staff Operator',
      field: 'username',
      render: (row) => (
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-slate-800 text-white flex items-center justify-center font-bold text-xs shrink-0">
            {row.name ? row.name[0].toUpperCase() : 'U'}
          </div>
          <div>
            <div className="font-bold text-slate-900 dark:text-white">{row.name}</div>
            <div className="text-[11px] text-slate-400 font-mono">@{row.username}</div>
          </div>
        </div>
      )
    },
    {
      header: 'Role',
      field: 'role',
      render: (row) => (
        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
          row.role === 'admin'
            ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300'
            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
        }`}>
          {row.role === 'admin' ? 'Admin' : 'Cashier'}
        </span>
      )
    },
    {
      header: 'IP Address',
      field: 'ip_address',
      render: (row) => <span className="font-mono text-xs text-slate-600 dark:text-slate-400">{row.ip_address || '—'}</span>
    },
    {
      header: 'Device / Browser',
      field: 'user_agent',
      render: (row) => (
        <span className="text-xs text-slate-500 max-w-xs truncate block" title={row.user_agent}>
          {row.user_agent ? (row.user_agent.length > 45 ? row.user_agent.substring(0, 45) + '...' : row.user_agent) : 'Unknown Device'}
        </span>
      )
    },
    {
      header: 'Last Active',
      field: 'last_active',
      render: (row) => <span className="text-xs text-slate-500">{formatDateTime(row.last_active || row.created_at)}</span>
    },
    {
      header: 'Expires At',
      field: 'expires_at',
      render: (row) => <span className="text-xs text-slate-500">{formatDateTime(row.expires_at)}</span>
    },
    {
      header: 'Action',
      sortable: false,
      render: (row) => (
        <button
          onClick={() => setSessionToRevoke(row)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-300 transition-colors"
          title="Terminate this login session remotely"
        >
          <LogOut className="w-3 h-3" />
          <span>Revoke</span>
        </button>
      )
    }
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
          Admin & Store Settings
        </h2>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          Manage administrator profile credentials, security PINs, and cashier operator logins
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Profile Card */}
        <div className="glass-card rounded-3xl p-6 border flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2.5 rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
                <User className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Admin Profile Information</h3>
                <p className="text-xs text-slate-400">Update your store manager display name and contact</p>
              </div>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name / Store Name *
                </label>
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={profilePhone}
                  onChange={(e) => setProfilePhone(e.target.value)}
                  placeholder="e.g. 9876543210"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Username (Fixed)
                </label>
                <input
                  type="text"
                  value={user?.username || ''}
                  disabled
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 text-slate-500 font-mono cursor-not-allowed"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingProfile ? 'Saving...' : 'Update Profile'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* Change Security PIN Card */}
        <div className="glass-card rounded-3xl p-6 border flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Change Security PIN</h3>
                <p className="text-xs text-slate-400">Update your 4 or 6-digit login PIN</p>
              </div>
            </div>

            <form onSubmit={handleUpdatePin} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Current PIN *
                </label>
                <input
                  type="password"
                  maxLength={6}
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-none tracking-widest"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  New Security PIN (4 to 8 digits) *
                </label>
                <input
                  type="password"
                  maxLength={8}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-none tracking-widest"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Confirm New PIN *
                </label>
                <input
                  type="password"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-none tracking-widest"
                  required
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingPin}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors"
                >
                  <Key className="w-4 h-4" />
                  <span>{savingPin ? 'Updating PIN...' : 'Save New Security PIN'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Staff User Management Section */}
      <div className="glass-card rounded-3xl p-6 border space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Cashier & Staff User Accounts
            </h3>
            <p className="text-xs text-slate-400">
              Create operator logins for shop billing counters, assign roles, and manage permissions
            </p>
          </div>

          <button
            onClick={() => setAddStaffOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors shadow-sm self-start sm:self-auto"
          >
            <UserPlus className="w-4 h-4" />
            <span>Create Staff Account</span>
          </button>
        </div>

        <DataTable
          columns={staffColumns}
          data={staffUsers}
          loading={staffLoading}
          searchPlaceholder="Search staff by name or username..."
          searchKey="name"
          pageSize={6}
        />
      </div>

      {/* Active Staff Sessions UI Section */}
      <div className="glass-card rounded-3xl p-6 border space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Laptop className="w-5 h-5 text-brand-600" />
              <span>Active Staff Login Sessions</span>
            </h3>
            <p className="text-xs text-slate-400">
              Live authenticated device sessions across all staff operators with real-time remote revocation control
            </p>
          </div>

          <button
            onClick={fetchStaffSessions}
            disabled={sessionsLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shadow-sm self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Sessions</span>
          </button>
        </div>

        <DataTable
          columns={sessionColumns}
          data={staffSessions}
          loading={sessionsLoading}
          searchPlaceholder="Search active sessions by user, IP, or device..."
          pageSize={8}
        />
      </div>

      {/* Add Staff Modal */}
      {addStaffOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-3xl max-w-md w-full p-6 shadow-dropdown border">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Create Cashier / Staff Account
              </h3>
              <button
                onClick={() => setAddStaffOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddStaff} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Staff Full Name *
                </label>
                <input
                  type="text"
                  value={staffForm.name}
                  onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })}
                  placeholder="e.g. Suresh Counter"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Login Username *
                </label>
                <input
                  type="text"
                  value={staffForm.username}
                  onChange={(e) => setStaffForm({ ...staffForm, username: e.target.value.toLowerCase() })}
                  placeholder="e.g. suresh1"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Security PIN (4 to 8 digits) *
                </label>
                <input
                  type="password"
                  maxLength={8}
                  value={staffForm.pin}
                  onChange={(e) => setStaffForm({ ...staffForm, pin: e.target.value })}
                  placeholder="••••"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none tracking-widest"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Role Permission *
                </label>
                <select
                  value={staffForm.role}
                  onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                >
                  <option value="user">Cashier / Staff (POS Counter Only)</option>
                  <option value="admin">Administrator (Full Access)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Phone (Optional)
                </label>
                <input
                  type="tel"
                  value={staffForm.phone}
                  onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })}
                  placeholder="e.g. 9876543210"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setAddStaffOpen(false)}
                  disabled={addingStaff}
                  className="px-4 py-2 rounded-xl font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingStaff}
                  className="px-4 py-2 rounded-xl font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors"
                >
                  {addingStaff ? 'Creating...' : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Reset Staff PIN Modal */}
      {resetPinModalOpen && targetStaffForReset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-3xl max-w-md w-full p-6 shadow-dropdown border">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Reset PIN for {targetStaffForReset.name}
                </h3>
                <p className="text-xs text-slate-400">@{targetStaffForReset.username}</p>
              </div>
              <button
                onClick={() => setResetPinModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAdminResetPin} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Assign New Security PIN (4 to 8 digits) *
                </label>
                <input
                  type="password"
                  maxLength={8}
                  value={adminAssignedPin}
                  onChange={(e) => setAdminAssignedPin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none tracking-widest"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setResetPinModalOpen(false)}
                  disabled={resettingPin}
                  className="px-4 py-2 rounded-xl font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resettingPin}
                  className="px-4 py-2 rounded-xl font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors"
                >
                  {resettingPin ? 'Resetting...' : 'Assign New PIN'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete User Confirmation */}
      <ConfirmDialog
        isOpen={deleteUserModalOpen}
        title="Delete Staff Account?"
        message={`Are you sure you want to deactivate and remove ${userToDelete?.name} (@${userToDelete?.username})? They will no longer be able to log in to the system.`}
        confirmLabel="Delete Account"
        confirmVariant="danger"
        loading={deletingUser}
        onConfirm={handleDeleteUser}
        onCancel={() => {
          setDeleteUserModalOpen(false);
          setUserToDelete(null);
        }}
      />

      {/* Revoke Single Session Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(sessionToRevoke)}
        title="Revoke Login Session?"
        message={`Are you sure you want to terminate this login session for ${sessionToRevoke?.name} (@${sessionToRevoke?.username}) on ${sessionToRevoke?.ip_address || 'remote device'}? The operator will be logged out immediately.`}
        confirmLabel="Revoke Session"
        confirmVariant="danger"
        loading={revokingSession}
        onConfirm={handleRevokeSingleSession}
        onCancel={() => setSessionToRevoke(null)}
      />

      {/* Revoke All User Sessions Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(userToRevokeAllSessions)}
        title="Revoke All Sessions for User?"
        message={`Terminate ALL active login sessions for ${userToRevokeAllSessions?.name} (@${userToRevokeAllSessions?.username})? They will be logged out across all devices.`}
        confirmLabel="Revoke All Sessions"
        confirmVariant="danger"
        loading={revokingAllSessions}
        onConfirm={handleRevokeUserSessions}
        onCancel={() => setUserToRevokeAllSessions(null)}
      />
    </div>
  );
}
