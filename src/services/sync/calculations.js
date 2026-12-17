/**
 * ClickUp Sync - Calculation Functions
 * Pure calculation helper functions for deriving member metrics and states
 */

import { clickup } from '../clickup';
import { classifyStatus } from '../../utils/taskStatus';
import { extractCustomFields, extractPriority, extractStatus, extractStatusColor } from '../../utils/clickupTask';

/**
 * Derive member status from running timer and time entries
 * @param {Object|null} runningEntry - Running timer data
 * @param {Array} timeEntries - Today's time entries for this member
 * @param {Object} settings - Settings object with thresholds
 * @returns {string} Status: 'working', 'break', 'offline', 'noActivity', or 'leave'
 *
 * Status definitions:
 * - working: Currently has an active timer running
 * - break: No active timer but had activity within breakThreshold minutes
 * - offline: Had time entries today but inactive for offlineThreshold+ minutes
 * - noActivity: No time entries at all today (never started working)
 * - leave: On approved leave (handled elsewhere, not in this function)
 */
export function deriveStatus(runningEntry, timeEntries, settings = null) {
  // Get thresholds from settings or use defaults
  const breakThreshold = settings?.thresholds?.breakMinutes || 15;
  const offlineThreshold = settings?.thresholds?.offlineMinutes || 60;

  // Working: Has active timer (negative duration means running; 0 = just started)
  if (runningEntry && runningEntry.duration <= 0) {
    return 'working';
  }

  // No Activity: No time entries at all today (never started working)
  if (!timeEntries || timeEntries.length === 0) {
    return 'noActivity';
  }

  // Find the most recent completed time entry
  const completedEntries = timeEntries.filter(e => e.duration > 0 && e.end);
  if (completedEntries.length === 0) {
    // Has entries but none completed (e.g. all zero/negative duration from API edge case).
    // Member has been active today but we cannot determine recency — treat as offline.
    return 'offline';
  }

  // Sort by end time descending to get most recent
  completedEntries.sort((a, b) => parseInt(b.end) - parseInt(a.end));
  const lastEntry = completedEntries[0];
  const lastEndTime = parseInt(lastEntry.end);

  // Calculate minutes since last activity
  const minutesSinceActivity = (Date.now() - lastEndTime) / 60000;

  // Break: No timer but had activity within break threshold
  if (minutesSinceActivity < breakThreshold) {
    return 'break';
  }

  // Break (extended): Still within offline threshold — not yet fully offline
  if (minutesSinceActivity < offlineThreshold) {
    return 'break';
  }

  // Offline: Had activity today but inactive for offline threshold+ minutes
  return 'offline';
}

/**
 * Calculate timer value for LiveTimer component
 * @param {Object|null} runningEntry - Running timer data
 * @returns {number|null} Elapsed seconds or null
 */
export function calculateTimer(runningEntry) {
  return clickup.calculateElapsedSeconds(runningEntry);
}

/**
 * Calculate tracked hours from time entries
 * @param {Array} timeEntries - Array of time entry objects
 * @param {Object|null} runningEntry - Running timer data
 * @param {{startMs:number,endMs:number}|null} range - Optional range; entries are clipped to it
 * @returns {number} Total tracked hours (decimal)
 */
export function calculateTrackedHours(timeEntries, runningEntry = null, range = null) {
  let totalMs = 0;

  // With a range, only the part of each entry inside [startMs, endMs] counts,
  // so an entry that crosses midnight is split between the two days (AUDIT A-011).
  const clip = (startMs, endMs) => {
    if (!range) return endMs - startMs;
    const from = Math.max(startMs, range.startMs);
    const to = Math.min(endMs, range.endMs);
    return to > from ? to - from : 0;
  };

  // Add completed time entries
  if (timeEntries && timeEntries.length > 0) {
    totalMs = timeEntries.reduce((sum, entry) => {
      // ClickUp duration is in milliseconds (but comes as STRING from API)
      // Parse as integer to avoid string concatenation
      const duration = parseInt(entry.duration, 10);

      // Skip running timers (negative duration) and invalid values
      if (!(duration > 0)) return sum;

      if (range) {
        const startMs = parseInt(entry.start, 10);
        const endMs = entry.end ? parseInt(entry.end, 10) : startMs + duration;
        if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
          return sum + clip(startMs, endMs);
        }
      }
      return sum + duration;
    }, 0);
  }

  // Add running timer's elapsed time
  if (runningEntry && runningEntry.start) {
    const startMs = parseInt(runningEntry.start);
    const elapsedMs = clip(startMs, Date.now());

    if (elapsedMs > 0) {
      totalMs += elapsedMs;
    }
  }

  // Convert ms to hours
  return totalMs / (1000 * 60 * 60);
}

