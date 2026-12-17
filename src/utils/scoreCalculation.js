/**
 * Score Calculation Utility
 *
 * Global score formula (100 points max):
 * - Tracked Time: 40% (tracked / 6.5h target)
 * - Tasks Worked: 20% (tasks / 3-month average)
 * - Tasks Done: 30% (done / tasks)
 * - Compliance: 10% (time within 8AM-6PM / 6.5h target)
 */

// Work schedule constants
export const WORK_SCHEDULE = {
  TARGET_HOURS: 6.5,
  START_HOUR: 8,   // 8:00 AM
  END_HOUR: 18,    // 6:00 PM
};

// Score weights
export const SCORE_WEIGHTS = {
  TRACKED_TIME: 0.40,    // 40%
  TASKS_WORKED: 0.20,    // 20%
  TASKS_DONE: 0.30,      // 30%
  COMPLIANCE: 0.10,      // 10%
};

/**
 * Calculate individual score components for a member
 *
 * @param {Object} params
 * @param {number} params.tracked - Hours tracked (decimal)
 * @param {number} params.tasks - Number of unique tasks worked on
 * @param {number} params.done - Number of completed tasks
 * @param {number} params.complianceHours - Hours tracked within 8AM-6PM window
 * @param {number} params.avgTasksBaseline - 3-month average tasks per day (team or individual)
 * @param {Object} params.weights - Optional custom score weights (defaults to SCORE_WEIGHTS)
 * @param {number} params.targetHours - Optional target hours (defaults to WORK_SCHEDULE.TARGET_HOURS)
 * @param {number} params.workingDays - Number of working days in the date range (defaults to 1)
 * @returns {Object} Score breakdown with total and individual components
 */
export function calculateMemberScore({
  tracked = 0,
  tasks = 0,
  done = 0,
  completionDenominator,
  complianceHours = 0,
  avgTasksBaseline = 3, // Default fallback if no history
  weights = null, // Optional custom weights from settings
  targetHours = null, // Optional target hours from settings
  workingDays = 1, // Number of working days (for multi-day ranges)
}) {
  const TARGET_HOURS = targetHours || WORK_SCHEDULE.TARGET_HOURS;
  // Settings use camelCase keys; SCORE_WEIGHTS uses UPPER_CASE. Missing values fall back to
  // the defaults so a missing setting never turns the score into NaN (AUDIT A-018).
  const pick = (value, fallback) => (Number.isFinite(value) ? value : fallback);
  const TRACKED_TIME = pick(weights?.trackedTime, SCORE_WEIGHTS.TRACKED_TIME);
  const TASKS_WORKED = pick(weights?.tasksWorked, SCORE_WEIGHTS.TASKS_WORKED);
  const TASKS_DONE = pick(weights?.tasksDone, SCORE_WEIGHTS.TASKS_DONE);
  const COMPLIANCE = pick(weights?.compliance, SCORE_WEIGHTS.COMPLIANCE);

  // Normalize targets by working days for multi-day ranges
  const effectiveTarget = TARGET_HOURS * workingDays;
  const effectiveTaskBaseline = avgTasksBaseline * workingDays;

  // A range with no working day for this member (full leave, weekend) has a zero target:
  // any work then counts in full, no work counts as zero, never NaN (AUDIT A-013 / A-015).
  const ratioOf = (value, target) => (target > 0 ? Math.min(value / target, 1) : value > 0 ? 1 : 0);

  // 1. Tracked Time Score (40%)
  // min(tracked / (6.5 × workingDays), 1) × 40
  const trackedRatio = ratioOf(tracked, effectiveTarget);
  const trackedScore = trackedRatio * (TRACKED_TIME * 100);

  // 2. Tasks Worked Score (20%)
  // min(tasks / (avgBaseline × workingDays), 1) × 20  — uses ALL tasks including excluded
  const tasksRatio = effectiveTaskBaseline > 0
    ? Math.min(tasks / effectiveTaskBaseline, 1)
    : 0;
  const tasksWorkedScore = tasksRatio * (TASKS_WORKED * 100);

  // 3. Tasks Done Score (30%)
  // Completion ratio: done / completionDenominator (excludes stopped/hold/help from denominator)
  // Falls back to done / tasks for backward compatibility
  const denominator = completionDenominator ?? tasks;
  const doneRatio = denominator > 0 ? done / denominator : 0;
  const tasksDoneScore = doneRatio * (TASKS_DONE * 100);

  // 4. Compliance Score (10%)
  // min(complianceHours / (6.5 × workingDays), 1) × 10
  const complianceRatio = ratioOf(complianceHours, effectiveTarget);
  const complianceScore = complianceRatio * (COMPLIANCE * 100);

  // Total score (max 100 — capped even if weights sum to more than 100%)
  const totalScore = Math.min(trackedScore + tasksWorkedScore + tasksDoneScore + complianceScore, 100);

  return {
    total: Math.round(totalScore * 10) / 10, // Round to 1 decimal
    breakdown: {
      tracked: {
        score: Math.round(trackedScore * 10) / 10,
        ratio: Math.round(trackedRatio * 100),
        weight: TRACKED_TIME * 100,
      },
      tasksWorked: {
        score: Math.round(tasksWorkedScore * 10) / 10,
        ratio: Math.round(tasksRatio * 100),
        weight: TASKS_WORKED * 100,
      },
      tasksDone: {
        score: Math.round(tasksDoneScore * 10) / 10,
        ratio: Math.round(doneRatio * 100),
        weight: TASKS_DONE * 100,
      },
      compliance: {
        score: Math.round(complianceScore * 10) / 10,
        ratio: Math.round(complianceRatio * 100),
        weight: COMPLIANCE * 100,
      },
    },
  };
}

