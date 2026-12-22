import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('grb_auth_user') || localStorage.getItem('grb_user');
    try { return saved ? JSON.parse(saved) : null; } catch(e) { return null; }
  });
  const [token, setToken] = useState(() => localStorage.getItem('grb_auth_token') || localStorage.getItem('grb_token') || localStorage.getItem('token'));
  const [loading, setLoading] = useState(true);

  // Validate session on boot
  useEffect(() => {
    async function verifySession() {
      const savedToken = localStorage.getItem('grb_auth_token') || localStorage.getItem('grb_token') || localStorage.getItem('token');
      if (!savedToken) {
        setLoading(false);
        return;
      }

      try {
        const res = await api.get('/api/auth/me');
        if (res.data && res.data.user) {
          setUser(res.data.user);
          localStorage.setItem('grb_auth_user', JSON.stringify(res.data.user));
          localStorage.setItem('grb_user', JSON.stringify(res.data.user));
        }
      } catch (err) {
        // Only log out if the backend explicitly rejected the token (401/403)
        if (err.response && (err.response.status === 401 || err.response.status === 403)) {
          console.warn('Session verification failed, logging out');
          logout();
        } else {
          console.warn('Network issue during session check, retaining local session:', err.message);
        }
      } finally {
        setLoading(false);
      }
    }

    verifySession();
  }, []);

  const login = async (username, pin) => {
    const res = await api.post('/api/auth/login', { username, pin });
    const { token: newToken, user: userData } = res.data;

    // Security check: only admin can access admin dashboard
    if (userData.role !== 'admin') {
      throw new Error('Access denied. Administrator privileges are required to access this portal.');
    }

    // Unified multi-key storage
    localStorage.setItem('grb_auth_token', newToken);
    localStorage.setItem('token', newToken);
    localStorage.setItem('grb_auth_user', JSON.stringify(userData));
    localStorage.setItem('grb_token', newToken);
    localStorage.setItem('grb_user', JSON.stringify(userData));
    localStorage.setItem('grb_new_username', username.toLowerCase());

    setToken(newToken);
    setUser(userData);
    return userData;
  };

  const logout = async () => {
    try {
      await api.post('/api/auth/logout');
    } catch (e) {
      // Ignore network errors on logout
    } finally {
      localStorage.removeItem('grb_auth_token');
      localStorage.removeItem('token');
      localStorage.removeItem('grb_auth_user');
      localStorage.removeItem('grb_token');
      localStorage.removeItem('grb_user');
      setToken(null);
      setUser(null);
    }
  };

  const updateUser = (updatedFields) => {
    const updated = { ...user, ...updatedFields };
    setUser(updated);
    localStorage.setItem('grb_auth_user', JSON.stringify(updated));
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout, updateUser, isAdmin: user?.role === 'admin' }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