/**
 * Calculate break information from time entries
 * Breaks are gaps > 5 minutes between consecutive completed time entries
 * @param {Array} timeEntries - Array of time entry objects
 * @param {Object} [settings] - User settings (for breakGapMinutes)
 * @returns {Object} Break stats {total: minutes, count: number}
 */
export function calculateBreaks(timeEntries, settings = null) {
  if (!timeEntries || timeEntries.length < 2) {
    return {
      total: 0,
      count: 0
    };
  }

  // Get completed entries only and sort by start time
  const completedEntries = timeEntries
    .filter(e => {
      const duration = parseInt(e.duration, 10);
      return duration > 0 && e.start && e.end;
    })
    .sort((a, b) => parseInt(a.start) - parseInt(b.start));

  if (completedEntries.length < 2) {
    return {
      total: 0,
      count: 0
    };
  }

  let totalBreakMinutes = 0;
  let breakCount = 0;
  const breakGapMin = settings?.thresholds?.breakGapMinutes ?? 5;
  const maxBreakMin = 180; // Hardcoded: gaps > 3h are not breaks (overnight/multi-day)
  const BREAK_THRESHOLD_MS = breakGapMin * 60 * 1000;
  const MAX_BREAK_MS = maxBreakMin * 60 * 1000;

  // Calculate gaps between consecutive entries
  for (let i = 0; i < completedEntries.length - 1; i++) {
    const currentEntry = completedEntries[i];
    const nextEntry = completedEntries[i + 1];

    const currentEnd = parseInt(currentEntry.end);
    const nextStart = parseInt(nextEntry.start);

    // Calculate gap between end of current entry and start of next
    const gapMs = nextStart - currentEnd;

    // If gap is > 5 minutes AND < 3 hours, count it as a break
    // Gaps longer than 3 hours are likely overnight/multi-day gaps, not breaks
    if (gapMs > BREAK_THRESHOLD_MS && gapMs < MAX_BREAK_MS) {
      const gapMinutes = Math.floor(gapMs / (1000 * 60));
      totalBreakMinutes += gapMinutes;
      breakCount++;
      // Optional debug logging (disabled in production)
      // if (gapMinutes > 60) {
      //   console.log(`⚠️  Long break detected: ${gapMinutes}m (${Math.floor(gapMinutes/60)}h ${gapMinutes%60}m) between ${new Date(currentEnd).toLocaleTimeString()} and ${new Date(nextStart).toLocaleTimeString()}`);
      // }
    } else if (gapMs >= MAX_BREAK_MS) {
      // Skip overnight/multi-day gaps silently
      // console.log(`🚫 Skipping ${Math.floor(gapMs / (1000 * 60 * 60))}h gap (overnight/multi-day)`);
    }
  }

  return {
    total: totalBreakMinutes,
    count: breakCount
  };
}

/**
 * Calculate tasks and done counts from time entries
 * NEW FORMULA: completion = ready / (ready + inProgress)
 * Excludes stopped/hold/help/blocked tasks (outside member's control)
 *
 * @param {Array} timeEntries - Time entries for the date range (today by default)
 * @param {Object} [statusRules] - settings.clickup.statusRules (done / in progress / excluded mapping)
 * @returns {Object} { tasks: number, done: number }
 */