/**
 * Calculate compliance hours from time entries
 * Counts only time tracked within work hours window (default 8:00 AM - 6:00 PM)
 *
 * @param {Array} timeEntries - Array of time entry objects with start/end timestamps
 * @param {Object} workSchedule - Optional work schedule from settings { startTime: "08:00", endTime: "18:00" }
 * @param {{startMs:number,endMs:number}|null} range - Optional range; time outside it is ignored
 * @returns {number} Hours tracked within compliance window
 */
export function calculateComplianceHours(timeEntries, workSchedule = null, range = null) {
  if (!timeEntries || timeEntries.length === 0) {
    return 0;
  }

  // Parse work hours from settings or use defaults. Minutes count too (AUDIT A-016):
  // "08:30" starts the window at 8:30, not 8:00.
  let START_HOUR = WORK_SCHEDULE.START_HOUR;
  let START_MINUTE = 0;
  let END_HOUR = WORK_SCHEDULE.END_HOUR;
  let END_MINUTE = 0;

  const parseTime = (value) => {
    const [h, m] = String(value).split(':').map((p) => parseInt(p, 10));
    return Number.isFinite(h) ? [h, Number.isFinite(m) ? m : 0] : null;
  };

  if (workSchedule?.startTime && workSchedule?.endTime) {
    const start = parseTime(workSchedule.startTime);
    const end = parseTime(workSchedule.endTime);
    if (start && end) {
      [START_HOUR, START_MINUTE] = start;
      [END_HOUR, END_MINUTE] = end;
    }
  }

  let totalComplianceMs = 0;

  timeEntries.forEach(entry => {
    const rawStart = parseInt(entry.start);
    const rawEnd = entry.end ? parseInt(entry.end) : Date.now();
    // Clip to the selected range so a cross-midnight entry is not counted twice (AUDIT A-011)
    const startMs = range ? Math.max(rawStart, range.startMs) : rawStart;
    const endMs = range ? Math.min(rawEnd, range.endMs) : rawEnd;

    if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) return;

    // Iterate over each calendar day the entry spans so that entries crossing
    // midnight (e.g. 5 PM → 9 AM next day) correctly count compliance hours
    // on both days rather than only on the start date.
    const currentDay = new Date(startMs);
    currentDay.setHours(0, 0, 0, 0);
    const entryEnd = new Date(endMs);

    while (currentDay <= entryEnd) {
      // Get work window boundaries for this calendar day
      const workStart = new Date(currentDay);
      workStart.setHours(START_HOUR, START_MINUTE, 0, 0);

      const workEnd = new Date(currentDay);
      workEnd.setHours(END_HOUR, END_MINUTE, 0, 0);

      // Calculate overlap of entry with work window on this day
      const effectiveStart = Math.max(startMs, workStart.getTime());
      const effectiveEnd = Math.min(endMs, workEnd.getTime());

      if (effectiveEnd > effectiveStart) {
        totalComplianceMs += effectiveEnd - effectiveStart;
      }

      currentDay.setDate(currentDay.getDate() + 1);
    }
  });

  // Convert to hours
  return totalComplianceMs / (1000 * 60 * 60);
}

