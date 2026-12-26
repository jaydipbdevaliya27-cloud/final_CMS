import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useDebounce } from '../hooks/useDebounce';
import { familyAPI, universalSearchAPI, reportAPI } from '../services/api';
import { preloadMasterData } from '../components/common/MasterDataInput';
import { preloadPatients, searchPatientsInMemory, updateCachedPatient } from '../utils/patientCache';
import { ensureOfflineHydrated, getPendingSyncCount, getOfflineStorageStats } from '../utils/offlineStore';
import { preloadOfflineWorkspace, syncThenRefresh } from '../utils/syncManager';
import { startRealtimeWebSocket } from '../utils/realtimeSync';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { SidebarTabs, SIDEBAR_TABS, useNavigationShortcuts } from '../components/common/SidebarTabs';
import { FamilyHeadRegistration } from './FamilyHeadRegistration';
import { MasterDataManagement } from './MasterDataManagement';
import { AddMember } from './AddMember';
import { PatientRecord } from './PatientRecord';
import { Reports } from './Reports';
import { MedicalCertificate } from './MedicalCertificate';
import { DoctorProfile } from './DoctorProfile';
import { RecentHistory } from './RecentHistory';
import { ExpenseMaster } from './ExpenseMaster';
import { CutMaster } from './CutMaster';
import { ProtectedTabLock } from '../components/common/ProtectedTabLock';
import {
  Stethoscope,
  LogOut,
  ShieldCheck,
  Database,
  Building2,
  Mail,
  Award,
  Search,
  Users,
  UserPlus,
  Contact,
  Layers,
  TrendingUp,
  Clock,
  MapPin,
  Phone,
  ArrowRight,
  X,
  Sparkles,
  Calendar,
  IndianRupee,
  Activity,
  FileText,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ChevronRight,
  ArrowUpRight,
  Zap,
  HeartPulse,
  UserCheck,
  FolderPlus,
  Plus,
  PieChart,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  Lock,
  Columns2,
  History,
} from 'lucide-react';