export function calculateTasksAndDone(timeEntries, statusRules = null) {
  if (!timeEntries || timeEntries.length === 0) {
    return { tasks: 0, done: 0, completionDenominator: 0 };
  }

  // Track unique tasks categorized by status
  const taskStatusMap = new Map(); // taskId -> { isReady, isExcluded }

  timeEntries.forEach(entry => {
    if (entry.task?.id) {
      const taskId = entry.task.id;

      // Only process each task once
      if (!taskStatusMap.has(taskId)) {
        // Done / in progress / excluded by ClickUp status type and the Settings mapping (AUDIT A-010)
        const cls = classifyStatus(entry.task?.status, statusRules);
        taskStatusMap.set(taskId, { isReady: cls === 'done', isExcluded: cls === 'excluded' });
      }
    }
  });

  // Count tasks by category
  let ready = 0;
  let inProgress = 0;
  let excluded = 0;

  taskStatusMap.forEach(({ isReady, isExcluded }) => {
    if (isExcluded) { excluded++; return; }
    if (isReady) ready++;
    else inProgress++;
  });

  return {
    // Display: total = ALL unique tasks worked on (including excluded)
    tasks: ready + inProgress + excluded,
    // Display: done = completed/ready tasks only
    done: ready,
    // Score: completion ratio excludes stopped/hold/help from denominator
    // completion = ready / (ready + inProgress), ignoring excluded
    completionDenominator: ready + inProgress,
  };
}

/**
 * Calculate lastSeen (minutes since last activity)
 * @param {Array} timeEntries - Today's time entries
 * @returns {number} Minutes since last activity, or 0 if no entries
 */
export function calculateLastSeen(timeEntries) {
  if (!timeEntries || timeEntries.length === 0) {
    return 0;
  }

  // Find the most recent completed time entry
  const completedEntries = timeEntries.filter(e => e.duration > 0 && e.end);
  if (completedEntries.length === 0) {
    return 0;
  }

  // Sort by end time descending to get most recent
  completedEntries.sort((a, b) => parseInt(b.end) - parseInt(a.end));
  const lastEndTime = parseInt(completedEntries[0].end);

  return Math.floor((Date.now() - lastEndTime) / 60000);
}

/**
 * Calculate start time from first time entry of the day or running timer
 * @param {Array} timeEntries - Today's time entries
 * @param {Object|null} runningEntry - Running timer entry
 * @returns {string} Formatted start time (e.g., "8:30 AM")
 */
export function calculateStartTime(timeEntries, runningEntry) {
  // Collect all entries including running timer
  const allStarts = [];

  // Add completed entries
  if (timeEntries && timeEntries.length > 0) {
    timeEntries.forEach(e => {
      if (e.start) allStarts.push(parseInt(e.start));
    });
  }

  // Add running timer start
  if (runningEntry?.start) {
    allStarts.push(parseInt(runningEntry.start));
  }

  if (allStarts.length === 0) {
    return '—';
  }

  // Get the earliest start time
  const firstStart = Math.min(...allStarts);
  const startDate = new Date(firstStart);

  return startDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
}

/**
 * Calculate end time - shows most recent activity time
 * @param {Array} timeEntries - Today's time entries
 * @param {Object|null} runningEntry - Running timer data (if working)
 * @returns {string} Formatted end time (e.g., "5:45 PM") or "Now" if currently working
 */
export function calculateEndTime(timeEntries, runningEntry = null) {
  // If currently working, show "Now" to indicate ongoing activity
  if (runningEntry && runningEntry.duration < 0) {
    return 'Now';
  }

  if (!timeEntries || timeEntries.length === 0) {
    return '—';
  }

  // Find the most recent completed time entry
  const completedEntries = timeEntries.filter(e => parseInt(e.duration, 10) > 0 && e.end);
  if (completedEntries.length === 0) {
    return '—';
  }

  // Sort by end time descending to get most recent
  completedEntries.sort((a, b) => parseInt(b.end) - parseInt(a.end));
  const lastEntry = completedEntries[0];

  if (!lastEntry?.end) {
    return '—';
  }

  const endDate = new Date(parseInt(lastEntry.end));
  return endDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
}

/**
 * Calculate total historical tracked time for current task
 * @param {Object} taskDetails - Task details object from ClickUp
 * @returns {string} Formatted total tracked time for task (e.g., "4h 8m")
 */
export function calculatePreviousTimer(taskDetails) {
  // Use task's total time_spent from ClickUp (includes all historical time)
  if (!taskDetails || !taskDetails.time_spent) {
    return '—';
  }

  const timeSpentMs = parseInt(taskDetails.time_spent, 10);

  if (!timeSpentMs || timeSpentMs <= 0) {
    return '—';
  }

  // Convert total ms to hours and minutes
  const totalMinutes = Math.floor(timeSpentMs / (1000 * 60));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;

  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  return `${mins}m`;
}