/**
 * Calculate average start/end times from time entries
 *
 * @param {Array} timeEntries - Array of time entry objects
 * @returns {Object} { avgStartTime, avgEndTime, startDelta, endDelta }
 */
export function calculateAverageWorkTimes(timeEntries) {
  if (!timeEntries || timeEntries.length === 0) {
    return {
      avgStartTime: null,
      avgEndTime: null,
      startDelta: 0,
      endDelta: 0,
    };
  }

  const { START_HOUR, END_HOUR } = WORK_SCHEDULE;

  // Group entries by date to find first start and last end per day
  const dayStats = {};

  timeEntries.forEach(entry => {
    const startMs = parseInt(entry.start);
    const endMs = entry.end ? parseInt(entry.end) : Date.now();

    if (isNaN(startMs)) return;

    const startDate = new Date(startMs);
    const dateKey = startDate.toDateString();

    if (!dayStats[dateKey]) {
      dayStats[dateKey] = {
        firstStart: startMs,
        lastEnd: endMs,
      };
    } else {
      if (startMs < dayStats[dateKey].firstStart) {
        dayStats[dateKey].firstStart = startMs;
      }
      if (endMs > dayStats[dateKey].lastEnd) {
        dayStats[dateKey].lastEnd = endMs;
      }
    }
  });

  const days = Object.values(dayStats);
  if (days.length === 0) {
    return {
      avgStartTime: null,
      avgEndTime: null,
      startDelta: 0,
      endDelta: 0,
    };
  }

  // Calculate average start/end times (in minutes from midnight)
  let totalStartMinutes = 0;
  let totalEndMinutes = 0;

  days.forEach(day => {
    const startDate = new Date(day.firstStart);
    const endDate = new Date(day.lastEnd);

    totalStartMinutes += startDate.getHours() * 60 + startDate.getMinutes();
    totalEndMinutes += endDate.getHours() * 60 + endDate.getMinutes();
  });

  const avgStartMinutes = Math.round(totalStartMinutes / days.length);
  const avgEndMinutes = Math.round(totalEndMinutes / days.length);

  // Convert to time strings
  const avgStartHour = Math.floor(avgStartMinutes / 60);
  const avgStartMin = avgStartMinutes % 60;
  const avgEndHour = Math.floor(avgEndMinutes / 60);
  const avgEndMin = avgEndMinutes % 60;

  // Calculate delta from expected (8:00 AM and 6:00 PM)
  const expectedStartMinutes = START_HOUR * 60; // 8:00 = 480 minutes
  const expectedEndMinutes = END_HOUR * 60;     // 18:00 = 1080 minutes

  const startDelta = avgStartMinutes - expectedStartMinutes; // positive = late, negative = early
  const endDelta = avgEndMinutes - expectedEndMinutes;       // positive = late, negative = early

  // Format time strings
  const formatTime = (hours, minutes) => {
    const period = hours >= 12 ? 'PM' : 'AM';
    const displayHour = hours > 12 ? hours - 12 : (hours === 0 ? 12 : hours);
    return `${displayHour}:${minutes.toString().padStart(2, '0')} ${period}`;
  };

  return {
    avgStartTime: formatTime(avgStartHour, avgStartMin),
    avgEndTime: formatTime(avgEndHour, avgEndMin),
    startDelta, // in minutes (+ = late, - = early)
    endDelta,   // in minutes (+ = late, - = early)
  };
}

/**
 * Format delta minutes for display
 *
 * @param {number} deltaMinutes - Delta in minutes (positive = late/after, negative = early/before)
 * @returns {string} Formatted delta string (e.g., "-12m", "+22m")
 */
export function formatDeltaMinutes(deltaMinutes) {
  if (deltaMinutes === 0) return '';

  const sign = deltaMinutes > 0 ? '+' : '-';
  const absMinutes = Math.abs(deltaMinutes);

  if (absMinutes >= 60) {
    const hours = Math.floor(absMinutes / 60);
    const mins = absMinutes % 60;
    return mins > 0 ? `${sign}${hours}h ${mins}m` : `${sign}${hours}h`;
  }

  return `${sign}${absMinutes}m`;
}

/**
 * Get score color based on percentage
 *
 * @param {number} percentage - Score percentage (0-100)
 * @param {Object} theme - Theme object with color definitions
 * @returns {string} Color value
 */
export function getScoreColor(percentage, theme) {
  if (percentage >= 80) {
    return theme.success || '#22c55e';
  } else if (percentage >= 50) {
    return theme.warning || '#f59e0b';
  } else {
    return theme.danger || '#ef4444';
  }
}
