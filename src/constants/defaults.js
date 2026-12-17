/**
 * Default Settings Configuration
 *
 * These are the default values for all application settings.
 * Used when no user settings exist in localStorage.
 */

import { SCORE_WEIGHTS, WORK_SCHEDULE } from '../utils/scoreCalculation';
import { DEFAULT_RISK_SETTINGS } from '../services/risk/atRisk';

export const DEFAULT_SETTINGS = {
  // Team Management
  team: {
    // ClickUp user IDs shown on the dashboard, picked in Settings -> Team.
    // Empty = everyone in the workspace. Picking members also cuts API calls per sync.
    membersToMonitor: [],
    leaveQuotas: {}, // Per member annual leave days (per year)
    sickQuotas: {}, // Per member sick leave days (per year)
    bonusQuotas: {}, // Per member bonus leave days (per year)
    wfhQuotas: {}, // Per member WFH days (per month)
  },

  // ClickUp Integration
  clickup: {
    // The key and workspace come from sign-in (stored with the session), not from Settings (A-076).
    projectsToTrack: [], // Lists/folders to monitor
    leaveListId: '', // ClickUp list for leave tracking
    wfhListId: '', // ClickUp list for WFH tracking
    customFields: {}, // { "list_id": ["Publisher", "Genre"], ... }
    // How task statuses count (AUDIT A-010). doneTypes: ClickUp status types that mean done.
    // statuses: per-status choice by lower-case name: 'done' | 'progress' | 'excluded'.
    statusRules: { doneTypes: ['closed', 'done'], statuses: {} },
  },

  // Score Configuration
  score: {
    // Score formula: 'classic' (weights below, vs daily max) | 'v2' (40/15/35/10, vs daily min)
    // | 'indicators' (no combined score). See docs/SCORE_ANALYSIS.md.
    mode: 'classic',
    weights: {
      trackedTime: SCORE_WEIGHTS.TRACKED_TIME, // 0.40 (40%)
      tasksWorked: SCORE_WEIGHTS.TASKS_WORKED, // 0.20 (20%)
      tasksDone: SCORE_WEIGHTS.TASKS_DONE, // 0.30 (30%)
      compliance: SCORE_WEIGHTS.COMPLIANCE, // 0.10 (10%)
    },
    taskBaseline: 3, // Average tasks per day for scoring
  },

  // Thresholds
  thresholds: {
    breakMinutes: 15, // Minutes before "break" status (0 = immediate)
    offlineMinutes: 60, // Minutes before "offline" status
    breakGapMinutes: 5, // Minimum gap (minutes) between time entries to count as a break
  },

  // Sync & Cache
  sync: {
    intervalMs: 30000, // 30 seconds (default)
    autoClearCache: 'weekly', // 'never' | 'daily' | 'weekly' | 'monthly'
    dataRetentionDays: 30, // How long to keep historical data
    batchSize: 10, // Max concurrent API requests when fetching task details
    batchDelayMs: 150, // Delay (ms) between batches to stay under rate limits
  },

  // Calendar & Schedule
  schedule: {
    startTime: '08:00', // Work start time (24h format)
    endTime: '18:00', // Work end time (24h format)
    workDays: [0, 1, 2, 3, 4], // 0=Sunday, 1=Monday, ..., 6=Saturday
    minDailyHours: 6, // Lower end of the daily hours band
    maxDailyHours: WORK_SCHEDULE.TARGET_HOURS, // 6.5, upper end; above it is overtime
    dailyTargetHours: WORK_SCHEDULE.TARGET_HOURS, // Legacy alias of maxDailyHours (kept in sync)
    publicHolidays: [], // Array of date strings: ["2026-01-01", "2026-04-25", ...]
  },

  // At-risk tasks (Phase 4). Working days follow the schedule above.
  // See src/services/risk/atRisk.js for the rules.
  risk: { ...DEFAULT_RISK_SETTINGS },

  // Display Preferences
  display: {
    theme: 'trueBlack', // 'trueBlack' | 'noirGlass'
    defaultView: 'grid', // 'grid' | 'list'
    showProfilePictures: true, // Show avatars or initials
    developerMode: false, // Show debug info (request counts, sync timing, etc.)
  },
};

/**
 * Default member quotas (applied when adding new members)
 */
export const DEFAULT_MEMBER_QUOTAS = {
  annualLeave: 30, // Days per year
  wfhDays: 2, // Days per month
  sickLeaveQuota: 10, // Days per year
  bonusLeaveQuota: 5, // Days per year
  maxTransferDays: 10, // Max annual leave days transferable to next year
};

/**
 * Sync interval options (in milliseconds)
 */
export const SYNC_INTERVAL_OPTIONS = [
  { label: '15 seconds', value: 15000 },
  { label: '30 seconds', value: 30000 },
  { label: '1 minute', value: 60000 },
  { label: '2 minutes', value: 120000 },
];

/**
 * Cache auto-clear options
 */
export const CACHE_CLEAR_OPTIONS = [
  { label: 'Never', value: 'never' },
  { label: 'Daily', value: 'daily' },
  { label: 'Weekly', value: 'weekly' },
  { label: 'Monthly', value: 'monthly' },
];

/**
 * Work days configuration
 */
export const WORK_DAYS = [
  { label: 'Sunday', value: 0 },
  { label: 'Monday', value: 1 },
  { label: 'Tuesday', value: 2 },
  { label: 'Wednesday', value: 3 },
  { label: 'Thursday', value: 4 },
  { label: 'Friday', value: 5 },
  { label: 'Saturday', value: 6 },
];

/**
 * Settings storage key in localStorage
 */
export const SETTINGS_STORAGE_KEY = 'lighthouse_settings';
