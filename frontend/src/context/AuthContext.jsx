import React, { createContext, useContext, useState, useEffect } from 'react';
import { authAPI } from '../services/api';
import {
  saveOfflineCredentials,
  updateOfflineDoctorProfile,
  verifyOfflineCredentials,
  getCachedOfflineSession,
  setOfflineSessionActive,
  hasOfflineCredentials,
  isNetworkOrOfflineError,
} from '../utils/offlineAuth';
import { syncThenRefresh } from '../utils/syncManager';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [doctor, setDoctor] = useState(null);
  const [isOfflineSession, setIsOfflineSession] = useState(false);
  const [loading, setLoading] = useState(true);

  // Check active session on initial load, with offline fallback to cached session
  const checkAuth = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await authAPI.getProfile();
      if (res.success && res.doctor) {
        setDoctor(res.doctor);
        setIsOfflineSession(false);
        updateOfflineDoctorProfile(res.doctor);
        setOfflineSessionActive(true);
      } else {
        setDoctor(null);
        setIsOfflineSession(false);
      }
    } catch (err) {
      if (isNetworkOrOfflineError(err)) {
        const cachedDoctor = getCachedOfflineSession();
        if (cachedDoctor) {
          setDoctor(cachedDoctor);
          setIsOfflineSession(true);
          return;
        }
      }
      setDoctor(null);
      setIsOfflineSession(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkAuth();
  }, []);

  // Doctor Login (online first, with salted-hash localStorage fallback when offline)
  const login = async (username, password) => {
    try {
      const res = await authAPI.login({ username, password });
      if (res.success && res.doctor) {
        await saveOfflineCredentials(username, password, res.doctor);
        setDoctor(res.doctor);
        setIsOfflineSession(false);
        // First sync any offline-created records, then refresh fresh DB data
        syncThenRefresh({ forceRefresh: true }).catch(() => { });
        return res.doctor;
      }
      throw new Error(res.message || 'Login failed');
    } catch (err) {
      if (isNetworkOrOfflineError(err)) {
        const offlineDoctor = await verifyOfflineCredentials(username, password);
        if (offlineDoctor) {
          setDoctor(offlineDoctor);
          setIsOfflineSession(true);
          return offlineDoctor;
        }
        throw new Error(
          hasOfflineCredentials()
            ? 'Invalid offline username or password.'
            : 'No offline credentials stored on this browser yet. Please connect to the internet for first login.'
        );
      }
      throw err;
    }
  };

  // Doctor Logout (clears active session flag, preserves offline verifier + cached clinic records)
  const logout = async () => {
    try {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        await authAPI.logout();
      }
    } catch {
      // Allow logout even when offline
    } finally {
      setOfflineSessionActive(false);
      setDoctor(null);
      setIsOfflineSession(false);
    }
  };

  // Update Clinic & Doctor Profile Info
  const updateProfile = async (profileData) => {
    const res = await authAPI.updateProfile(profileData);
    if (res.success && res.doctor) {
      setDoctor(res.doctor);
      updateOfflineDoctorProfile(res.doctor);
      return res.doctor;
    }
    throw new Error(res.message || 'Profile update failed');
  };

  // Change Doctor Credentials (Username & Password)
  const changeCredentials = async (credentialsData) => {
    const res = await authAPI.changeCredentials(credentialsData);
    if (res.success && res.doctor) {
      const nextUsername = credentialsData.newUsername || res.doctor.username || doctor?.username;
      const nextPassword = credentialsData.newPassword || credentialsData.currentPassword;
      if (nextUsername && nextPassword) {
        await saveOfflineCredentials(nextUsername, nextPassword, res.doctor);
      } else {
        updateOfflineDoctorProfile(res.doctor);
      }
      setDoctor(res.doctor);
      return res.doctor;
    }
    throw new Error(res.message || 'Failed to update credentials');
  };

  return (
    <AuthContext.Provider
      value={{
        doctor,
        isAuthenticated: !!doctor,
        isOfflineSession,
        loading,
        login,
        logout,
        checkAuth,
        updateProfile,
        changeCredentials,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