/**
 * Calculate the number of working days in a date range.
 * Respects custom work days and public holidays from settings.
 *
 * @param {Date} startDate - Start date
 * @param {Date} endDate - End date
 * @param {Object|null} settings - Optional settings with schedule.workDays and schedule.publicHolidays
 * @returns {number} Number of working days (minimum 1)
 */
export function calculateWorkingDays(startDate, endDate, settings = null) {
  let count = 0;
  const current = new Date(startDate);
  current.setHours(0, 0, 0, 0);
  const end = new Date(endDate);
  end.setHours(23, 59, 59, 999);

  // Work days: use settings if provided, else default Sun-Thu (Egypt)
  const workDays = new Set(settings?.schedule?.workDays ?? [0, 1, 2, 3, 4]);

  // Public holidays: Set of "YYYY-MM-DD" strings to skip
  const publicHolidays = new Set(settings?.schedule?.publicHolidays ?? []);

  while (current <= end) {
    const dayOfWeek = current.getDay();
    const y = current.getFullYear();
    const m = String(current.getMonth() + 1).padStart(2, '0');
    const d = String(current.getDate()).padStart(2, '0');
    const dateKey = `${y}-${m}-${d}`;

    if (workDays.has(dayOfWeek) && !publicHolidays.has(dateKey)) {
      count++;
    }
    current.setDate(current.getDate() + 1);
  }

  // A range with no working day (weekend, holiday) has 0 working days and no target (AUDIT A-015)
  return count;
}

/**
 * Count how many working days in a range are covered by a member's leave records.
 * Used to deduct leave days from the working-day target for accurate scoring.
 *
 * @param {Array} leaves - Array of leave records from db.leaves for this member
 * @param {Date} startDate - Range start
 * @param {Date} endDate - Range end
 * @param {Object|null} settings - Settings for work days / holidays
 * @returns {number} Leave days that fall within the date range (half days count 0.5)
 */
export function countLeaveDaysInRange(leaves, startDate, endDate, settings = null) {
  if (!leaves || leaves.length === 0) return 0;

  const workDays = new Set(settings?.schedule?.workDays ?? [0, 1, 2, 3, 4]);
  const publicHolidays = new Set(settings?.schedule?.publicHolidays ?? []);

  // Map of date key -> fraction of the day on leave (1 = full day, 0.5 = half day).
  // Overlapping records count once; a full day wins over a half day (AUDIT A-014).
  const leaveDateKeys = new Map();

  for (const leave of leaves) {
    // WFH does NOT reduce target — it's still a work day
    if (leave.type === 'wfh') continue;

    // Only count approved/confirmed leaves
    if (leave.status && !['approved', 'confirmed', 'active'].includes(String(leave.status).toLowerCase())) {
      continue;
    }

    const leaveStart = new Date((leave.startDate || leave.start) + 'T00:00:00');
    const leaveEnd = new Date((leave.endDate || leave.end || leave.startDate || leave.start) + 'T00:00:00');

    if (isNaN(leaveStart.getTime())) continue;

    // Intersect leave range with query range
    const overlapStart = new Date(Math.max(leaveStart.getTime(), startDate.getTime()));
    const overlapEnd = new Date(Math.min(leaveEnd.getTime(), endDate.getTime()));

    if (overlapStart > overlapEnd) continue;

    // Collect unique working days covered by this leave
    const cur = new Date(overlapStart);
    cur.setHours(0, 0, 0, 0);
    while (cur <= overlapEnd) {
      const dow = cur.getDay();
      const y = cur.getFullYear();
      const mo = String(cur.getMonth() + 1).padStart(2, '0');
      const dy = String(cur.getDate()).padStart(2, '0');
      const dateKey = `${y}-${mo}-${dy}`;
      if (workDays.has(dow) && !publicHolidays.has(dateKey)) {
        const fraction = leave.dayFraction > 0 && leave.dayFraction < 1 ? leave.dayFraction : 1;
        leaveDateKeys.set(dateKey, Math.max(leaveDateKeys.get(dateKey) || 0, fraction));
      }
      cur.setDate(cur.getDate() + 1);
    }
  }

  let total = 0;
  leaveDateKeys.forEach((fraction) => { total += fraction; });
  return total;
}

// Re-export task cache extractors for convenience
export { extractCustomFields, extractPriority, extractStatus, extractStatusColor };
// Note: calculateWorkingDays and countLeaveDaysInRange are exported as named exports above
