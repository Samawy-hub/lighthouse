import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { useShallow } from 'zustand/react/shallow';
import { scoreMember, calculateTeamScore, normalizeScoreMode } from '../utils/teamScore';

/**
 * Global application state store using Zustand
 * Replaces component-level useState to eliminate props drilling
 */
export const useAppStore = create(devtools((set, get) => ({
  // ===== Team Baseline (for workload calculation) =====
  teamBaseline: 3, // Default: 3 tasks per member per day

  setTeamBaseline: (baseline) => set({ teamBaseline: baseline }, false, 'setTeamBaseline'),
  // ===== Navigation State =====
  activeMainTab: 'dashboard',
  activeView: 'grid',

  setActiveMainTab: (tab) => set({ activeMainTab: tab }, false, 'setActiveMainTab'),
  setActiveView: (view) => set({ activeView: view }, false, 'setActiveView'),

  // ===== Member Filter & Sort State =====
  memberFilter: 'all',     // 'all' | 'working' | 'break' | 'offline' | 'leave' | 'noActivity'
  memberSort: 'activity',  // 'activity' | 'rank' | 'hours' | 'tasks' | 'name'

  setMemberFilter: (filter) => set({ memberFilter: filter }, false, 'setMemberFilter'),
  setMemberSort: (sort) => set({ memberSort: sort }, false, 'setMemberSort'),

  // ===== Date Filter State (supports ranges) =====
  // For single day: startDate = endDate = that day
  // For ranges: startDate = first day, endDate = last day
  // null values = today only
  // Dates stored as ISO strings (YYYY-MM-DD) for reliable comparison
  dateRange: {
    startDate: null,  // null = today, or ISO date string
    endDate: null,    // null = today, or ISO date string
    preset: 'today',  // Preset label for display
  },

  setDateRange: (startDate, endDate, preset = 'custom') => {
    // Normalize Date objects to ISO date strings for reliable comparison
    const normalizeDate = (date) => {
      if (!date) return null;
      if (date instanceof Date) {
        // Use local date components to avoid UTC offset shifting the date (e.g. UTC+2 midnight)
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`; // YYYY-MM-DD in local time
      }
      if (typeof date === 'string') {
        // Already a string - extract just the date part if it's ISO datetime
        return date.split('T')[0];
      }
      return date;
    };

    set({
      dateRange: {
        startDate: normalizeDate(startDate),
        endDate: normalizeDate(endDate),
        preset
      }
    }, false, 'setDateRange');
  },

  // Legacy support - single date (maps to both start and end)
  selectedDate: null, // Deprecated - use dateRange instead
  setSelectedDate: (date) => set({
    selectedDate: date,
    dateRange: { startDate: date, endDate: date, preset: date ? 'custom' : 'today' }
  }, false, 'setSelectedDate'),

  // ===== Modal State =====
  selectedMember: null,
  isMemberModalOpen: false,
  dashboardDetailType: null,
  isDashboardDetailOpen: false,
  isTaskListModalOpen: false,
  taskListFilter: null,

  openMemberModal: (member) => set({
    selectedMember: member,
    isMemberModalOpen: true
  }, false, 'openMemberModal'),

  closeMemberModal: () => set({
    selectedMember: null,
    isMemberModalOpen: false
  }, false, 'closeMemberModal'),

  openDashboardDetail: (type) => set({
    dashboardDetailType: type,
    isDashboardDetailOpen: true
  }, false, 'openDashboardDetail'),

  closeDashboardDetail: () => set({
    dashboardDetailType: null,
    isDashboardDetailOpen: false
  }, false, 'closeDashboardDetail'),

  openTaskListModal: (filter) => set({
    taskListFilter: filter,
    isTaskListModalOpen: true
  }, false, 'openTaskListModal'),

  closeTaskListModal: () => set({
    taskListFilter: null,
    isTaskListModalOpen: false
  }, false, 'closeTaskListModal'),

  // ===== Members Data =====
  members: [],
  setMembers: (members) => set({ members }, false, 'setMembers'),

  updateMember: (id, updates) => set((state) => ({
    members: state.members.map(m =>
      m.id === id ? { ...m, ...updates, updatedAt: Date.now() } : m
    )
  }), false, 'updateMember'),

  // ===== Score Weights (from settings, kept in sync via useClickUpSync) =====
  scoreWeights: null, // null = use defaults (40/20/30/10)

  setScoreWeights: (weights) => set({ scoreWeights: weights }, false, 'setScoreWeights'),
  // Score formula mode from settings.score.mode: 'classic' | 'v2' | 'indicators'
  scoreMode: 'classic',
  setScoreMode: (mode) => set({ scoreMode: normalizeScoreMode(mode) }, false, 'setScoreMode'),

  // ===== Team Stats (Computed) =====
  teamStats: null,
  scoreMetrics: null,

  // ===== Date Range Info (from sync) =====
  // Stores working days count for dynamic target calculation
  dateRangeInfo: {
    workingDays: 1,
    totalTimeEntries: 0,
    uniqueTasks: 0
  },

  setDateRangeInfo: (info) => set({ dateRangeInfo: info }, false, 'setDateRangeInfo'),

  // ===== Sync Progress (for loading UX) =====
  syncProgress: {
    phase: 'idle',
    message: '',
    progress: 0
  },

  setSyncProgress: (progress) => set({ syncProgress: progress }, false, 'setSyncProgress'),

  /**
   * Calculate and update team statistics after members data changes.
   * Formulas live in utils/teamScore.js (score mode, weights, hours band, A-019 completion).
   */
  updateStats: () => {
    const { members, teamBaseline, dateRangeInfo, scoreWeights, scoreMode } = get();

    if (!members || members.length === 0) {
      set({ teamStats: null, scoreMetrics: null }, false, 'updateStats');
      return;
    }

    const options = {
      mode: scoreMode,
      weights: scoreWeights,
      baseline: teamBaseline,
      workingDays: dateRangeInfo?.workingDays ?? 1,
    };
    // Re-score each member with the current mode, weights and baseline so a Settings
    // change shows at once instead of on the next sync.
    const recalculatedMembers = members.map(m => ({ ...m, score: scoreMember(m, options).total }));
    const { teamStats, scoreMetrics } = calculateTeamScore(recalculatedMembers, options);

    set({ teamStats, scoreMetrics, members: recalculatedMembers }, false, 'updateStats');
  },

  /**
   * batchSyncUpdate — sets all sync result state in a SINGLE Zustand set() call.
   * Prevents the multi-render flicker caused by sequential setState calls after sync.
   * Also recalculates member scores (replaces the separate updateStats() call).
   */
  batchSyncUpdate: ({ members: rawMembers, projectBreakdown, dateRangeInfo, lastSync, syncError, requestCount, isSyncing }) => {
    const { teamBaseline, scoreWeights, scoreMode } = get();
    const options = {
      mode: scoreMode,
      weights: scoreWeights,
      baseline: teamBaseline,
      workingDays: dateRangeInfo?.workingDays ?? 1,
    };

    // --- Recalculate member scores and team stats (same module as updateStats) ---
    const members = rawMembers.map(m => ({ ...m, score: scoreMember(m, options).total }));
    const { teamStats, scoreMetrics } = calculateTeamScore(members, options);

    // --- Single set() call — one render ---
    const update = {
      members,
      teamStats,
      scoreMetrics,
      syncProgress: { phase: 'idle', message: '', progress: 0 },
      lastSync: lastSync ?? Date.now(),
      syncError: syncError ?? null,
    };
    if (isSyncing !== undefined) update.isSyncing = isSyncing;
    if (dateRangeInfo) update.dateRangeInfo = dateRangeInfo;
    if (projectBreakdown && Object.keys(projectBreakdown).length > 0) update.projectBreakdown = projectBreakdown;
    if (requestCount !== undefined) update.requestCount = requestCount;

    set(update, false, 'batchSyncUpdate');
  },

  // ===== Sync Status =====
  lastSync: null,
  syncError: null,
  isSyncing: false,
  requestCount: 0, // API requests consumed in current window

  setLastSync: (timestamp) => set({ lastSync: timestamp }, false, 'setLastSync'),
  setSyncError: (error) => set({ syncError: error }, false, 'setSyncError'),
  setIsSyncing: (syncing) => set({ isSyncing: syncing }, false, 'setIsSyncing'),
  setRequestCount: (count) => set({ requestCount: count }, false, 'setRequestCount'),

  // ===== Auth State =====
  auth: {
    isAuthenticated: false,
    role: null,        // 'admin' (workspace owner) | 'user' (everyone else)
    user: null,        // { id, username, email, profilePicture }
    apiKey: null,      // Persisted in IndexedDB via authUser table
    teamId: null,
    auditLogId: null,
    loginTime: null,
  },

  setAuth: (authData) => set((state) => ({
    auth: { ...state.auth, ...authData }
  }), false, 'setAuth'),

  clearAuth: () => set({
    auth: {
      isAuthenticated: false,
      role: null,
      user: null,
      apiKey: null,
      teamId: null,
      auditLogId: null,
      loginTime: null,
    }
  }, false, 'clearAuth'),

  // ===== At-risk tasks (Phase 4) =====
  // items: sorted at-risk items, totals: counts per level, byMember: ClickUp user id -> counts.
  // fetchedAt/approxStuck/truncated/trackingKnown describe the data; error is the last refresh error.
  atRisk: {
    items: [],
    totals: { high: 0, medium: 0, low: 0, total: 0 },
    byMember: {},
    fetchedAt: null,
    approxStuck: false,
    truncated: false,
    trackingKnown: false,
    loading: false,
    error: null,
  },
  atRiskRefreshToken: 0,

  setAtRisk: (patch) => set((state) => ({ atRisk: { ...state.atRisk, ...patch } }), false, 'setAtRisk'),
  requestAtRiskRefresh: () => set((state) => ({ atRiskRefreshToken: state.atRiskRefreshToken + 1 }), false, 'requestAtRiskRefresh'),

  // ===== Daily Snapshot (for score comparison) =====
  yesterdaySnapshot: null,

  setYesterdaySnapshot: (snapshot) => set({ yesterdaySnapshot: snapshot }, false, 'setYesterdaySnapshot'),

  // ===== Project Breakdown Data =====
  // Dynamic structure from ClickUp:
  // { projectName: { name, color, statuses: { statusName: { name, color, count, tasks } } } }
  projectBreakdown: {},

  setProjectBreakdown: (breakdown) => set({ projectBreakdown: breakdown }, false, 'setProjectBreakdown'),

  // Legacy function for backwards compatibility (no longer used when ClickUp sync is enabled)
  updateProjectBreakdown: () => {
    const { members, projectBreakdown } = get();

    // If we already have real ClickUp data, don't overwrite with member-based calculation
    if (Object.keys(projectBreakdown).length > 0) {
      return;
    }

    // Fallback: Basic breakdown from member data (for non-ClickUp mode)
    const breakdown = {};

    members.forEach(member => {
      const project = member.project || 'Unknown';
      const status = member.taskStatus || 'Active';

      if (!breakdown[project]) {
        breakdown[project] = {
          name: project,
          color: '#3b82f6',
          statuses: {}
        };
      }

      if (!breakdown[project].statuses[status]) {
        breakdown[project].statuses[status] = {
          name: status,
          color: '#6b7280',
          count: 0,
          tasks: []
        };
      }

      breakdown[project].statuses[status].count++;
    });

    set({ projectBreakdown: breakdown }, false, 'updateProjectBreakdown');
  }
})));

/**
 * Selector hooks for optimized component rendering
 * Use these instead of accessing the full store
 */

// Navigation selectors
export const useActiveMainTab = () => useAppStore(state => state.activeMainTab);
export const useActiveView = () => useAppStore(state => state.activeView);
export const useSelectedDate = () => useAppStore(state => state.selectedDate);

// Modal selectors
export const useMemberModal = () => useAppStore(useShallow(state => ({
  selectedMember: state.selectedMember,
  isOpen: state.isMemberModalOpen,
  open: state.openMemberModal,
  close: state.closeMemberModal
})));

export const useDashboardDetailModal = () => useAppStore(useShallow(state => ({
  type: state.dashboardDetailType,
  isOpen: state.isDashboardDetailOpen,
  open: state.openDashboardDetail,
  close: state.closeDashboardDetail
})));

// Members data selectors
export const useMembers = () => useAppStore(state => state.members);
export const useTeamStats = () => useAppStore(state => state.teamStats);
export const useScoreMetrics = () => useAppStore(state => state.scoreMetrics);

// Sync status selectors
export const useSyncStatus = () => useAppStore(useShallow(state => ({
  lastSync: state.lastSync,
  error: state.syncError,
  isSyncing: state.isSyncing
})));

// Auth selectors
export const useAuthState = () => useAppStore(state => state.auth);
export const useIsAdmin = () => useAppStore(state => state.auth.role === 'admin');