export const Dashboard = () => {
  const { doctor, isOfflineSession, login, logout, checkAuth } = useAuth();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [isFinanceUnlocked, setIsFinanceUnlocked] = useState(false);
  const [selectedFamilyId, setSelectedFamilyId] = useState('');
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [patientForNewCase, setPatientForNewCase] = useState(null);
  const [visitToEdit, setVisitToEdit] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, 50);
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [searchHighlightIndex, setSearchHighlightIndex] = useState(0);
  const searchInputRef = useRef(null);
  const searchWrapRef = useRef(null);

  // Live Dashboard Analytics State with Filter (Today, Yesterday, Last 7 Days, This Month, Custom Date)
  const [selectedPeriod, setSelectedPeriod] = useState('today'); // 'today' | 'yesterday' | 'last7days' | 'thismonth' | 'custom'
  const [selectedDate, setSelectedDate] = useState(() => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  });
  const dateInputRef = useRef(null);
  const [dashboardData, setDashboardData] = useState(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [opdPage, setOpdPage] = useState(1);
  const OPD_PAGE_SIZE = 15;

  useEffect(() => {
    setOpdPage(1);
  }, [selectedPeriod, selectedDate]);

  // PWA Install State & Network Status
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [isSyncingNow, setIsSyncingNow] = useState(false);
  const [syncProgress, setSyncProgress] = useState(null);
  const [offlineStats, setOfflineStats] = useState(null);
  const [syncReauthOpen, setSyncReauthOpen] = useState(false);
  const [syncReauthPassword, setSyncReauthPassword] = useState('');
  const [syncReauthError, setSyncReauthError] = useState('');
  const [syncReauthLoading, setSyncReauthLoading] = useState(false);

  const runSyncAndRefresh = useCallback(async (forceRefresh = true) => {
    try {
      setIsSyncingNow(true);
      await syncThenRefresh({ forceRefresh });
    } catch (err) {
      console.warn('Sync & refresh error:', err);
    } finally {
      setIsSyncingNow(false);
      setPendingSyncCount(getPendingSyncCount());
    }
  }, []);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };

    const handleAppInstalled = () => {
      setInstallPrompt(null);
    };

    const handleOnline = () => {
      setIsOnline(true);
      // First sync pending offline records, then refresh fresh DB data
      runSyncAndRefresh(true);
    };
    const handleOffline = () => setIsOnline(false);

    const handleSyncStatusChanged = (e) => {
      const detail = e?.detail || {};
      if (typeof detail.syncing === 'boolean') setIsSyncingNow(detail.syncing);
      if (typeof detail.pendingCount === 'number') setPendingSyncCount(detail.pendingCount);
      else if (typeof detail.remainingCount === 'number') setPendingSyncCount(detail.remainingCount);
      else setPendingSyncCount(getPendingSyncCount());
    };

    const handleNeedsReauth = () => {
      setSyncReauthError('');
      setSyncReauthPassword('');
      setSyncReauthOpen(true);
    };

    const handleSyncProgress = (e) => {
      const detail = e?.detail || {};
      if (detail.syncing) {
        setSyncProgress({
          visitsSynced: detail.visitsSynced || 0,
          visitsTotal: detail.visitsTotal || null,
        });
      } else {
        setSyncProgress(null);
        if (detail.stats) setOfflineStats(detail.stats);
        else getOfflineStorageStats().then((s) => s && setOfflineStats(s)).catch(() => { });
      }
    };

    const handleOfflineRefreshed = (e) => {
      if (e?.detail?.stats) setOfflineStats(e.detail.stats);
      else getOfflineStorageStats().then((s) => s && setOfflineStats(s)).catch(() => { });
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('cms_sync_status_changed', handleSyncStatusChanged);
    window.addEventListener('cms_sync_needs_reauth', handleNeedsReauth);
    window.addEventListener('cms_sync_progress', handleSyncProgress);
    window.addEventListener('cms_offline_refreshed', handleOfflineRefreshed);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('cms_sync_status_changed', handleSyncStatusChanged);
      window.removeEventListener('cms_sync_needs_reauth', handleNeedsReauth);
      window.removeEventListener('cms_sync_progress', handleSyncProgress);
      window.removeEventListener('cms_offline_refreshed', handleOfflineRefreshed);
    };
  }, [runSyncAndRefresh]);

  // Hydrate offline store & preload clinical workspace; sync first if online with pending items
  useEffect(() => {
    let active = true;
    (async () => {
      await ensureOfflineHydrated();
      if (!active) return;
      getOfflineStorageStats().then((s) => active && s && setOfflineStats(s)).catch(() => { });
      const pending = getPendingSyncCount();
      setPendingSyncCount(pending);

      if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
        if (pending > 0) {
          await runSyncAndRefresh(true);
        } else {
          await preloadOfflineWorkspace();
        }
        if (active) {
          getOfflineStorageStats().then((s) => active && s && setOfflineStats(s)).catch(() => { });
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [runSyncAndRefresh]);

  const handleInstallPWA = async () => {
    if (!installPrompt) return;
    try {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        setInstallPrompt(null);
      }
    } catch (err) {
      console.warn('Install prompt error:', err);
    }
  };

  // Date display helper (e.g. 2026-11-03 -> 03-11-2026)
  const formatDisplayDate = (isoStr) => {
    if (!isoStr) return '';
    const parts = isoStr.split('-');
    if (parts.length === 3) {
      const [y, m, d] = parts;
      return `${d}-${m}-${y}`;
    }
    return isoStr;
  };

  const fetchDashboardData = async (overridePeriod, overrideDate) => {
    try {
      setLoadingDashboard(true);
      const activePeriod = overridePeriod !== undefined ? overridePeriod : selectedPeriod;
      const activeDate = overrideDate !== undefined ? overrideDate : selectedDate;

      const params = {};
      if (activePeriod === 'custom' && activeDate) {
        params.date = activeDate;
        params.period = 'custom';
      } else {
        params.period = activePeriod;
      }

      const res = await reportAPI.getDashboardSummary(params);
      if (res?.success) {
        setDashboardData(res);
      }
    } catch (err) {
      console.error('Error fetching dashboard summary:', err);
    } finally {
      setLoadingDashboard(false);
    }
  };

  const handleSelectPeriod = (periodKey) => {
    setSelectedPeriod(periodKey);
    fetchDashboardData(periodKey, null);
  };

  const handleSelectCustomDate = (dateVal) => {
    if (!dateVal) return;
    setSelectedPeriod('custom');
    setSelectedDate(dateVal);
    fetchDashboardData('custom', dateVal);
  };

  useEffect(() => {
    const stopWs = startRealtimeWebSocket();
    return () => stopWs();
  }, []);

  useRealtimeRefresh(['visit', 'patient', 'family', 'cut', 'expense', 'certificate', 'doctor'], (detail) => {
    if (detail?.entity === 'doctor' && detail?.fromRemote) {
      checkAuth(true).catch(() => { });
    }
    if (activeTab === 'dashboard' && isFinanceUnlocked) {
      fetchDashboardData();
    }
  });

  useEffect(() => {
    if (activeTab === 'dashboard' && isFinanceUnlocked) {
      fetchDashboardData();
    }
  }, [activeTab, isFinanceUnlocked]);

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 17) return 'Good Afternoon';
    return 'Good Evening';
  };

  const todayFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  // Mobile / PWA responsive state
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth <= 900 : false));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= 900;
      setIsMobile(mobile);
      if (!mobile) setMobileMenuOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Draggable & Collapsible Sidebar state
  const [sidebarWidth, setSidebarWidth] = useState(210);
  const [isDraggingSidebar, setIsDraggingSidebar] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('cms_sidebar_collapsed') === 'true';
    } catch (e) {
      return false;
    }
  });

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('cms_sidebar_collapsed', String(next));
      } catch (e) { }
      return next;
    });
  };

  // Keyboard shortcut to toggle navigation bar (Alt+B or Ctrl+B)
  useEffect(() => {
    const handleKeyToggle = (e) => {
      if ((e.altKey && (e.key === 'b' || e.key === 'B')) || (e.ctrlKey && (e.key === 'b' || e.key === 'B'))) {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', handleKeyToggle);
    return () => window.removeEventListener('keydown', handleKeyToggle);
  }, []);

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!isDraggingSidebar) return;
      // Clamp between 64px (icon only) and 340px
      const newWidth = Math.max(64, Math.min(340, e.clientX));
      setSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
      if (isDraggingSidebar) {
        setIsDraggingSidebar(false);
      }
    };

    if (isDraggingSidebar) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    }

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDraggingSidebar]);

  // Instant 0ms universal search input change handler
  const handleUniversalSearchChange = (val) => {
    setSearchQuery(val);
    if (!val || !val.trim()) {
      setSearchResults([]);
      setShowSearchDropdown(false);
      setIsSearching(false);
      return;
    }
    setShowSearchDropdown(true);
    // Instant synchronous 0ms memory search from RAM
    const instantMatches = searchPatientsInMemory(val, 30);
    if (instantMatches.length > 0) {
      setSearchResults(instantMatches);
      setSearchHighlightIndex(0);
      setIsSearching(false);
    } else {
      setSearchResults([]);
      setIsSearching(true);
    }
  };

  // Perform fast debounced universal search (Fallback/enrichment for database terms & families)
  useEffect(() => {
    let active = true;
    const executeSearch = async () => {
      const q = debouncedSearchQuery.trim();
      if (!q) {
        setSearchResults([]);
        setIsSearching(false);
        return;
      }

      // Check RAM cache first
      const instantMatches = searchPatientsInMemory(q, 30);
      if (instantMatches.length > 0) {
        setSearchResults(instantMatches);
        setShowSearchDropdown(true);
        setIsSearching(false);
      }

      try {
        const res = await universalSearchAPI.search(q);
        if (active && res.success && Array.isArray(res.data)) {
          setSearchResults(res.data);
          setShowSearchDropdown(res.data.length > 0);
          res.data.forEach((p) => updateCachedPatient(p));
        }
      } catch (err) {
        console.error('Universal search error:', err);
      } finally {
        if (active) setIsSearching(false);
      }
    };

    executeSearch();
    return () => {
      active = false;
    };
  }, [debouncedSearchQuery]);

  // Click outside listener for search dropdown
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        setShowSearchDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleLogout = async () => {
    await logout();
  };

  const handleSyncReauthSubmit = async (e) => {
    e.preventDefault();
    if (!syncReauthPassword || !doctor?.username) return;
    try {
      setSyncReauthLoading(true);
      setSyncReauthError('');
      await login(doctor.username, syncReauthPassword);
      setSyncReauthOpen(false);
      setSyncReauthPassword('');
      await runSyncAndRefresh(true);
    } catch (err) {
      setSyncReauthError(err.response?.data?.message || err.message || 'Authentication failed.');
    } finally {
      setSyncReauthLoading(false);
    }
  };

  const renderSyncStatusBadge = () => {
    const statsTooltip = offlineStats
      ? `IndexedDB Offline Cache:\n• Visits: ${offlineStats.visits.toLocaleString('en-IN')}\n• Families: ${offlineStats.families.toLocaleString('en-IN')}\n• Patients: ${offlineStats.patients.toLocaleString('en-IN')}\n• Master Data: ${(offlineStats.masterData || 0).toLocaleString('en-IN')}\n• Cut Master: ${offlineStats.cuts.toLocaleString('en-IN')}\n• Expense Master: ${offlineStats.expenses.toLocaleString('en-IN')}${offlineStats.usageBytes != null ? `\n• Storage Used: ${(offlineStats.usageBytes / (1024 * 1024)).toFixed(1)} MB` : ''}`
      : 'Offline IndexedDB Cache';

    if (!isOnline) {
      return (
        <div
          style={styles.offlineStatusPill}
          title={`${statsTooltip}\n\nNo internet connection. Changes are saved locally and will sync automatically when online.`}
        >
          <span style={styles.offlineDot} />
          <span>
            Offline
            {pendingSyncCount > 0
              ? ` · ${pendingSyncCount} pending`
              : offlineStats?.visits
                ? ` · ${offlineStats.visits.toLocaleString('en-IN')} visits`
                : ''}
          </span>
        </div>
      );
    }
    if (isSyncingNow || syncProgress) {
      const progressText =
        syncProgress?.visitsSynced > 0
          ? `Syncing (${syncProgress.visitsSynced.toLocaleString('en-IN')}${syncProgress.visitsTotal ? `/${syncProgress.visitsTotal.toLocaleString('en-IN')}` : ''})`
          : 'Syncing DB...';
      return (
        <div style={{ ...styles.offlineStatusPill, backgroundColor: '#ECFDF5', color: '#065F46', borderColor: '#A7F3D0' }}>
          <RefreshCw size={12} />
          <span>{progressText}</span>
        </div>
      );
    }
    if (pendingSyncCount > 0 || isOfflineSession) {
      return (
        <button
          type="button"
          onClick={() => runSyncAndRefresh(true)}
          style={{ ...styles.offlineStatusPill, cursor: 'pointer' }}
          title={`${statsTooltip}\n\nClick to sync pending offline records and refresh from database`}
        >
          <RefreshCw size={12} />
          <span>{pendingSyncCount > 0 ? `Sync ${pendingSyncCount}` : 'Reconnect Sync'}</span>
        </button>
      );
    }
    if (offlineStats) {
      return (
        <button
          type="button"
          onClick={() => runSyncAndRefresh(true)}
          style={{
            ...styles.offlineStatusPill,
            backgroundColor: '#F0FDF4',
            color: '#166534',
            borderColor: '#BBF7D0',
            cursor: 'pointer',
          }}
          title={`${statsTooltip}\n\nClick to re-sync all records from database`}
        >
          <Database size={12} />
          <span>{offlineStats.visits.toLocaleString('en-IN')} cached</span>
        </button>
      );
    }
    return null;
  };

  const handleSearchFocus = useCallback(() => {
    if (searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, []);

  const handleSelectTab = useCallback((tabId) => {
    if (tabId === 'patient-record') {
      setSelectedPatientId('');
    }
    setActiveTab(tabId);
  }, []);

  const navShortcuts = useNavigationShortcuts(handleSelectTab, handleSearchFocus);

  // Render view corresponding to selected tab
  const renderTabContent = () => {
    switch (activeTab) {
      case 'dashboard': {
        if (!isFinanceUnlocked) {
          return (
            <div style={styles.tabContentContainer}>
              <ProtectedTabLock
                tabName="Dashboard"
                onUnlock={() => setIsFinanceUnlocked(true)}
                onCancel={() => setActiveTab('patient-record')}
              />
            </div>
          );
        }
        const stats = dashboardData?.stats || {
          totalPatients: 0,
          totalFamilies: 0,
          totalVisits: 0,
          totalCertificates: 0,
          todayVisitsCount: 0,
          todayCharge: 0,
          todayReceived: 0,
          todayDue: 0,
          overallCharge: 0,
          overallReceived: 0,
          overallDue: 0,
        };
        const recentVisits = dashboardData?.recentVisits || [];
        const last7Days = dashboardData?.last7Days || [];

        const maxDayCount = Math.max(1, ...last7Days.map((d) => d.count || 0));

        const periodLabel = dashboardData?.filter?.periodLabel || (
          selectedPeriod === 'yesterday'
            ? 'Yesterday'
            : selectedPeriod === 'last7days'
              ? 'Last 7 Days'
              : selectedPeriod === 'thismonth'
                ? 'This Month'
                : selectedPeriod === 'custom'
                  ? formatDisplayDate(selectedDate)
                  : 'Today'
        );

        const activeVisitsCount = stats.periodVisitsCount !== undefined ? stats.periodVisitsCount : stats.todayVisitsCount;
        const activeReceived = stats.periodReceived !== undefined ? stats.periodReceived : stats.todayReceived;
        const activeCharge = stats.periodCharge !== undefined ? stats.periodCharge : stats.todayCharge;
        const activeDue = stats.periodDue !== undefined ? stats.periodDue : stats.todayDue;
        const activeCutIncome = stats.periodCutIncome !== undefined ? stats.periodCutIncome : (stats.todayCutIncome || 0);
        const opdTotalPages = Math.max(1, Math.ceil(recentVisits.length / OPD_PAGE_SIZE));
        const safeOpdPage = Math.min(opdPage, opdTotalPages);
        const opdStartIdx = (safeOpdPage - 1) * OPD_PAGE_SIZE;
        const paginatedOpdVisits = recentVisits.slice(opdStartIdx, opdStartIdx + OPD_PAGE_SIZE);

        return (
          <div style={{ ...styles.tabContentContainer, overflowY: 'auto', gap: '12px', paddingRight: '2px' }}>
            {/* 1. TOP CLINICAL DASHBOARD FILTER STRIP (MATCHING DOCTOR'S FILTER BAR DESIGN) */}
            <div style={styles.dashFilterCard}>
              {/* Left: Icon & Title */}
              <div style={styles.dashFilterTitleRow}>
                <div style={styles.dashFilterIconBadge}>
                  <PieChart size={20} color="#0D5C4E" />
                </div>
                <span style={styles.dashFilterHeading}>Clinical Dashboard</span>
              </div>

              {/* Middle: Pill Group Track */}
              <div style={styles.dashPeriodPillTrack}>
                {[
                  { key: 'today', label: 'Today' },
                  { key: 'yesterday', label: 'Yesterday' },
                  { key: 'last7days', label: 'Last 7 Days' },
                  { key: 'thismonth', label: 'This Month' },
                ].map((item) => {
                  const isActive = selectedPeriod === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => handleSelectPeriod(item.key)}
                      style={{
                        ...styles.dashPeriodPill,
                        ...(isActive ? styles.dashPeriodPillActive : styles.dashPeriodPillInactive),
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {/* Right: Date Picker Pill */}
              <div style={styles.dashDatePillWrapper}>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      dateInputRef.current?.showPicker();
                    } catch {
                      dateInputRef.current?.focus();
                    }
                  }}
                  style={{
                    ...styles.dashDatePillBtn,
                    borderColor: selectedPeriod === 'custom' ? 'var(--primary)' : '#CBD5E1',
                    backgroundColor: selectedPeriod === 'custom' ? '#F0FDF4' : '#FFFFFF',
                  }}
                  title="Pick a specific date to filter dashboard"
                >
                  <span style={styles.dashDatePillText}>{formatDisplayDate(selectedDate)}</span>
                  <Calendar size={15} color="var(--primary)" />
                </button>
                <input
                  ref={dateInputRef}
                  type="date"
                  value={selectedDate}
                  onChange={(e) => handleSelectCustomDate(e.target.value)}
                  style={styles.hiddenNativeDateInput}
                />
              </div>
            </div>

            {/* 2. HERO GREETING & LIVE STATUS BANNER */}
            <section style={styles.dashHeroBanner}>
              <div style={styles.dashHeroLeft}>
                <div style={styles.dashHeroIcon}>
                  <HeartPulse size={26} color="#FFFFFF" />
                </div>
                <div>
                  <div style={styles.dashHeroGreetingRow}>
                    <h1 style={styles.dashHeroHeading}>
                      {getGreeting()}, {doctor?.name || 'Dr. Dhyey'}
                    </h1>
                    <span style={styles.dashHeroLiveBadge}>
                      <span style={styles.livePulseDot}></span>
                      OPD Live
                    </span>
                  </div>
                  <p style={styles.dashHeroSub}>
                    {doctor?.clinicName || 'Clinic Management System'} &bull; {todayFormatted}
                  </p>
                </div>
              </div>

              <div style={styles.dashHeroRight}>
                <button
                  type="button"
                  onClick={fetchDashboardData}
                  disabled={loadingDashboard}
                  style={styles.dashRefreshBtn}
                  title="Refresh Dashboard Summary"
                >
                  <RefreshCw
                    size={14}
                    style={{
                      animation: loadingDashboard ? 'spin 1s linear infinite' : 'none',
                    }}
                  />
                  <span>{loadingDashboard ? 'Updating...' : 'Refresh'}</span>
                </button>
              </div>
            </section>

            {/* 3. 5 TOP KPI METRICS STRIP */}
            <div style={styles.dashKpiGrid}>
              {/* Metric 1: Selected Period's Consultations */}
              <div style={{ ...styles.dashKpiCard, borderTop: '3px solid #0D5C4E' }}>
                <div style={styles.dashKpiTop}>
                  <span style={styles.dashKpiLabel}>{periodLabel.toUpperCase()} VISITS</span>
                  <div style={{ ...styles.dashKpiIconWrap, backgroundColor: '#DCEFEA', color: '#0E4F44' }}>
                    <Stethoscope size={18} />
                  </div>
                </div>
                <div style={styles.dashKpiValueRow}>
                  <h2 style={styles.dashKpiValue}>{activeVisitsCount}</h2>
                  <span style={styles.dashKpiUnit}>OPD Cases</span>
                </div>
                <div style={styles.dashKpiFooter}>
                  <Clock size={12} color="var(--text-muted)" />
                  <span>{periodLabel} cases &bull; Total visits: {stats.totalVisits}</span>
                </div>
              </div>

              {/* Metric 2: Total Registered Patients */}
              <div
                style={{ ...styles.dashKpiCard, borderTop: '3px solid #1E40AF', cursor: 'pointer' }}
                onClick={() => {
                  setSelectedPatientId('');
                  setActiveTab('patient-record');
                }}
                title="View Patient Records"
              >
                <div style={styles.dashKpiTop}>
                  <span style={styles.dashKpiLabel}>REGISTERED PATIENTS</span>
                  <div style={{ ...styles.dashKpiIconWrap, backgroundColor: '#EFF6FF', color: '#1E40AF' }}>
                    <Users size={18} />
                  </div>
                </div>
                <div style={styles.dashKpiValueRow}>
                  <h2 style={styles.dashKpiValue}>{stats.totalPatients}</h2>
                  <span style={styles.dashKpiUnit}>Profiles</span>
                </div>
                <div style={styles.dashKpiFooter}>
                  <ArrowRight size={12} color="#1E40AF" />
                  <span style={{ color: '#1E40AF', fontWeight: 600 }}>Open Case Entry (F4)</span>
                </div>
              </div>

              {/* Metric 3: Families Enrolled */}
              <div
                style={{ ...styles.dashKpiCard, borderTop: '3px solid #15803D', cursor: 'pointer' }}
                onClick={() => setActiveTab('family-head')}
                title="Manage Families"
              >
                <div style={styles.dashKpiTop}>
                  <span style={styles.dashKpiLabel}>FAMILIES ENROLLED</span>
                  <div style={{ ...styles.dashKpiIconWrap, backgroundColor: '#F0FDF4', color: '#15803D' }}>
                    <Layers size={18} />
                  </div>
                </div>
                <div style={styles.dashKpiValueRow}>
                  <h2 style={styles.dashKpiValue}>{stats.totalFamilies}</h2>
                  <span style={styles.dashKpiUnit}>Family Trees</span>
                </div>
                <div style={styles.dashKpiFooter}>
                  <ArrowRight size={12} color="#15803D" />
                  <span style={{ color: '#15803D', fontWeight: 600 }}>Family Registry (F1)</span>
                </div>
              </div>

              {/* Metric 4: Selected Period's Collections */}
              <div
                style={{ ...styles.dashKpiCard, borderTop: '3px solid #D97706', cursor: 'pointer' }}
                onClick={() => setActiveTab('reports')}
                title="Open Revenue Reports"
              >
                <div style={styles.dashKpiTop}>
                  <span style={styles.dashKpiLabel}>{periodLabel.toUpperCase()} COLLECTIONS</span>
                  <div style={{ ...styles.dashKpiIconWrap, backgroundColor: '#FEF3C7', color: '#B45309' }}>
                    <IndianRupee size={18} />
                  </div>
                </div>
                <div style={styles.dashKpiValueRow}>
                  <h2 style={styles.dashKpiValue}>₹{activeReceived.toLocaleString('en-IN')}</h2>
                </div>
                <div style={{ ...styles.dashKpiFooter, flexWrap: 'wrap', gap: '5px' }}>
                  <span style={{ backgroundColor: '#F1F5F9', color: '#334155', padding: '1px 6px', borderRadius: '4px', fontWeight: 600 }}>
                    Billed: ₹{activeCharge.toLocaleString('en-IN')}
                  </span>
                  <span style={{ backgroundColor: activeDue > 0 ? '#FEE2E2' : '#F1F5F9', color: activeDue > 0 ? '#B91C1C' : '#475569', padding: '1px 6px', borderRadius: '4px', fontWeight: 600 }}>
                    Due: ₹{activeDue.toLocaleString('en-IN')}
                  </span>
                  <span style={{ backgroundColor: '#ECFDF5', color: '#0D5C4E', padding: '1px 6px', borderRadius: '4px', fontWeight: 600 }}>
                    Ex. Income: ₹{activeCutIncome.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              {/* Metric 5: Total Clinic Dues */}
              <div
                style={{
                  ...styles.dashKpiCard,
                  borderTop: `3px solid ${stats.overallDue > 0 ? '#DC2626' : '#15803D'}`,
                  borderColor: stats.overallDue > 0 ? '#FCA5A5' : 'var(--border)',
                  backgroundColor: stats.overallDue > 0 ? '#FFF7F7' : 'var(--surface)',
                  cursor: 'pointer',
                }}
                onClick={() => setActiveTab('reports')}
                title="Review Outstanding Dues in Reports"
              >
                <div style={styles.dashKpiTop}>
                  <span style={styles.dashKpiLabel}>TOTAL CLINIC DUES</span>
                  <div
                    style={{
                      ...styles.dashKpiIconWrap,
                      backgroundColor: stats.overallDue > 0 ? '#FEE2E2' : '#F0FDF4',
                      color: stats.overallDue > 0 ? '#DC2626' : '#15803D',
                    }}
                  >
                    {stats.overallDue > 0 ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
                  </div>
                </div>
                <div style={styles.dashKpiValueRow}>
                  <h2
                    style={{
                      ...styles.dashKpiValue,
                      color: stats.overallDue > 0 ? '#B91C1C' : '#15803D',
                    }}
                  >
                    ₹{stats.overallDue.toLocaleString('en-IN')}
                  </h2>
                </div>
                <div style={styles.dashKpiFooter}>
                  <span>{stats.overallDue > 0 ? 'Pending patient recovery' : 'All accounts settled'}</span>
                </div>
              </div>
            </div>

            {/* 3. PRACTICE WORKSPACE (FULL WIDTH STACK) */}
            <div className="dash-workspace-grid" style={styles.dashWorkspaceGrid}>
              {/* Card A: Consultations & Collections Trend */}
              <div style={styles.dashCard}>
                <div style={styles.dashCardHeader}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <TrendingUp size={16} color="var(--primary)" />
                    <h3 style={styles.dashCardTitle}>
                      {selectedPeriod === 'thismonth'
                        ? 'This Month Consultations & Collections'
                        : selectedPeriod === 'custom'
                          ? `OPD Trend around ${periodLabel}`
                          : `${periodLabel} Consultations & Collections`}
                    </h3>
                  </div>
                  <span style={styles.dashCardBadge}>{periodLabel}</span>
                </div>

                <div style={styles.trendChartWrap}>
                  {last7Days.map((day, idx) => {
                    const heightPercent = Math.max(12, Math.round((day.count / maxDayCount) * 100));
                    const isHighlighted = idx === last7Days.length - 1;
                    return (
                      <div key={day.date} style={styles.trendCol}>
                        <div style={styles.trendBarContainer}>
                          <div
                            style={{
                              ...styles.trendBar,
                              height: `${heightPercent}%`,
                              background: isHighlighted
                                ? 'linear-gradient(180deg, #146B5C 0%, #0D5C4E 100%)'
                                : 'linear-gradient(180deg, #7CC9BA 0%, #56B5A2 100%)',
                            }}
                            title={`${day.date}: ${day.count} visits, ₹${day.received} collected`}
                          >
                            <span style={styles.trendBarVal}>{day.count}</span>
                          </div>
                        </div>
                        <span
                          style={{
                            ...styles.trendDayLabel,
                            fontWeight: isHighlighted ? 800 : 600,
                            color: isHighlighted ? 'var(--primary-dark)' : 'var(--text-muted)',
                          }}
                        >
                          {day.dayName}
                        </span>
                        <span style={styles.trendFeeLabel}>₹{day.received}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Card B: OPD Consultations Queue (Takes Full Width) */}
              <div style={{ ...styles.dashCard, width: '100%' }}>
                <div style={styles.dashCardHeader}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Stethoscope size={16} color="var(--primary)" />
                    <h3 style={styles.dashCardTitle}>OPD Consultations ({periodLabel})</h3>
                    <span style={styles.dashCountBadge}>{recentVisits.length} Visits</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('reports')}
                    style={styles.dashHeaderLink}
                  >
                    <span>All Reports</span>
                    <ChevronRight size={13} />
                  </button>
                </div>

                {recentVisits.length === 0 ? (
                  <div style={styles.dashEmptyState}>
                    <div style={styles.dashEmptyIcon}>
                      <Stethoscope size={28} color="var(--border)" strokeWidth={1.5} />
                    </div>
                    <p style={styles.dashEmptyTitle}>No Consultations Recorded for {periodLabel}</p>
                    <p style={styles.dashEmptyDesc}>
                      No patient case entries were found for this selected period filter.
                    </p>
                    <button
                      type="button"
                      style={styles.dashEmptyBtn}
                      onClick={() => {
                        setSelectedPatientId('');
                        setActiveTab('patient-record');
                      }}
                    >
                      <UserPlus size={14} />
                      <span>Start New Consultation (F4)</span>
                    </button>
                  </div>
                ) : (
                  <div style={styles.dashTableWrap}>
                    <table style={styles.dashTable}>
                      <thead>
                        <tr>
                          <th style={styles.dashTh}>Patient</th>
                          <th style={styles.dashTh}>Diagnosis / Complaint</th>
                          <th style={styles.dashTh}>Fee Status</th>
                          <th style={styles.dashTh}>Date / Time</th>
                          <th style={{ ...styles.dashTh, textAlign: 'right' }}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedOpdVisits.map((v, rIdx) => {
                          const pName = v.patientName || v.patient?.name || 'Walk-in Patient';
                          const pId = v.patientId || v.patient?.patientId || '-';
                          const feePaid = v.received !== undefined ? v.received : (v.fees?.amountReceived || 0);
                          const feeDue = v.due !== undefined ? v.due : (v.fees?.balanceDue || 0);
                          const complaint = v.complaint || v.clinicalNotes?.chiefComplaints || v.diagnosis || 'General OPD Consultation';
                          const dateStr = v.visitDate
                            ? new Date(v.visitDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
                            : '-';

                          return (
                            <tr
                              key={v._id}
                              style={{
                                ...styles.dashTr,
                                backgroundColor: rIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC',
                              }}
                            >
                              <td style={styles.dashTd}>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                  <strong style={{ fontSize: '13px', color: 'var(--text)' }}>{pName}</strong>
                                  <span style={{ fontSize: '11px', color: 'var(--primary)', fontWeight: 600 }}>
                                    PID: {pId}
                                  </span>
                                </div>
                              </td>
                              <td style={styles.dashTd}>
                                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                                  {complaint.length > 50 ? complaint.substring(0, 50) + '...' : complaint}
                                </span>
                              </td>
                              <td style={styles.dashTd}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#15803D' }}>
                                    ₹{feePaid}
                                  </span>
                                  {feeDue > 0 && (
                                    <span style={styles.dashDuePill}>Due: ₹{feeDue}</span>
                                  )}
                                </div>
                              </td>
                              <td style={styles.dashTd}>
                                <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>{dateStr}</span>
                              </td>
                              <td style={{ ...styles.dashTd, textAlign: 'right' }}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (v.patient?._id || v.patient?.patientId || v.patientId) {
                                      setSelectedPatientId(v.patientId || v.patient?.patientId || v.patient?._id);
                                    }
                                    setActiveTab('patient-record');
                                  }}
                                  style={styles.dashOpenCaseBtn}
                                  title="Open Patient Record"
                                >
                                  <span>Open Case</span>
                                  <ArrowUpRight size={12} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {recentVisits.length > OPD_PAGE_SIZE && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 14px',
                          borderTop: '1px solid var(--border)',
                          backgroundColor: '#F8FAFC',
                          flexWrap: 'wrap',
                          gap: '8px',
                        }}
                      >
                        <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                          Showing {opdStartIdx + 1}–{Math.min(opdStartIdx + OPD_PAGE_SIZE, recentVisits.length)} of {recentVisits.length} visits
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <button
                            type="button"
                            disabled={safeOpdPage <= 1}
                            onClick={() => setOpdPage((p) => Math.max(1, p - 1))}
                            style={{
                              padding: '4px 10px',
                              borderRadius: '6px',
                              border: '1px solid var(--border)',
                              backgroundColor: safeOpdPage <= 1 ? '#F1F5F9' : '#FFFFFF',
                              color: safeOpdPage <= 1 ? '#94A3B8' : 'var(--text)',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: safeOpdPage <= 1 ? 'not-allowed' : 'pointer',
                            }}
                          >
                            Prev
                          </button>
                          <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary-dark)', padding: '0 4px' }}>
                            Page {safeOpdPage} of {opdTotalPages}
                          </span>
                          <button
                            type="button"
                            disabled={safeOpdPage >= opdTotalPages}
                            onClick={() => setOpdPage((p) => Math.min(opdTotalPages, p + 1))}
                            style={{
                              padding: '4px 10px',
                              borderRadius: '6px',
                              border: '1px solid var(--border)',
                              backgroundColor: safeOpdPage >= opdTotalPages ? '#F1F5F9' : '#FFFFFF',
                              color: safeOpdPage >= opdTotalPages ? '#94A3B8' : 'var(--text)',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: safeOpdPage >= opdTotalPages ? 'not-allowed' : 'pointer',
                            }}
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      }

      case 'family-head':
      case 'add-member':
      case 'patient-record':
        // Rendered persistently outside the switch to preserve search, form, and clinical case data across tab switching
        return null;

      case 'recent-history':
        return (
          <div style={styles.tabContentContainer}>
            <RecentHistory
              onNavigateToNewCase={(patient) => {
                setPatientForNewCase({ ...patient, _navTs: Date.now() });
                setSelectedPatientId(patient.patientId || patient._id || '');
                setActiveTab('patient-record');
              }}
              onNavigateToEditCase={(visit) => {
                setVisitToEdit({ ...visit, _navTs: Date.now() });
                setActiveTab('patient-record');
              }}
              onNavigateToAddPatient={(prefilledName = '') => {
                setPatientForNewCase({
                  name: prefilledName || '',
                  patientId: 'NEW',
                  familyId: 'NEW',
                  isNewPatient: true,
                  totalDue: 0,
                  deposit: 0,
                });
                setSelectedPatientId('');
                setActiveTab('patient-record');
              }}
            />
          </div>
        );

      case 'cut-master':
        if (!isFinanceUnlocked) {
          return (
            <div style={styles.tabContentContainer}>
              <ProtectedTabLock
                tabName="Ex. Income"
                onUnlock={() => setIsFinanceUnlocked(true)}
                onCancel={() => setActiveTab('patient-record')}
              />
            </div>
          );
        }
        return (
          <div style={styles.tabContentContainer}>
            <CutMaster
              onLock={() => setIsFinanceUnlocked(false)}
              onNavigateToDashboard={() => setActiveTab('patient-record')}
            />
          </div>
        );

      case 'expense-master':
        if (!isFinanceUnlocked) {
          return (
            <div style={styles.tabContentContainer}>
              <ProtectedTabLock
                tabName="Expense Master"
                onUnlock={() => setIsFinanceUnlocked(true)}
                onCancel={() => setActiveTab('patient-record')}
              />
            </div>
          );
        }
        return (
          <div style={styles.tabContentContainer}>
            <ExpenseMaster
              onLock={() => setIsFinanceUnlocked(false)}
              onNavigateToDashboard={() => setActiveTab('patient-record')}
            />
          </div>
        );

      case 'master-data':
        return (
          <div style={styles.tabContentContainer}>
            <MasterDataManagement />
          </div>
        );

      case 'medical-certificate':
        return (
          <div style={styles.tabContentContainer}>
            <MedicalCertificate />
          </div>
        );

      case 'reports':
        if (!isFinanceUnlocked) {
          return (
            <div style={styles.tabContentContainer}>
              <ProtectedTabLock
                tabName="Reports & Due"
                onUnlock={() => setIsFinanceUnlocked(true)}
                onCancel={() => setActiveTab('patient-record')}
              />
            </div>
          );
        }
        return (
          <div style={styles.tabContentContainer}>
            <Reports
              onLock={() => setIsFinanceUnlocked(false)}
              onNavigateToPatient={(patientId) => {
                if (patientId) {
                  setSelectedPatientId(patientId);
                }
                setActiveTab('patient-record');
              }}
            />
          </div>
        );

      case 'doctor-profile':
        return (
          <div style={{ ...styles.tabContentContainer, overflowY: 'auto', paddingRight: '2px' }}>
            <DoctorProfile />
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className={isMobile ? 'cms-app-layout cms-mobile-layout' : 'cms-app-layout'} style={styles.layout}>
      {/* Top Header / Bar */}
      <header className={isMobile ? 'cms-navbar cms-navbar-mobile' : 'cms-navbar'} style={{
        ...styles.navbar,
        ...(isMobile ? { height: 'auto', flexWrap: 'wrap', padding: '8px 12px', gap: '8px' } : {}),
      }}>
        <div style={{ ...styles.navBrand, ...(isMobile ? { width: '100%', justifyContent: 'space-between' } : {}) }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <button
              type="button"
              onClick={isMobile ? () => setMobileMenuOpen(true) : toggleSidebar}
              style={styles.navToggleBtn}
              title={isMobile ? 'Open Navigation Menu' : (isSidebarCollapsed ? 'Show Navigation Menu (Alt+B)' : 'Hide Navigation Menu (Alt+B)')}
            >
              {isMobile ? (
                <Menu size={18} color="var(--primary)" />
              ) : isSidebarCollapsed ? (
                <PanelLeftOpen size={17} color="var(--primary)" />
              ) : (
                <PanelLeftClose size={17} color="var(--primary)" />
              )}
              {!isMobile && (
                <span style={styles.navToggleBtnText}>
                  {isSidebarCollapsed ? 'Show' : 'Hide'}
                </span>
              )}
            </button>

            <div
              style={{
                ...styles.brandIcon,
                backgroundColor: 'transparent',
                padding: 0,
                overflow: 'hidden',
                ...(isMobile ? { width: '34px', height: '34px', borderRadius: '50%' } : { width: '40px', height: '40px', borderRadius: '50%' }),
              }}
            >
              <img
                src="/icons/logo.png?v=6"
                alt="Medicure"
                style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
              />
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ ...styles.brandTitle, ...(isMobile ? { fontSize: '0.95rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '175px' } : {}) }}>
                {doctor?.clinicName || 'Medicure'}
              </h2>
              {!isMobile && doctor?.clinicTagline && (
                <span style={styles.brandSub}>{doctor.clinicTagline}</span>
              )}
            </div>
          </div>

          {isMobile && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
              {renderSyncStatusBadge()}
              {installPrompt && (
                <button
                  type="button"
                  onClick={handleInstallPWA}
                  className="cms-pwa-install-btn"
                  title="Install Medicure App"
                >
                  <Download size={13} />
                  <span>Install</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab('doctor-profile')}
                style={{ ...styles.avatarCircle, width: '30px', height: '30px', fontSize: '0.78rem', border: 'none', cursor: 'pointer' }}
                title="Doctor Profile"
              >
                {doctor?.name?.charAt(0) || 'D'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                style={{ ...styles.logoutBtn, padding: '6px 8px' }}
                title="Sign Out"
              >
                <LogOut size={15} />
              </button>
            </div>
          )}
        </div>

        {/* Universal Search with '/' Shortcut & Rich Live Results */}
        <div
          ref={searchWrapRef}
          style={{
            ...styles.searchContainer,
            ...(isMobile ? { width: '100%', maxWidth: '100%', margin: 0, order: 3 } : {}),
          }}
        >
          <Search size={16} color="var(--text-muted)" style={styles.searchIcon} />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Universal Search: Patient, FAM ID, Patient ID"
            value={searchQuery}
            onFocus={() => {
              if (searchResults.length > 0) setShowSearchDropdown(true);
            }}
            onChange={(e) => handleUniversalSearchChange(e.target.value)}
            onKeyDown={(e) => {
              const list = Array.isArray(searchResults) ? searchResults : [];
              if (e.key === 'ArrowDown') {
                if (list.length > 0) {
                  e.preventDefault();
                  if (!showSearchDropdown) setShowSearchDropdown(true);
                  setSearchHighlightIndex((prev) => (prev < list.length - 1 ? prev + 1 : 0));
                }
              } else if (e.key === 'ArrowUp') {
                if (list.length > 0) {
                  e.preventDefault();
                  if (!showSearchDropdown) setShowSearchDropdown(true);
                  setSearchHighlightIndex((prev) => (prev > 0 ? prev - 1 : list.length - 1));
                }
              } else if (e.key === 'Enter') {
                if (list.length > 0) {
                  e.preventDefault();
                  const chosen = list[searchHighlightIndex] || list[0];
                  if (chosen) {
                    setShowSearchDropdown(false);
                    setSearchQuery('');
                    setSelectedPatientId(chosen.patientId || chosen._id);
                    setActiveTab('patient-record');
                  }
                } else if (searchQuery.trim()) {
                  // If patient not found and doctor presses Enter, auto-open Patient Record with entered name
                  e.preventDefault();
                  const newName = searchQuery.trim().toUpperCase();
                  setShowSearchDropdown(false);
                  setSearchQuery('');
                  setSelectedPatientId('');
                  setPatientForNewCase({
                    name: newName,
                    patientId: 'NEW',
                    familyId: 'NEW',
                    isNewPatient: true,
                    totalDue: 0,
                    deposit: 0,
                  });
                  setActiveTab('patient-record');
                }
              } else if (e.key === 'Escape') {
                setShowSearchDropdown(false);
              }
            }}
            style={styles.searchInput}
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchResults([]);
                setShowSearchDropdown(false);
              }}
              style={styles.clearSearchBtn}
              title="Clear search"
            >
              <X size={14} color="var(--text-muted)" />
            </button>
          ) : (
            <span style={styles.searchShortcutBadge}>/</span>
          )}

          {/* Instant Universal Search Dropdown: Clean list of matched patients */}
          {showSearchDropdown && searchQuery.trim() && (() => {
            const list = Array.isArray(searchResults) ? searchResults : [];

            return (
              <div style={styles.globalSearchDropdown}>
                {isSearching && list.length === 0 ? (
                  <div style={styles.searchDropdownMessage}>
                    <div style={styles.searchLoadingSpinner} />
                    <span>Searching database...</span>
                  </div>
                ) : list.length === 0 ? (
                  <div style={styles.searchEmptyContainer}>
                    <p style={styles.searchEmptyTitle}>
                      No matching patients found for "{searchQuery}"
                    </p>
                  </div>
                ) : (
                  <div style={styles.searchResultsList}>
                    {list.map((m, idx) => {
                      const relationLabel = m.isHead
                        ? 'Head'
                        : m.relation || 'Member';
                      const displayPid =
                        m.patientId || (m._id ? String(m._id).slice(-4) : 'PID');

                      // Filter real allergies: ignore empty, NONE, NIL, NO
                      const rawAllergies = Array.isArray(m.allergies)
                        ? m.allergies
                        : (m.allergies ? [m.allergies] : []);
                      const realAllergies = rawAllergies
                        .filter((a) => a && typeof a === 'string' && a.trim() && !['NONE', 'NIL', 'NO', 'NA', 'NO ALLERGIES'].includes(a.trim().toUpperCase()));

                      // Only include fields that were actually written/entered:
                      const detailItems = [];
                      if (m.age && String(m.age).trim() && String(m.age).trim() !== '-') {
                        detailItems.push(`Age ${String(m.age).trim()}`);
                      }
                      if (
                        m.gender &&
                        String(m.gender).trim() &&
                        !['NOT SPECIFIED', 'UNKNOWN', '-', 'NOT_SPECIFIED'].includes(String(m.gender).trim().toUpperCase())
                      ) {
                        detailItems.push(String(m.gender).trim());
                      }
                      if (m.phone && String(m.phone).trim() && String(m.phone).trim() !== '-') {
                        detailItems.push(String(m.phone).trim());
                      }
                      const areaVal = m.area || m.family?.area || '';
                      if (areaVal && areaVal.trim() && areaVal.trim() !== '-') {
                        detailItems.push(areaVal.trim());
                      }

                      const isHighlighted = idx === searchHighlightIndex;

                      return (
                        <div
                          key={m._id || m.patientId}
                          onClick={() => {
                            setShowSearchDropdown(false);
                            setSearchQuery('');
                            setSelectedPatientId(m.patientId || m._id);
                            setActiveTab('patient-record');
                          }}
                          onMouseEnter={() => setSearchHighlightIndex(idx)}
                          style={{
                            ...styles.uniMemberCard,
                            backgroundColor: isHighlighted ? 'var(--primary-soft)' : '#FFFFFF',
                            borderLeft: isHighlighted ? '4px solid var(--primary)' : '4px solid transparent',
                            boxShadow: isHighlighted ? '0 2px 8px rgba(20, 107, 92, 0.12)' : 'none',
                          }}
                          title={`Click or press Enter to open Patient Record for ${m.name}`}
                        >
                          <div style={styles.uniMemberLeft}>
                            <div style={styles.uniMemberNameRow}>
                              <span style={styles.uniMemberName}>{m.name}</span>
                              <span style={styles.uniMemberRelation}>
                                ({relationLabel})
                              </span>
                            </div>
                            <div style={styles.uniMemberDetails}>
                              {detailItems.map((item, dIdx) => (
                                <React.Fragment key={dIdx}>
                                  {dIdx > 0 && <span>&bull;</span>}
                                  <span>{item}</span>
                                </React.Fragment>
                              ))}

                              {Number(m.totalDue || 0) > 0 && (
                                <>
                                  {detailItems.length > 0 && <span>&bull;</span>}
                                  <span style={{ color: '#DC2626', fontWeight: 700 }}>Due: ₹{m.totalDue}</span>
                                </>
                              )}

                              {realAllergies.length > 0 && (
                                <>
                                  {(detailItems.length > 0 || Number(m.totalDue || 0) > 0) && <span>&bull;</span>}
                                  <span style={styles.uniMemberAllergy}>
                                    ALLERGY: {realAllergies.join(', ')}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div style={styles.uniMemberRight}>
                            <button
                              type="button"
                              style={styles.uniPatientIdBtn}
                              onClick={(e) => {
                                e.stopPropagation();
                                setShowSearchDropdown(false);
                                setSearchQuery('');
                                setSelectedPatientId(m.patientId || m._id);
                                setActiveTab('patient-record');
                              }}
                            >
                              <span>{displayPid}</span>
                              <ArrowRight size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Doctor Badge, PWA Install & Sign Out (Desktop) */}
        {!isMobile && (
          <div style={styles.navActions}>
            {/* Offline & Pending Sync Indicator */}
            {renderSyncStatusBadge()}

            {/* PWA App Install Button */}
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallPWA}
                style={styles.pwaInstallNavBtn}
                title="Install Medicure as a desktop/mobile native app"
              >
                <Download size={13} />
                <span>Install App</span>
              </button>
            )}

            {/* Quick Lock / Unlock Status Toggle for Financial Data */}
            {isFinanceUnlocked ? (
              <button
                type="button"
                onClick={() => setIsFinanceUnlocked(false)}
                style={styles.navLockActionBtn}
                title="Lock sensitive financial tabs (Expense Master, Ex. Income, Dashboard)"
              >
                <Lock size={12} color="#F59E0B" />
                <span>Lock Tabs</span>
              </button>
            ) : (
              <div
                style={styles.navLockedIndicator}
                title="Confidential financial & practice data is currently locked with doctor password"
              >
                <Lock size={12} color="#92400E" />
                <span>Financial Locked</span>
              </div>
            )}

            <div
              style={{ ...styles.doctorBadge, cursor: 'pointer' }}
              onClick={() => setActiveTab('doctor-profile')}
              title="View & Edit Doctor Profile and Login Credentials (F8)"
            >
              <div style={styles.avatarCircle}>
                {doctor?.name?.charAt(0) || 'D'}
              </div>
              <div style={styles.doctorInfo}>
                <span style={styles.doctorName}>{doctor?.name || 'Dr. Dhyey'}</span>
                <span style={styles.doctorSpecialty}>{doctor?.specialization || 'Physician'}</span>
              </div>
            </div>

            <button onClick={handleLogout} style={styles.logoutBtn} title="Sign Out">
              <LogOut size={16} />
            </button>
          </div>
        )}
      </header>

      {/* Mobile Slide-Over Navigation Drawer */}
      {isMobile && mobileMenuOpen && (
        <div className="cms-mobile-drawer-backdrop" onClick={() => setMobileMenuOpen(false)}>
          <aside className="cms-mobile-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="cms-mobile-drawer-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ ...styles.brandIcon, width: '36px', height: '36px', backgroundColor: 'transparent', padding: 0, overflow: 'hidden' }}>
                  <img src="/icons/logo.png?v=6" alt="Medicure" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
                </div>
                <div>
                  <div style={{ fontWeight: 800, fontSize: '0.95rem', color: '#0F172A' }}>
                    {doctor?.clinicName || 'Medicure'}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 600 }}>
                    {doctor?.name || 'Dr. Dhyey'} &bull; {doctor?.specialization || 'Physician'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="cms-mobile-drawer-close"
                aria-label="Close Menu"
              >
                <X size={18} />
              </button>
            </div>

            <div className="cms-mobile-drawer-list">
              {SIDEBAR_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                const isProtected = ['dashboard', 'cut-master', 'expense-master'].includes(tab.id);
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className={`cms-mobile-drawer-item ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      if (tab.id === 'patient-record') setSelectedPatientId('');
                      setActiveTab(tab.id);
                      setMobileMenuOpen(false);
                    }}
                  >
                    <Icon size={18} />
                    <span style={{ flex: 1, textAlign: 'left' }}>{tab.label}</span>
                    {isProtected && !isFinanceUnlocked && <Lock size={13} color="#D97706" />}
                  </button>
                );
              })}
            </div>

            <div className="cms-mobile-drawer-footer">
              {installPrompt && (
                <button
                  type="button"
                  onClick={() => {
                    handleInstallPWA();
                    setMobileMenuOpen(false);
                  }}
                  className="cms-pwa-install-btn"
                  style={{ width: '100%', justifyContent: 'center', padding: '9px 12px', marginBottom: '8px' }}
                >
                  <Download size={15} />
                  <span>Install PWA App</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleLogout}
                style={{ ...styles.logoutBtn, width: '100%', justifyContent: 'center', padding: '9px 12px' }}
              >
                <LogOut size={16} />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Body (Sidebar + Content Area) */}
      <div className={isMobile ? 'cms-mobile-body' : ''} style={styles.body}>
        {/* Exact Tab Navigation Sidebar (Desktop only) */}
        {!isMobile && (!isSidebarCollapsed ? (
          <>
            <SidebarTabs
              activeTab={activeTab}
              onSelectTab={handleSelectTab}
              width={sidebarWidth}
              isFinanceLocked={!isFinanceUnlocked}
              navShortcuts={navShortcuts}
            />

            {/* DRAGGER AT BORDER: Resize Sidebar */}
            <div
              onMouseDown={() => setIsDraggingSidebar(true)}
              title="Drag left/right to resize sidebar"
              style={{
                ...styles.sidebarDragger,
                backgroundColor: isDraggingSidebar ? 'var(--primary)' : 'transparent',
              }}
            >
              <div style={styles.draggerGripLine} />
            </div>
          </>
        ) : (
          /* Sleek Collapsed Strip: 1-click restore button */
          <div style={styles.collapsedSidebarStrip}>
            {/* <button
              type="button"
              onClick={toggleSidebar}
              style={styles.floatingShowSidebarBtn}
              title="Expand Navigation Menu (Alt+B)"
            >
              <PanelLeftOpen size={15} color="var(--primary)" />
              <span style={styles.verticalNavLabel}>MENU</span>
            </button> */}
          </div>
        ))}

        {/* Content Pane */}
        <main
          className={isMobile ? 'cms-main-content cms-main-mobile' : 'cms-main-content'}
          style={{
            ...styles.mainContent,
            width: isMobile ? '100%' : (isSidebarCollapsed ? 'calc(100% - 28px)' : `calc(100% - ${sidebarWidth}px)`),
            padding: isMobile
              ? (activeTab === 'patient-record' || activeTab === 'recent-history' ? '4px 4px 76px 4px' : '10px 10px 80px 10px')
              : (activeTab === 'patient-record' || activeTab === 'recent-history' ? '2px 4px' : '6px 8px'),
          }}
        >
          {/* PatientRecord is ALWAYS kept alive in the DOM so clinical case entry 100% persists across tab switches */}
          <div
            style={{
              ...styles.tabContentContainer,
              display: activeTab === 'patient-record' ? 'flex' : 'none',
              height: '100%',
              width: '100%',
              flexDirection: 'column',
              padding: 0,
              gap: 0,
            }}
          >
            <PatientRecord
              selectedPatientId={selectedPatientId}
              onNavigateToAddMember={() => setActiveTab('add-member')}
              isActiveTab={activeTab === 'patient-record'}
              initialPatientForNewCase={patientForNewCase}
              initialVisitToEdit={visitToEdit}
              onClearNavigationCase={() => {
                setPatientForNewCase(null);
                setVisitToEdit(null);
              }}
            />
          </div>

          {/* FamilyHeadRegistration is kept alive in the DOM so search & form state persist across tab switches */}
          <div
            style={{
              ...styles.tabContentContainer,
              display: activeTab === 'family-head' ? 'flex' : 'none',
            }}
          >
            <FamilyHeadRegistration
              onNavigateToAddMember={(famId) => {
                if (famId) setSelectedFamilyId(famId);
                setActiveTab('add-member');
              }}
              onNavigateToPatient={(patientId) => {
                if (patientId) setSelectedPatientId(patientId);
                setActiveTab('patient-record');
              }}
            />
          </div>

          {/* AddMember is kept alive in the DOM so search & form state persist across tab switches */}
          <div
            style={{
              ...styles.tabContentContainer,
              display: activeTab === 'add-member' ? 'flex' : 'none',
            }}
          >
            <AddMember
              initialFamilyId={selectedFamilyId}
              onProceedToCaseEntry={(patient) => {
                if (patient) {
                  setSelectedPatientId(patient.patientId || patient._id);
                }
                setActiveTab('patient-record');
              }}
              onNavigateToFamilyHead={() => setActiveTab('family-head')}
            />
          </div>

          {renderTabContent()}
        </main>
      </div>

      {/* Mobile PWA Bottom Navigation Bar */}
      {isMobile && (
        <nav className="cms-mobile-bottom-nav" aria-label="Primary Mobile Navigation">
          {[
            { id: 'dashboard', label: 'Home', icon: Columns2 },
            { id: 'patient-record', label: 'Case', icon: Contact },
            { id: 'recent-history', label: 'History', icon: History },
            { id: 'reports', label: 'Reports', icon: TrendingUp },
          ].map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`cms-mobile-bottom-btn ${isActive ? 'active' : ''}`}
                onClick={() => {
                  if (item.id === 'patient-record') setSelectedPatientId('');
                  setActiveTab(item.id);
                }}
              >
                <div className="cms-mobile-bottom-pill">
                  <Icon size={19} />
                </div>
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`cms-mobile-bottom-btn ${mobileMenuOpen ? 'active' : ''}`}
            onClick={() => setMobileMenuOpen(true)}
          >
            <div className="cms-mobile-bottom-pill">
              <Menu size={19} />
            </div>
            <span>More</span>
          </button>
        </nav>
      )}

      {/* Re-authenticate to Sync Modal (when doctor logged in offline and internet is restored) */}
      {syncReauthOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10000,
            padding: '16px',
          }}
        >
          <form
            onSubmit={handleSyncReauthSubmit}
            style={{
              width: '100%',
              maxWidth: '400px',
              backgroundColor: '#FFFFFF',
              borderRadius: '12px',
              padding: '22px',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: '15px', color: 'var(--text)' }}>
                Internet Restored · Sync Offline Records
              </strong>
              <button
                type="button"
                onClick={() => setSyncReauthOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={18} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--text-muted)' }}>
              You worked in offline mode ({pendingSyncCount} pending change{pendingSyncCount === 1 ? '' : 's'}). Enter your password for <strong>{doctor?.username}</strong> to sync to the database and refresh.
            </p>
            {syncReauthError && (
              <div style={{ padding: '8px 10px', backgroundColor: '#FEF2F2', color: '#991B1B', borderRadius: '6px', fontSize: '12px' }}>
                {syncReauthError}
              </div>
            )}
            <input
              type="password"
              required
              autoFocus
              placeholder="Enter doctor password"
              value={syncReauthPassword}
              onChange={(e) => setSyncReauthPassword(e.target.value)}
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                fontSize: '13.5px',
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setSyncReauthOpen(false)}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: '1px solid var(--border)',
                  background: '#FFFFFF',
                  cursor: 'pointer',
                }}
              >
                Later
              </button>
              <button
                type="submit"
                disabled={syncReauthLoading}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: 'var(--primary)',
                  color: '#FFFFFF',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {syncReauthLoading ? 'Syncing...' : 'Verify & Sync'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const styles = {
  layout: {
    height: '100vh',
    maxHeight: '100vh',
    backgroundColor: 'var(--bg)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  navbar: {
    height: '46px',
    backgroundColor: 'var(--surface)',
    borderBottom: '1px solid var(--border)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 16px',
    boxShadow: 'var(--shadow-sm)',
    position: 'sticky',
    top: 0,
    zIndex: 1000,
  },
  navBrand: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0,
  },
  navToggleBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '5px 9px',
    backgroundColor: '#F0FDF9',
    border: '1px solid #CCFBF1',
    borderRadius: '6px',
    cursor: 'pointer',
    color: 'var(--primary-dark)',
    fontSize: '0.75rem',
    fontWeight: 700,
    transition: 'all 0.15s ease',
    marginRight: '4px',
  },
  navToggleBtnText: {
    display: 'inline-block',
    letterSpacing: '0.01em',
  },
  collapsedSidebarStrip: {
    width: '28px',
    backgroundColor: 'var(--surface)',
    borderRight: '1px solid var(--border)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    paddingTop: '8px',
    zIndex: 5,
    userSelect: 'none',
  },
  floatingShowSidebarBtn: {
    width: '24px',
    padding: '8px 2px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    backgroundColor: '#F0FDF9',
    border: '1px solid #99F6E4',
    borderRadius: '4px',
    cursor: 'pointer',
    color: 'var(--primary)',
  },
  verticalNavLabel: {
    fontSize: '9px',
    fontWeight: 800,
    letterSpacing: '1px',
    writingMode: 'vertical-rl',
    transform: 'rotate(180deg)',
    color: 'var(--primary-dark)',
  },
  brandIcon: {
    width: '30px',
    height: '30px',
    borderRadius: '7px',
    backgroundColor: 'var(--primary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: '0.96rem',
    fontWeight: 700,
    color: 'var(--text)',
    letterSpacing: '-0.01em',
  },
  brandSub: {
    fontSize: '0.68rem',
    color: 'var(--text-muted)',
  },
  searchContainer: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    flex: '1 1 200px',
    maxWidth: '420px',
    minWidth: '160px',
    margin: '0 12px',
    zIndex: 1100,
  },
  searchIcon: {
    position: 'absolute',
    left: '10px',
    pointerEvents: 'none',
  },
  searchInput: {
    width: '100%',
    height: '34px',
    padding: '0 32px 0 32px',
    backgroundColor: 'var(--surface-alt)',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    fontSize: '0.80rem',
    color: 'var(--text)',
    outline: 'none',
    transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
  },
  clearSearchBtn: {
    position: 'absolute',
    right: '8px',
    background: 'none',
    border: 'none',
    padding: '4px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '4px',
  },
  searchShortcutBadge: {
    position: 'absolute',
    right: '10px',
    backgroundColor: 'var(--surface)',
    border: '1px solid var(--border)',
    borderRadius: '4px',
    padding: '1px 5px',
    fontSize: '0.68rem',
    fontWeight: 600,
    color: 'var(--text-muted)',
    pointerEvents: 'none',
  },
  globalSearchDropdown: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    left: 0,
    width: '580px',
    maxWidth: '90vw',
    maxHeight: '480px',
    overflowY: 'auto',
    backgroundColor: '#FFFFFF',
    border: '1.5px solid #146B5C',
    borderRadius: '10px',
    boxShadow: '0 20px 40px -4px rgba(0, 0, 0, 0.35), 0 8px 16px -4px rgba(0, 0, 0, 0.2)',
    zIndex: 1200,
    display: 'flex',
    flexDirection: 'column',
  },
  searchDropdownHeader: {
    padding: '10px 14px',
    backgroundColor: '#F8FAFC',
    borderBottom: '1px solid #E2E8F0',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    position: 'sticky',
    top: 0,
    zIndex: 5,
  },
  searchDropdownHeaderLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  searchDropdownHeaderTitle: {
    fontSize: '0.80rem',
    fontWeight: 700,
    color: '#0F172A',
  },
  searchDropdownHeaderRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  searchCountsBadge: {
    fontSize: '0.70rem',
    fontWeight: 600,
    backgroundColor: '#E6F4EA',
    color: '#146B5C',
    padding: '2px 8px',
    borderRadius: '12px',
  },
  closeDropdownBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: '#64748B',
    padding: '2px',
    display: 'flex',
    alignItems: 'center',
  },
  searchDropdownMessage: {
    padding: '24px 16px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10px',
    fontSize: '0.80rem',
    color: '#64748B',
  },
  searchLoadingSpinner: {
    width: '16px',
    height: '16px',
    border: '2px solid #E2E8F0',
    borderTopColor: '#146B5C',
    borderRadius: '50%',
    animation: 'spin 0.7s linear infinite',
  },
  searchEmptyContainer: {
    padding: '24px 16px',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
  },
  searchEmptyTitle: {
    fontSize: '0.84rem',
    fontWeight: 600,
    color: '#334155',
    margin: 0,
  },
  searchEmptyHint: {
    fontSize: '0.74rem',
    color: '#64748B',
    margin: '4px 0 6px 0',
  },
  searchSuggestionsPills: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
    justifyContent: 'center',
    maxWidth: '440px',
  },
  suggestionPill: {
    fontSize: '0.68rem',
    fontWeight: 600,
    backgroundColor: '#F1F5F9',
    color: '#475569',
    padding: '3px 8px',
    borderRadius: '12px',
    border: '1px solid #E2E8F0',
  },
  searchResultsList: {
    padding: '4px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  uniMemberCard: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 14px',
    backgroundColor: '#F0FDF4',
    border: '1px solid #6EE7B7',
    borderRadius: '8px',
    cursor: 'pointer',
    transition: 'background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease',
  },
  uniFirstMatchCard: {
    border: '1.5px solid #146B5C',
    boxShadow: '0 2px 6px rgba(20, 107, 92, 0.12)',
  },
  uniMemberLeft: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  uniMemberNameRow: {
    display: 'flex',
    alignItems: 'center',
  },
  uniMemberName: {
    fontSize: '0.88rem',
    fontWeight: 800,
    color: '#0F172A',
    letterSpacing: '0.2px',
  },
  uniMemberRelation: {
    fontSize: '0.80rem',
    color: '#64748B',
    fontWeight: 500,
    marginLeft: '6px',
  },
  uniDirectMatchBadge: {
    fontSize: '0.64rem',
    fontWeight: 700,
    backgroundColor: '#10B981',
    color: '#FFFFFF',
    padding: '2px 7px',
    borderRadius: '4px',
    letterSpacing: '0.4px',
    marginLeft: '10px',
  },
  uniMemberDetails: {
    fontSize: '0.76rem',
    color: '#64748B',
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '5px',
  },
  uniMemberAllergy: {
    color: '#B91C1C',
    fontWeight: 700,
    backgroundColor: '#FEE2E2',
    padding: '1px 5px',
    borderRadius: '3px',
    fontSize: '0.72rem',
    border: '1px solid #FECACA',
  },
  uniMemberRight: {
    display: 'flex',
    alignItems: 'center',
  },
  uniPatientIdBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    backgroundColor: '#146B5C',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: '6px',
    padding: '6px 12px',
    fontSize: '0.80rem',
    fontWeight: 700,
    cursor: 'pointer',
    letterSpacing: '0.3px',
  },
  navActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0,
  },
  pwaInstallNavBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    backgroundColor: '#E6F4EA',
    color: '#0E5C4E',
    border: '1px solid #A7F3D0',
    borderRadius: '6px',
    padding: '4px 10px',
    fontSize: '0.78rem',
    fontWeight: 700,
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
  offlineStatusPill: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    backgroundColor: '#FEF3C7',
    color: '#92400E',
    border: '1px solid #FDE68A',
    borderRadius: '6px',
    padding: '3px 8px',
    fontSize: '0.72rem',
    fontWeight: 700,
  },
  offlineDot: {
    width: '7px',
    height: '7px',
    borderRadius: '50%',
    backgroundColor: '#D97706',
  },
  doctorBadge: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '3px 8px',
    backgroundColor: 'var(--surface-alt)',
    borderRadius: '6px',
    border: '1px solid var(--border)',
  },
  avatarCircle: {
    width: '26px',
    height: '26px',
    borderRadius: '50%',
    backgroundColor: 'var(--primary-soft)',
    color: 'var(--primary-dark)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 700,
    fontSize: '0.8rem',
  },
  doctorInfo: {
    display: 'flex',
    flexDirection: 'column',
  },
  doctorName: {
    fontSize: '0.78rem',
    fontWeight: 600,
    color: 'var(--text)',
  },
  doctorSpecialty: {
    fontSize: '0.66rem',
    color: 'var(--text-muted)',
  },
  logoutBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    padding: '5px 10px',
    backgroundColor: 'var(--surface-alt)',
    color: 'var(--danger)',
    borderRadius: '6px',
    border: '1px solid var(--danger-soft)',
    fontSize: '0.76rem',
    fontWeight: 600,
  },
  body: {
    display: 'flex',
    flex: 1,
    height: 'calc(100vh - 46px)',
    minHeight: 0,
    overflow: 'hidden',
  },
  sidebarDragger: {
    width: '6px',
    cursor: 'col-resize',
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    transition: 'background-color 0.15s ease',
    flexShrink: 0,
    zIndex: 5,
  },
  draggerGripLine: {
    width: '2px',
    height: '28px',
    borderRadius: '1px',
    backgroundColor: 'var(--border)',
  },
  mainContent: {
    flex: 1,
    height: '100%',
    minHeight: 0,
    padding: '8px 12px',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    boxSizing: 'border-box',
  },
  tabContentContainer: {
    width: '100%',
    height: '100%',
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    overflow: 'hidden',
  },
  // --- DYNAMIC LIVE CLINICAL DASHBOARD STYLES ---
  dashFilterCard: {
    backgroundColor: '#FFFFFF',
    border: '1px solid #E2E8F0',
    borderRadius: '12px',
    padding: '8px 16px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: '12px',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
  },
  dashFilterTitleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  dashFilterIconBadge: {
    width: '28px',
    height: '28px',
    borderRadius: '6px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dashFilterHeading: {
    fontSize: '1.02rem',
    fontWeight: 800,
    color: '#0D5C4E',
    letterSpacing: '-0.01em',
  },
  dashPeriodPillTrack: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    backgroundColor: '#EDF5F2',
    borderRadius: '24px',
    padding: '3px 4px',
    border: '1px solid #E2EBE7',
  },
  dashPeriodPill: {
    border: 'none',
    fontSize: '0.82rem',
    cursor: 'pointer',
    borderRadius: '20px',
    padding: '4px 14px',
    transition: 'all 0.15s ease',
  },
  dashPeriodPillActive: {
    backgroundColor: '#FFFFFF',
    color: '#0D5C4E',
    fontWeight: 700,
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.08)',
  },
  dashPeriodPillInactive: {
    backgroundColor: 'transparent',
    color: '#475569',
    fontWeight: 600,
  },
  dashDatePillWrapper: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
  },
  dashDatePillBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '4px 12px',
    borderRadius: '20px',
    border: '1px solid #CBD5E1',
    backgroundColor: '#FFFFFF',
    cursor: 'pointer',
    fontSize: '0.82rem',
    fontWeight: 700,
    color: '#1E293B',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)',
    transition: 'all 0.15s ease',
  },
  dashDatePillText: {
    fontVariantNumeric: 'tabular-nums',
  },
  hiddenNativeDateInput: {
    position: 'absolute',
    opacity: 0,
    width: 0,
    height: 0,
    pointerEvents: 'none',
  },
  dashHeroBanner: {
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--border)',
    borderRadius: '10px',
    padding: '12px 16px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    boxShadow: 'var(--shadow-sm)',
    flexWrap: 'wrap',
    gap: '12px',
  },
  dashHeroLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
  },
  dashHeroIcon: {
    width: '42px',
    height: '42px',
    borderRadius: '10px',
    backgroundColor: 'var(--primary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 2px 8px rgba(20, 107, 92, 0.25)',
    flexShrink: 0,
  },
  dashHeroGreetingRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flexWrap: 'wrap',
  },
  dashHeroHeading: {
    fontSize: '1.25rem',
    fontWeight: 800,
    color: 'var(--text)',
    letterSpacing: '-0.01em',
    margin: 0,
    lineHeight: 1.2,
  },
  dashHeroLiveBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '3px 8px',
    borderRadius: '12px',
    backgroundColor: '#F0FDF4',
    border: '1px solid #86EFAC',
    color: '#15803D',
    fontSize: '0.68rem',
    fontWeight: 700,
    letterSpacing: '0.4px',
    textTransform: 'uppercase',
  },
  livePulseDot: {
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    backgroundColor: '#16A34A',
  },
  dashHeroSub: {
    fontSize: '0.78rem',
    color: 'var(--text-muted)',
    marginTop: '3px',
    marginBottom: 0,
  },
  dashHeroRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  dashRefreshBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 12px',
    backgroundColor: 'var(--surface-alt)',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    fontSize: '0.74rem',
    fontWeight: 600,
    color: 'var(--text)',
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
  dashLockHeroBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 12px',
    backgroundColor: '#0F172A',
    border: '1px solid #1E293B',
    borderRadius: '6px',
    fontSize: '0.74rem',
    fontWeight: 700,
    color: '#FFFFFF',
    cursor: 'pointer',
    transition: 'all 0.15s ease',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.15)',
  },
  navLockActionBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '5px 10px',
    backgroundColor: '#0F172A',
    border: '1px solid #1E293B',
    borderRadius: '6px',
    fontSize: '0.73rem',
    fontWeight: 700,
    color: '#FFFFFF',
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
  navLockedIndicator: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    padding: '4px 9px',
    backgroundColor: '#FEF3C7',
    border: '1px solid #FDE68A',
    borderRadius: '6px',
    fontSize: '0.72rem',
    fontWeight: 700,
    color: '#92400E',
  },

  // 5 Top KPI Cards Grid
  dashKpiGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
    gap: '12px',
  },
  dashKpiCard: {
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--border)',
    borderRadius: '12px',
    padding: '14px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.05)',
    transition: 'transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease',
  },
  dashKpiTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dashKpiLabel: {
    fontSize: '0.66rem',
    fontWeight: 700,
    color: 'var(--text-muted)',
    letterSpacing: '0.5px',
    textTransform: 'uppercase',
  },
  dashKpiIconWrap: {
    width: '28px',
    height: '28px',
    borderRadius: '7px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dashKpiValueRow: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '6px',
    marginTop: '2px',
  },
  dashKpiValue: {
    fontSize: '1.35rem',
    fontWeight: 800,
    color: 'var(--text)',
    letterSpacing: '-0.02em',
    lineHeight: 1,
    margin: 0,
  },
  dashKpiUnit: {
    fontSize: '0.72rem',
    color: 'var(--text-muted)',
    fontWeight: 600,
  },
  dashKpiFooter: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: '0.70rem',
    color: 'var(--text-muted)',
    marginTop: '4px',
  },

  // Quick Action Shortcut Bar
  dashShortcutBar: {
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    padding: '8px 12px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    flexWrap: 'wrap',
  },
  dashShortcutTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '0.74rem',
    fontWeight: 700,
    color: 'var(--text)',
    textTransform: 'uppercase',
    letterSpacing: '0.4px',
  },
  dashShortcutPills: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  dashShortcutPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 10px',
    backgroundColor: 'var(--surface-alt)',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    fontSize: '0.72rem',
    fontWeight: 600,
    color: 'var(--text)',
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
  dashKeyBadge: {
    padding: '1px 5px',
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--border)',
    borderRadius: '3px',
    fontSize: '0.64rem',
    fontWeight: 700,
    color: 'var(--primary-dark)',
  },

  // Full-Width Practice Workspace Stack
  dashWorkspaceGrid: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    width: '100%',
  },
  recentPatientsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
    gap: '8px',
  },
  dashLeftCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    minHeight: 0,
  },
  dashRightCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    minHeight: 0,
  },

  // Shared Cards
  dashCard: {
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--border)',
    borderRadius: '12px',
    padding: '16px 18px',
    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.05)',
    display: 'flex',
    flexDirection: 'column',
  },
  dashCardHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '10px',
    paddingBottom: '8px',
    borderBottom: '1px solid var(--border)',
  },
  dashCardTitle: {
    fontSize: '0.86rem',
    fontWeight: 700,
    color: 'var(--text)',
    margin: 0,
  },
  dashCardBadge: {
    fontSize: '0.66rem',
    fontWeight: 600,
    padding: '2px 6px',
    backgroundColor: 'var(--surface-alt)',
    borderRadius: '4px',
    color: 'var(--text-muted)',
    border: '1px solid var(--border)',
  },
  dashCountBadge: {
    fontSize: '0.66rem',
    fontWeight: 700,
    padding: '2px 7px',
    backgroundColor: 'var(--primary-soft)',
    color: 'var(--primary-dark)',
    borderRadius: '10px',
  },
  dashHeaderLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    background: 'none',
    border: 'none',
    color: 'var(--primary)',
    fontSize: '0.72rem',
    fontWeight: 700,
    cursor: 'pointer',
    padding: 0,
  },

  // 7-Day Trend Chart
  trendChartWrap: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: '142px',
    padding: '10px 6px 4px 6px',
    gap: '8px',
  },
  trendCol: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    height: '100%',
    justifyContent: 'flex-end',
    gap: '4px',
  },
  trendBarContainer: {
    width: '100%',
    height: '96px',
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    backgroundColor: '#F3F8F6',
    borderRadius: '6px',
    padding: '3px',
  },
  trendBar: {
    width: '100%',
    borderRadius: '4px',
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingTop: '3px',
    transition: 'height 0.3s ease',
    minHeight: '14px',
  },
  trendBarVal: {
    fontSize: '0.64rem',
    fontWeight: 800,
    color: '#FFFFFF',
    lineHeight: 1,
  },
  trendDayLabel: {
    fontSize: '0.68rem',
    color: 'var(--text)',
    textTransform: 'uppercase',
  },
  trendFeeLabel: {
    fontSize: '0.62rem',
    color: 'var(--text-muted)',
    fontWeight: 600,
  },

  // Recent Visits Table
  dashTableWrap: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    overflowX: 'auto',
    border: '1px solid var(--border)',
    borderRadius: '8px',
  },
  dashTable: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '0.80rem',
  },
  dashTh: {
    textAlign: 'left',
    padding: '9px 12px',
    fontSize: '0.68rem',
    fontWeight: 700,
    color: '#0A3D34',
    textTransform: 'uppercase',
    letterSpacing: '0.4px',
    borderBottom: '1.5px solid #B8DBD3',
    backgroundColor: '#ECF6F4',
  },
  dashTr: {
    borderBottom: '1px solid #F1F5F9',
    transition: 'background-color 0.15s ease',
  },
  dashTd: {
    padding: '10px 12px',
    verticalAlign: 'middle',
  },
  dashDuePill: {
    fontSize: '0.64rem',
    fontWeight: 700,
    backgroundColor: '#FEE2E2',
    color: '#B91C1C',
    padding: '2px 6px',
    borderRadius: '4px',
  },
  dashOpenCaseBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '4px 8px',
    backgroundColor: '#F0FDF4',
    border: '1px solid #86EFAC',
    borderRadius: '5px',
    color: '#15803D',
    fontSize: '0.70rem',
    fontWeight: 700,
    cursor: 'pointer',
  },

  // Empty State in Dashboard
  dashEmptyState: {
    padding: '30px 16px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    gap: '6px',
    flex: 1,
  },
  dashEmptyIcon: {
    width: '50px',
    height: '50px',
    borderRadius: '50%',
    backgroundColor: 'var(--surface-alt)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '4px',
  },
  dashEmptyTitle: {
    fontSize: '0.88rem',
    fontWeight: 700,
    color: 'var(--text)',
    margin: 0,
  },
  dashEmptyDesc: {
    fontSize: '0.74rem',
    color: 'var(--text-muted)',
    maxWidth: '340px',
    margin: 0,
  },
  dashEmptyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    marginTop: '8px',
    padding: '6px 14px',
    backgroundColor: 'var(--primary)',
    color: '#FFFFFF',
    borderRadius: '6px',
    fontSize: '0.74rem',
    fontWeight: 700,
    cursor: 'pointer',
  },

  // Financial Health Breakdown
  finHealthWrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  recoveryRateHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  recoveryLabel: {
    fontSize: '0.72rem',
    color: 'var(--text-muted)',
    fontWeight: 600,
  },
  recoveryVal: {
    fontSize: '0.88rem',
    fontWeight: 800,
    color: 'var(--primary-dark)',
  },
  progressBarTrack: {
    width: '100%',
    height: '7px',
    backgroundColor: 'var(--surface-alt)',
    borderRadius: '4px',
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: '4px',
    transition: 'width 0.4s ease',
  },
  finBreakdownList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '5px',
    marginTop: '4px',
    paddingTop: '6px',
    borderTop: '1px solid var(--border)',
  },
  finRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  finLabel: {
    fontSize: '0.72rem',
    color: 'var(--text-muted)',
  },
  finVal: {
    fontSize: '0.78rem',
    fontWeight: 700,
    color: 'var(--text)',
  },

  // Recently Registered Patients List
  recentPatientsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    overflowY: 'auto',
    flex: 1,
    minHeight: 0,
  },
  recentPatientItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '7px 10px',
    backgroundColor: 'var(--surface-alt)',
    borderRadius: '6px',
    border: '1px solid var(--border)',
    cursor: 'pointer',
    transition: 'border-color 0.15s ease',
  },
  headTagMini: {
    fontSize: '0.60rem',
    fontWeight: 800,
    backgroundColor: 'var(--primary-soft)',
    color: 'var(--primary-dark)',
    padding: '1px 5px',
    borderRadius: '3px',
    letterSpacing: '0.2px',
  },
  launchCaseBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '26px',
    height: '26px',
    borderRadius: '5px',
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--border)',
    color: 'var(--primary)',
    cursor: 'pointer',
  },
  dashEmptyMini: {
    padding: '14px',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    alignItems: 'center',
  },
  dashLinkButton: {
    background: 'none',
    border: 'none',
    color: 'var(--primary)',
    fontSize: '0.72rem',
    fontWeight: 700,
    cursor: 'pointer',
    padding: 0,
  },

  // Clinic Credentials & DB Connection
  clinicCredsCard: {
    backgroundColor: '#F8FAFC',
    border: '1px solid #E2E8F0',
    borderRadius: '8px',
    padding: '10px 12px',
  },
  credsGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '6px',
  },
  credsItem: {
    display: 'flex',
    flexDirection: 'column',
  },
  credsLabel: {
    fontSize: '0.62rem',
    color: '#64748B',
    fontWeight: 600,
    textTransform: 'uppercase',
  },
  credsVal: {
    fontSize: '0.74rem',
    fontWeight: 700,
    color: '#0F172A',
  },
};
