import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { logger } from '../../utils/logger';
import Avatar from '../ui/Avatar';
import StatusBadge from '../ui/StatusBadge';
import Sparkline, { SparklineWithStats } from '../ui/Sparkline';
import PriorityFlag from '../ui/PriorityFlag';
import { getFontFamily, getAdaptiveFontFamily, tabularNumberStyle } from '../../utils/typography';
import { formatHoursToHM, formatMinutesToHM } from '../../utils/timeFormat';
import { clickup } from '../../services/clickup';
import { taskCacheV2 } from '../../services/taskCacheV2';
import { extractCustomFields } from '../../utils/clickupTask';
import { useSettings } from '../../hooks/useSettings';
import { DEFAULT_MEMBER_QUOTAS } from '../../constants/defaults';
import { db } from '../../db';
import { hexToRgba } from '../../utils/colorHelpers';
import { useAppStore } from '../../stores/useAppStore';
import { lockScroll, unlockScroll } from '../../utils/scrollLock';
import { memberHoursBand, hoursBandColor, hoursBandLabel } from '../../utils/hoursBand';

// ClickUp status colors
const statusColors = {
  todo:       { bg: 'rgba(107,114,128,0.12)', dot: '#6b7280', label: 'To Do' },
  inProgress: { bg: 'rgba(245,158,11,0.12)',  dot: '#f59e0b', label: 'In Progress' },
  done:       { bg: 'rgba(16,185,129,0.12)',  dot: '#10b981', label: 'Done' },
  ready:      { bg: 'rgba(16,185,129,0.12)',  dot: '#10b981', label: 'Ready' },
  review:     { bg: 'rgba(139,92,246,0.12)',  dot: '#8b5cf6', label: 'Review' },
  blocked:    { bg: 'rgba(239,68,68,0.12)',   dot: '#ef4444', label: 'Blocked' },
  stopped:    { bg: 'rgba(239,68,68,0.12)',   dot: '#ef4444', label: 'Stopped' },
  hold:       { bg: 'rgba(107,114,128,0.12)', dot: '#6b7280', label: 'Hold' },
  help:       { bg: 'rgba(245,158,11,0.12)',  dot: '#f59e0b', label: 'Help' },
};

// Priority config (kept for backward compat in grouping logic)
const priorityConfig = {
  Urgent: { color: '#F50537' },
  High: { color: '#FFCC00' },
  Normal: { color: '#6FDDFF' },
  Medium: { color: '#6FDDFF' },
  Low: { color: '#D8D8D8' },
};

// Format time in 12-hour format
const formatTime12h = (date) => {
  if (!date) return '';
  const d = new Date(date);
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).toLowerCase();
};

// Format date for display
const formatDisplayDate = (date) => {
  const d = new Date(date);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';

  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  });
};

// Get date range for "This Week" (Sunday to Today, Cairo timezone)
const getThisWeekRange = () => {
  const today = new Date();
  const dayOfWeek = today.getDay(); // 0 = Sunday
  const sunday = new Date(today);
  sunday.setDate(today.getDate() - dayOfWeek);
  sunday.setHours(0, 0, 0, 0);
  return { start: sunday, end: today };
};

/**
 * Fetch weekly performance data from ClickUp API
 * @param {Object} member - Member object with clickUpId
 * @returns {Promise<Object>} Weekly hours data and project breakdown
 */
const fetchWeeklyPerformanceData = async (member, startDate, endDate) => {
  if (!member?.clickUpId) {
    return { weeklyHours: [], byProject: [], totalTracked: 0, totalTasks: 0, chartMode: 'day' };
  }

  const start = startDate ? new Date(startDate) : (() => { const { start: s } = getThisWeekRange(); return s; })();
  const end = endDate ? new Date(endDate) : (() => { const { end: e } = getThisWeekRange(); return e; })();
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  const startTimestamp = Math.floor(start.getTime() / 1000);
  const endTimestamp = Math.floor(end.getTime() / 1000);

  // Determine grouping mode based on range length
  const rangeDays = Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;
  const chartMode = rangeDays <= 14 ? 'day' : 'week';

  try {
    const timeEntries = await clickup.getTimeEntries(startTimestamp, endTimestamp, [member.clickUpId]);

    if (!timeEntries || timeEntries.length === 0) {
      return { weeklyHours: [], byProject: [], totalTracked: 0, totalTasks: 0, chartMode };
    }

    const projectMap = {};
    const taskIds = new Set();
    const today = new Date();
    today.setHours(23, 59, 59, 999);

    // Helper: local YYYY-MM-DD key for a date
    const toDateKey = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    // Helper: ISO week key "YYYY-Www" for a date
    const toWeekKey = (d) => {
      const tmp = new Date(d);
      tmp.setHours(0, 0, 0, 0);
      tmp.setDate(tmp.getDate() + 4 - (tmp.getDay() || 7));
      const yearStart = new Date(tmp.getFullYear(), 0, 1);
      const weekNum = Math.ceil(((tmp - yearStart) / 86400000 + 1) / 7);
      return `${tmp.getFullYear()}-W${String(weekNum).padStart(2, '0')}`;
    };

    // Build ordered bucket keys covering the entire range
    const bucketMap = {};
    const orderedKeys = [];
    const cur = new Date(start);

    if (chartMode === 'day') {
      while (cur <= end) {
        const key = toDateKey(cur);
        const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const label = rangeDays <= 7
          ? dayNames[cur.getDay()]                          // "Mon"
          : `${cur.getMonth() + 1}/${cur.getDate()}`;      // "3/18"
        bucketMap[key] = { day: label, hours: 0, isFuture: cur > today };
        orderedKeys.push(key);
        cur.setDate(cur.getDate() + 1);
      }
    } else {
      // week mode: one bucket per calendar week
      while (cur <= end) {
        const key = toWeekKey(cur);
        if (!bucketMap[key]) {
          // Label: start-of-week date within the range
          const weekStart = new Date(cur);
          const label = `${weekStart.getMonth() + 1}/${weekStart.getDate()}`;
          bucketMap[key] = { day: label, hours: 0, isFuture: cur > today };
          orderedKeys.push(key);
        }
        cur.setDate(cur.getDate() + 7 - cur.getDay()); // jump to next Sunday
        if (cur > end) break;
        cur.setDate(cur.getDate() - cur.getDay()); // snap to Sunday
      }
    }

    // Process time entries into buckets
    timeEntries.forEach(entry => {
      const duration = parseInt(entry.duration, 10);
      const isLive = duration < 0;
      const entryStart = new Date(parseInt(entry.start));

      const trackedMinutes = isLive
        ? Math.floor((Date.now() - entryStart.getTime()) / 60000)
        : Math.floor(duration / 60000);
      const trackedHours = trackedMinutes / 60;

      const key = chartMode === 'day' ? toDateKey(entryStart) : toWeekKey(entryStart);
      if (bucketMap[key]) {
        bucketMap[key].hours += trackedHours;
      }

      if (entry.task?.id) taskIds.add(entry.task.id);

      const projectName = entry.task_location?.list_name || 'Other';
      if (!projectMap[projectName]) {
        projectMap[projectName] = { name: projectName, hours: 0, tasks: new Set() };
      }
      projectMap[projectName].hours += trackedHours;
      if (entry.task?.id) projectMap[projectName].tasks.add(entry.task.id);
    });

    const weeklyHours = orderedKeys.map(key => ({
      ...bucketMap[key],
      hours: Math.round(bucketMap[key].hours * 10) / 10,
    }));

    const byProject = Object.values(projectMap)
      .map(p => ({ name: p.name, hours: Math.round(p.hours * 10) / 10, tasks: p.tasks.size }))
      .sort((a, b) => b.hours - a.hours);

    const totalTracked = weeklyHours
      .filter(d => !d.isFuture)
      .reduce((sum, d) => sum + d.hours, 0);

    return {
      weeklyHours,
      byProject,
      totalTracked: Math.round(totalTracked * 10) / 10,
      totalTasks: taskIds.size,
      chartMode,
    };
  } catch (error) {
    logger.error('Failed to fetch weekly performance data:', error);
    return { weeklyHours: [], byProject: [], totalTracked: 0, totalTasks: 0, chartMode };
  }
};

// Calculate working days between two dates (inclusive), consistent with leaveHelpers
const calculateDays = (startDate, endDate) => {
  if (!startDate) return 0;
  const start = new Date(startDate + (startDate.includes('T') ? '' : 'T00:00:00'));
  const end = new Date((endDate || startDate) + ((endDate || startDate).includes('T') ? '' : 'T00:00:00'));
  let count = 0;
  const current = new Date(start);
  // Default work days: Sun-Thu (0-4)
  const workDays = [0, 1, 2, 3, 4];
  while (current <= end) {
    if (workDays.includes(current.getDay())) {
      count++;
    }
    current.setDate(current.getDate() + 1);
  }
  return count || 1; // At least 1 day
};

// Format leave date range for display
const formatLeaveDate = (startDate, endDate) => {
  const start = new Date(startDate);
  const end = new Date(endDate || startDate);
  const options = { month: 'short', day: 'numeric' };

  if (start.toDateString() === end.toDateString()) {
    return start.toLocaleDateString('en-US', options);
  }
  return `${start.toLocaleDateString('en-US', options)} - ${end.toLocaleDateString('en-US', options)}`;
};

// Build calendar events object from leaves array for a given month/year
const buildCalendarEvents = (leaves, month, year) => {
  const events = {};
  const targetMonth = month !== undefined ? month : new Date().getMonth();
  const targetYear = year !== undefined ? year : new Date().getFullYear();

  leaves.forEach(leave => {
    const start = new Date(leave.startDate + (leave.startDate.includes('T') ? '' : 'T00:00:00'));
    const end = new Date((leave.endDate || leave.startDate) + ((leave.endDate || leave.startDate).includes('T') ? '' : 'T00:00:00'));
    const current = new Date(start);

    while (current <= end) {
      if (current.getMonth() === targetMonth && current.getFullYear() === targetYear) {
        const day = current.getDate();
        events[day] = leave.type === 'wfh' ? 'wfh' : leave.type === 'holiday' ? 'holiday' : 'leave';
      }
      current.setDate(current.getDate() + 1);
    }
  });
  return events;
};

/**
 * Fetch real timeline data from ClickUp API
 * @param {Object} member - Member object with clickUpId
 * @param {Date} selectedDate - Date to fetch entries for
 * @returns {Promise<Object>} { tasks: Array, breaks: Array }
 */
const fetchTimelineData = async (member, startDate, endDate) => {
  if (!member?.clickUpId) {
    return { tasks: [], breaks: [] };
  }

  // Calculate date range (start of startDate to end of endDate in Unix seconds)
  const startOfDay = new Date(startDate);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(endDate || startDate);
  endOfDay.setHours(23, 59, 59, 999);

  const startTimestamp = Math.floor(startOfDay.getTime() / 1000);
  const endTimestamp = Math.floor(endOfDay.getTime() / 1000);

  try {
    // Fetch time entries from ClickUp
    const timeEntries = await clickup.getTimeEntries(startTimestamp, endTimestamp, [member.clickUpId]);

    if (!timeEntries || timeEntries.length === 0) {
      return { tasks: [], breaks: [] };
    }

    // Transform time entries to timeline tasks
    const tasks = timeEntries
      .filter(entry => entry.task?.id)
      .map(entry => {
        const duration = parseInt(entry.duration, 10);
        const isLive = duration < 0; // Negative duration = active timer
        const startTime = new Date(parseInt(entry.start));
        const endTime = entry.end ? new Date(parseInt(entry.end)) : null;
        const trackedMinutes = isLive
          ? Math.floor((Date.now() - startTime.getTime()) / 60000)
          : Math.floor(duration / 60000);

        // Get task details from cache
        const cachedTask = taskCacheV2.get(entry.task.id);

        // Map ClickUp status name/type to our status keys
        // Check name first (more specific) before falling back to type
        const statusType = entry.task?.status?.type || 'custom';
        const statusName = (entry.task?.status?.status || '').toLowerCase();
        let status = 'todo';
        if (statusName.includes('ready')) status = 'ready';
        else if (statusName.includes('in progress') || statusName.includes('progress')) status = 'inProgress';
        else if (statusName.includes('review')) status = 'review';
        else if (statusName.includes('stopped') || statusName.includes('rejected')) status = 'stopped';
        else if (statusName.includes('hold') || statusName.includes('deferred')) status = 'hold';
        else if (statusName.includes('help') || statusName.includes('assistance')) status = 'help';
        else if (statusName.includes('blocked')) status = 'blocked';
        else if (statusName.includes('done') || statusName.includes('complete') || statusName.includes('closed')) status = 'done';
        else if (statusType === 'done' || statusType === 'closed') status = 'done';
        else if (statusType === 'in progress' || statusType === 'open') status = 'inProgress';

        // Get priority from cache or time entry
        let priority = 'Normal';
        if (cachedTask?.priority) {
          const p = cachedTask.priority.priority;
          if (p === 'urgent' || p === 1) priority = 'Urgent';
          else if (p === 'high' || p === 2) priority = 'High';
          else if (p === 'normal' || p === 3) priority = 'Normal';
          else if (p === 'low' || p === 4) priority = 'Low';
        }

        const taskCustomFields = cachedTask ? extractCustomFields(cachedTask) : {};

        return {
          id: entry.id,
          taskId: entry.task.id,
          name: entry.task.name || 'Unknown Task',
          project: entry.task_location?.list_name || cachedTask?.list?.name || 'Unknown',
          status,
          statusLabel: entry.task?.status?.status || null,
          statusColor: entry.task?.status?.color || null,
          priority,
          publisher: taskCustomFields.publisher || null,
          genre: taskCustomFields.genre || null,
          tags: taskCustomFields.tags || [],
          startTime,
          endTime,
          trackedMinutes,
          clickUpUrl: cachedTask?.url || `https://app.clickup.com/t/${entry.task.id}`,
          isLive,
        };
      })
      .sort((a, b) => a.startTime - b.startTime);

    // Calculate breaks (gaps > 5 minutes between consecutive tasks)
    const breaks = [];
    for (let i = 0; i < tasks.length - 1; i++) {
      const currentEnd = tasks[i].endTime;
      const nextStart = tasks[i + 1].startTime;
      if (currentEnd && nextStart) {
        const gapMinutes = Math.round((nextStart - currentEnd) / (1000 * 60));
        if (gapMinutes > 5) { // Only show breaks > 5 minutes
          breaks.push({
            id: `break-${i}`,
            afterTaskId: tasks[i].id,
            startTime: currentEnd,
            endTime: nextStart,
            durationMinutes: gapMinutes,
          });
        }
      }
    }

    return { tasks, breaks };
  } catch (error) {
    logger.error('Failed to fetch timeline data:', error);
    return { tasks: [], breaks: [] };
  }
};

// Tab Button Component
const TabButton = ({ label, isActive, onClick, theme }) => (
  <button
    onClick={onClick}
    data-testid={`tab-${label.toLowerCase()}`}
    style={{
      padding: '8px 16px',
      border: 'none',
      background: isActive ? 'var(--color-accent-subtle)' : 'transparent',
      color: isActive ? 'var(--color-accent)' : 'var(--color-text-secondary)',
      fontSize: '13px',
      fontWeight: '600',
      cursor: 'pointer',
      borderRadius: '6px',
      transition: 'all 0.15s',
      fontFamily: getFontFamily('english'),
    }}
  >
    {label}
  </button>
);

// Date Picker Button Component
const DatePickerButton = ({ label, isActive, onClick, theme }) => (
  <button
    onClick={onClick}
    style={{
      padding: '6px 12px',
      border: `1px solid ${isActive ? 'var(--color-accent)' : 'var(--color-border-light)'}`,
      background: isActive ? 'var(--color-accent-subtle-sm)' : 'transparent',
      color: isActive ? 'var(--color-accent)' : 'var(--color-text-secondary)',
      fontSize: '12px',
      fontWeight: '500',
      cursor: 'pointer',
      borderRadius: '6px',
      transition: 'all 0.15s',
      fontFamily: getFontFamily('english'),
    }}
  >
    {label}
  </button>
);

// Timeline Task Card Component
const TimelineTaskCard = ({ task, theme, isLive }) => {
  const taskStatusStyle = statusColors[task.status] || statusColors.todo;
  const priorityStyle = priorityConfig[task.priority] || priorityConfig.Low;

  return (
    <div
      style={{
        display: 'flex',
        gap: '12px',
        padding: '16px',
        background: 'var(--color-inner-bg)',
        borderRadius: '8px',
        border: `1px solid var(--color-border-light)`,
        borderLeft: `4px solid ${taskStatusStyle.dot}`,
        transition: 'all 0.15s',
        animation: isLive ? 'softPulse 2s ease-in-out infinite' : 'none',
        boxShadow: isLive ? '0 0 12px var(--color-working-glow-sm)' : 'none',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'var(--color-card-bg)';
        e.currentTarget.style.borderColor = 'var(--color-accent-border)';
        e.currentTarget.style.borderLeftColor = taskStatusStyle.dot;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = 'var(--color-inner-bg)';
        e.currentTarget.style.borderColor = 'var(--color-border-light)';
        e.currentTarget.style.borderLeftColor = taskStatusStyle.dot;
      }}
    >
      {/* Time Column */}
      <div
        style={{
          minWidth: '85px',
          textAlign: 'right',
          paddingRight: '10px',
          borderRight: `2px solid ${taskStatusStyle.dot}`,
          ...tabularNumberStyle,
        }}
      >
        <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--color-text)' }}>
          {formatTime12h(task.startTime)}
        </div>
        <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', marginTop: '2px' }}>
          {task.endTime ? formatTime12h(task.endTime) : (
            <span style={{ color: 'var(--color-working)' }}>ongoing</span>
          )}
        </div>
        {task.trackedMinutes > 0 && (
          <div style={{ fontSize: '11px', color: 'var(--color-break)', marginTop: '4px', fontWeight: '500' }}>
            {formatMinutesToHM(task.trackedMinutes)}
          </div>
        )}
      </div>

      {/* Task Details */}
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* Task Name row: status badge + name + LIVE badge */}
        <div
          style={{
            fontSize: '13px',
            fontWeight: '600',
            color: 'var(--color-text)',
            fontFamily: getAdaptiveFontFamily(task.name),
            marginBottom: '8px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <span style={{
            fontSize: '9px',
            padding: '2px 7px',
            borderRadius: '4px',
            background: task.statusColor || taskStatusStyle.dot,
            color: '#fff',
            fontWeight: '700',
            flexShrink: 0,
            fontFamily: getFontFamily('english'),
            textTransform: 'uppercase',
            letterSpacing: '0.02em',
          }}>
            {task.statusLabel || taskStatusStyle.label || task.status}
          </span>
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              cursor: task.clickUpUrl ? 'pointer' : 'default',
              textDecoration: task.clickUpUrl ? 'none' : undefined,
            }}
            onClick={(e) => { e.stopPropagation(); task.clickUpUrl && window.open(task.clickUpUrl, '_blank'); }}
            onMouseEnter={(e) => { if (task.clickUpUrl) e.currentTarget.style.textDecoration = 'underline'; }}
            onMouseLeave={(e) => { e.currentTarget.style.textDecoration = 'none'; }}
          >
            {task.name}
          </span>
          {isLive && (
            <span style={{
              fontSize: '9px',
              padding: '2px 6px',
              background: 'var(--color-working-subtle)',
              color: 'var(--color-working)',
              borderRadius: '4px',
              fontWeight: '600',
              fontFamily: getFontFamily('english'),
              flexShrink: 0,
            }}>
              LIVE
            </span>
          )}
        </div>

        {/* Meta Row */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          fontSize: '11px',
          color: 'var(--color-text-secondary)',
          flexWrap: 'wrap',
        }}>
          <span style={{ fontFamily: getFontFamily('english') }}>
            📁 {task.project}
          </span>
          <PriorityFlag priority={task.priority} showLabel={true} size={11} />
          {task.publisher && (
            <span style={{ fontFamily: getAdaptiveFontFamily(task.publisher) }}>
              🏢 {task.publisher}
            </span>
          )}
          {task.genre && (
            <span style={{ fontFamily: getAdaptiveFontFamily(task.genre) }}>
              📚 {task.genre}
            </span>
          )}
        </div>

        {/* Tags row */}
        {Array.isArray(task.tags) && task.tags.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
            {task.tags.map((tag, i) => (
              <span
                key={i}
                style={{
                  fontSize: '9px',
                  padding: '1px 6px',
                  borderRadius: '3px',
                  background: 'var(--color-inner-bg)',
                  color: 'var(--color-text-secondary)',
                  fontFamily: getFontFamily('english'),
                  border: '1px solid var(--color-border)',
                  fontWeight: '600',
                }}
              >
                #{typeof tag === 'string' ? tag : tag.name}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// Break Card Component
const BreakCard = ({ breakData, theme }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '8px',
      padding: '6px 14px',
      marginLeft: '40px',
      borderRadius: '20px',
      background: 'var(--color-break-subtle)',
      border: '1px dashed var(--color-break-border)',
      alignSelf: 'flex-start',
    }}
  >
    <span style={{ fontSize: '13px' }}>☕</span>
    <span style={{ fontSize: '12px', color: 'var(--color-break)', fontWeight: '600', ...tabularNumberStyle }}>
      {formatMinutesToHM(breakData.durationMinutes)}
    </span>
    <span style={{ fontSize: '11px', color: 'var(--color-text-muted)', ...tabularNumberStyle }}>
      {formatTime12h(breakData.startTime)} → {formatTime12h(breakData.endTime)}
    </span>
  </div>
);

// Summary Metrics Component
const SummaryMetrics = ({ tasks, breaks, member, theme }) => {
  const totalTracked = tasks.reduce((sum, t) => sum + t.trackedMinutes, 0);
  const completedTasks = tasks.filter(t => t.status === 'done' || t.status === 'ready').length;
  const totalBreaks = breaks.reduce((sum, b) => sum + b.durationMinutes, 0);

  // Calculate efficiency (tracked time / total time since first task start)
  const firstTask = tasks[0];
  const lastTask = tasks[tasks.length - 1];
  let efficiency = 0;

  if (firstTask && lastTask) {
    const startTime = firstTask.startTime;
    const endTime = lastTask.endTime || new Date();
    const totalSpanMinutes = Math.round((endTime - startTime) / (1000 * 60));
    if (totalSpanMinutes > 0) {
      efficiency = Math.round((totalTracked / totalSpanMinutes) * 100);
    }
  }

  return (
    <div
      style={{
        display: 'flex',
        gap: '16px',
        padding: '10px 16px',
        background: 'var(--color-inner-bg)',
        borderRadius: '8px',
        marginBottom: '16px',
      }}
    >
      {[
        { label: 'Tracked', value: formatMinutesToHM(totalTracked), icon: '⏱️', subtitle: null },
        { label: 'Tasks Done', value: `${completedTasks}/${tasks.length}`, icon: '✅', subtitle: 'completed' },
        { label: 'Breaks', value: formatMinutesToHM(totalBreaks), icon: '☕', subtitle: null },
        { label: 'Efficiency', value: `${efficiency}%`, icon: '📊', subtitle: 'tracked / session span' },
      ].map((metric, i) => (
        <div key={i} style={{ textAlign: 'center', flex: 1 }}>
          <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', marginBottom: '2px', fontFamily: getFontFamily('english') }}>
            {metric.icon} {metric.label}
          </div>
          <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--color-text)', ...tabularNumberStyle }}>
            {metric.value}
          </div>
          {metric.subtitle && (
            <div style={{ fontSize: '9px', color: 'var(--color-text-muted)', marginTop: '2px', fontFamily: getFontFamily('english') }}>
              {metric.subtitle}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

// Main Modal Component
const MemberDetailModal = ({ isOpen, onClose, member, theme }) => {
  const { settings } = useSettings();
  const storeMembers = useAppStore(state => state.members);
  const scoreMode = useAppStore(state => state.scoreMode);
  const globalDateRange = useAppStore(state => state.dateRange);
  const dateRangeInfo = useAppStore(state => state.dateRangeInfo);
  const [activeTab, setActiveTab] = useState('timeline');
  const [selectedDate, setSelectedDate] = useState(() => {
    // Initialize from global date range if available, otherwise today
    if (globalDateRange?.startDate) {
      const [y, m, d] = globalDateRange.startDate.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    return new Date();
  });
  const [selectedEndDate, setSelectedEndDate] = useState(() => {
    if (globalDateRange?.endDate) {
      const [y, m, d] = globalDateRange.endDate.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    return null; // null = same as selectedDate (single day)
  });
  const [dateMode, setDateMode] = useState('today'); // today, yesterday, thisWeek, custom
  const [weekDayIndex, setWeekDayIndex] = useState(null); // For week navigation
  const [isLoading, setIsLoading] = useState(false);
  const [timelineData, setTimelineData] = useState({ tasks: [], breaks: [] });
  const [leavesData, setLeavesData] = useState(null);
  const [calendarDate, setCalendarDate] = useState(new Date()); // For month navigation in leaves calendar
  const [memberLeavesRaw, setMemberLeavesRaw] = useState([]); // Raw leaves for calendar rebuild
  const [performanceData, setPerformanceData] = useState(null);
  const [isPerfLoading, setIsPerfLoading] = useState(false);

  // Handle ESC key
  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key === 'Escape') onClose();
    };

    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
      lockScroll();
    }

    return () => {
      document.removeEventListener('keydown', handleEscape);
      if (isOpen) unlockScroll();
    };
  }, [isOpen, onClose]);

  // Sync selectedDate/selectedEndDate with global date range when modal opens
  useEffect(() => {
    if (isOpen && globalDateRange?.startDate) {
      const [y, m, d] = globalDateRange.startDate.split('-').map(Number);
      setSelectedDate(new Date(y, m - 1, d));
      setDateMode('custom');
      if (globalDateRange.endDate) {
        const [ey, em, ed] = globalDateRange.endDate.split('-').map(Number);
        setSelectedEndDate(new Date(ey, em - 1, ed));
      } else {
        setSelectedEndDate(null);
      }
    }
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch timeline data when member or date changes (debounced 300ms)
  useEffect(() => {
    if (!isOpen || !member) return;

    let isCancelled = false;
    const timer = setTimeout(() => {
      setIsLoading(true);
      fetchTimelineData(member, selectedDate, selectedEndDate)
        .then(data => {
          if (!isCancelled) {
            setTimelineData(data);
            setIsLoading(false);
          }
        })
        .catch(error => {
          logger.error('Error fetching timeline:', error);
          if (!isCancelled) {
            setTimelineData({ tasks: [], breaks: [] });
            setIsLoading(false);
          }
        });
    }, 300);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, member, selectedDate, selectedEndDate]);

  // Fetch performance data when Performance tab is active
  useEffect(() => {
    if (!isOpen || !member || activeTab !== 'performance') return;

    let isCancelled = false;
    setIsPerfLoading(true);

    fetchWeeklyPerformanceData(member, selectedDate, selectedEndDate)
      .then(data => {
        if (!isCancelled) {
          setPerformanceData(data);
          setIsPerfLoading(false);
        }
      })
      .catch(error => {
        logger.error('Error fetching performance data:', error);
        if (!isCancelled) {
          setPerformanceData({ weeklyHours: [], byProject: [], totalTracked: 0, totalTasks: 0 });
          setIsPerfLoading(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [isOpen, member, activeTab, selectedDate, selectedEndDate]);

  // Fetch leaves data when member changes
  useEffect(() => {
    if (!isOpen || !member) return;

    const fetchLeavesData = async () => {
      try {
        // Get member's leave quota from settings
        const memberId = member.clickUpId || member.id;
        const leaveQuota = settings?.team?.leaveQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.annualLeave;
        const wfhQuota = settings?.team?.wfhQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.wfhDays;

        // Try to fetch leaves from database
        const currentYear = new Date().getFullYear();
        let memberLeaves = [];

        try {
          const allMemberLeaves = await db.leaves.toArray();
          memberLeaves = allMemberLeaves.filter(l =>
            String(l.memberId) === String(memberId) ||
            String(l.memberClickUpId) === String(memberId)
          );

          // Filter for current year
          memberLeaves = memberLeaves.filter(l => {
            const year = new Date(l.startDate).getFullYear();
            return year === currentYear;
          });
        } catch (err) {
          logger.debug('No leaves data in DB:', err);
        }

        // Calculate used days by type
        const annualUsed = memberLeaves
          .filter(l => l.type === 'annual')
          .reduce((sum, l) => sum + calculateDays(l.startDate, l.endDate), 0);
        const sickUsed = memberLeaves
          .filter(l => l.type === 'sick')
          .reduce((sum, l) => sum + calculateDays(l.startDate, l.endDate), 0);
        const bonusUsed = memberLeaves
          .filter(l => l.type === 'bonus')
          .reduce((sum, l) => sum + calculateDays(l.startDate, l.endDate), 0);

        // Calculate WFH this month
        const now = new Date();
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
        const wfhThisMonth = memberLeaves
          .filter(l => {
            if (l.type !== 'wfh') return false;
            const date = new Date(l.startDate);
            return date >= monthStart && date <= monthEnd;
          }).length;

        // Build upcoming leaves
        const upcoming = memberLeaves
          .filter(l => new Date(l.startDate) >= new Date())
          .sort((a, b) => new Date(a.startDate) - new Date(b.startDate))
          .slice(0, 4)
          .map(l => ({
            type: l.type,
            icon: l.type === 'annual' ? '🏖️' : l.type === 'sick' ? '🏥' : l.type === 'wfh' ? '🏠' : '🎁',
            date: formatLeaveDate(l.startDate, l.endDate),
            label: `${l.type.charAt(0).toUpperCase() + l.type.slice(1)} Leave`,
            days: calculateDays(l.startDate, l.endDate),
            status: l.status || 'scheduled',
          }));

        setLeavesData({
          year: currentYear,
          annual: { total: leaveQuota, used: annualUsed, maxTransfer: DEFAULT_MEMBER_QUOTAS.maxTransferDays },
          sick: { total: DEFAULT_MEMBER_QUOTAS.sickLeaveQuota, used: sickUsed },
          bonus: { total: DEFAULT_MEMBER_QUOTAS.bonusLeaveQuota, used: bonusUsed },
          wfh: { monthlyQuota: wfhQuota, usedThisMonth: wfhThisMonth },
          upcoming,
          suggestions: annualUsed < leaveQuota / 2 ? [`${leaveQuota - annualUsed} days remaining - consider planning vacation`] : [],
          calendarEvents: buildCalendarEvents(memberLeaves, now.getMonth(), now.getFullYear()),
        });
        setMemberLeavesRaw(memberLeaves);
        setCalendarDate(new Date());
      } catch (error) {
        logger.error('Error fetching leaves data:', error);
        // Set default values if fetch fails
        setLeavesData({
          year: new Date().getFullYear(),
          annual: { total: DEFAULT_MEMBER_QUOTAS.annualLeave, used: 0, maxTransfer: DEFAULT_MEMBER_QUOTAS.maxTransferDays },
          sick: { total: DEFAULT_MEMBER_QUOTAS.sickLeaveQuota, used: 0 },
          bonus: { total: DEFAULT_MEMBER_QUOTAS.bonusLeaveQuota, used: 0 },
          wfh: { monthlyQuota: DEFAULT_MEMBER_QUOTAS.wfhDays, usedThisMonth: 0 },
          upcoming: [],
          suggestions: [],
          calendarEvents: {},
        });
      }
    };

    fetchLeavesData();
  }, [isOpen, member, settings]);

  // Week days for navigation (when in "This Week" mode)
  const weekDays = useMemo(() => {
    const { start, end } = getThisWeekRange();
    const days = [];
    const current = new Date(start);

    while (current <= end) {
      days.push(new Date(current));
      current.setDate(current.getDate() + 1);
    }
    return days;
  }, []);

  // Handle date selection
  const handleDateModeChange = (mode) => {
    setDateMode(mode);
    setWeekDayIndex(null);

    if (mode === 'today') {
      setSelectedDate(new Date());
    } else if (mode === 'yesterday') {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      setSelectedDate(yesterday);
    } else if (mode === 'thisWeek') {
      setSelectedDate(new Date());
      setWeekDayIndex(weekDays.length - 1); // Default to today
    }
  };

  // Handle week day navigation
  const handleWeekDaySelect = (index) => {
    setWeekDayIndex(index);
    setSelectedDate(weekDays[index]);
  };

  // Refresh timeline data from API
  const handleSync = useCallback(() => {
    if (!member) return;

    setIsLoading(true);
    fetchTimelineData(member, selectedDate, selectedEndDate)
      .then(data => {
        setTimelineData(data);
        setIsLoading(false);
      })
      .catch(error => {
        logger.error('Error refreshing timeline:', error);
        setIsLoading(false);
      });
  }, [member, selectedDate, selectedEndDate]);

  if (!isOpen || !member) return null;

  const isMobile = window.innerWidth < 768;

  // Calculate progress for header — use per-member leave-deducted workingDays if available
  const teamWorkingDays = dateRangeInfo?.workingDays ?? 1;
  const memberWorkingDays = member.workingDays ?? teamWorkingDays;
  const headerHours = memberHoursBand(member, memberWorkingDays);
  const progressPercent = Math.round(headerHours.percentOfMax);
  const headerBandColor = hoursBandColor(headerHours.state);
  const headerBandText = headerHours.minTarget === headerHours.maxTarget
    ? formatHoursToHM(headerHours.maxTarget)
    : `${formatHoursToHM(headerHours.minTarget)}–${formatHoursToHM(headerHours.maxTarget)}`;

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 1000,
        background: 'rgba(0,0,0,0.7)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: isMobile ? '8px' : '16px',
      }}
      onClick={onClose}
    >
      {/* Backdrop */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(32px)',
          animation: 'fadeIn 0.2s ease-out',
        }}
      />

      {/* Modal Container */}
      <div
        onClick={(e) => e.stopPropagation()}
        data-testid="member-detail-modal"
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: isMobile ? '100%' : '700px',
          maxHeight: '90vh',
          background: 'var(--color-card-bg)',
          borderRadius: '12px',
          border: `1px solid var(--color-border)`,
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          display: 'flex',
          flexDirection: 'column',
          animation: 'modalSlideIn 0.2s ease-out',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px',
            borderBottom: `1px solid var(--color-border-light)`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
            <Avatar name={member.name} status={member.status} theme={theme} size={50}
              profilePicture={member.profilePicture}
              clickUpColor={member.clickUpColor} />

            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: '16px',
                  fontWeight: '700',
                  color: 'var(--color-text)',
                  fontFamily: getAdaptiveFontFamily(member.name),
                  marginBottom: '4px',
                }}
              >
                {member.name}
              </div>
              <StatusBadge status={member.status} theme={theme} />
            </div>

            {/* Close button */}
            <button
              onClick={onClose}
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '6px',
                border: 'none',
                background: 'var(--color-inner-bg)',
                color: 'var(--color-text-secondary)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '14px',
                transition: 'all 0.15s',
              }}
              onMouseEnter={(e) => {
                e.target.style.background = 'var(--color-danger-subtle)';
                e.target.style.color = 'var(--color-danger)';
              }}
              onMouseLeave={(e) => {
                e.target.style.background = 'var(--color-inner-bg)';
                e.target.style.color = 'var(--color-text-secondary)';
              }}
            >
              ✕
            </button>
          </div>

          {/* Progress bar */}
          {member.status !== 'leave' && (
            <div style={{ marginTop: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '4px',
                }}
              >
                <span style={{ fontSize: '11px', color: 'var(--color-text-muted)' }}>
                  {(!globalDateRange || globalDateRange.preset === 'today' || !globalDateRange.startDate)
                    ? "Today's Progress"
                    : (dateRangeInfo?.workingDays ?? 1) > 1
                      ? `${dateRangeInfo.workingDays}-Day Progress`
                      : 'Progress'}
                </span>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: '600',
                    color: headerBandColor,
                    ...tabularNumberStyle,
                  }}
                >
                  {formatHoursToHM(member.tracked || 0)} / {headerBandText} ({headerHours.state === 'over' ? hoursBandLabel('over') : `${progressPercent}%`})
                </span>
              </div>
              <div
                style={{
                  width: '100%',
                  height: '6px',
                  background: 'var(--color-inner-bg)',
                  borderRadius: '3px',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.min(progressPercent, 100)}%`,
                    height: '100%',
                    background: headerBandColor,
                    borderRadius: '3px',
                    transition: 'width 0.3s ease',
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Tabs */}
        <div
          style={{
            display: 'flex',
            gap: '4px',
            padding: '8px 16px',
            borderBottom: `1px solid var(--color-border-light)`,
            background: 'var(--color-inner-bg)',
          }}
        >
          <TabButton
            label="Timeline"
            isActive={activeTab === 'timeline'}
            onClick={() => setActiveTab('timeline')}
            theme={theme}
          />
          <TabButton
            label="Performance"
            isActive={activeTab === 'performance'}
            onClick={() => setActiveTab('performance')}
            theme={theme}
          />
          <TabButton
            label="Leaves"
            isActive={activeTab === 'leaves'}
            onClick={() => setActiveTab('leaves')}
            theme={theme}
          />
        </div>

        {/* Content Area */}
        <div style={{ flex: 1, overflow: 'auto', padding: '16px' }}>
          {/* Timeline Tab */}
          {activeTab === 'timeline' && (
            <>
              {/* Date Navigation */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginBottom: '16px',
                  flexWrap: 'wrap',
                }}
              >
                <DatePickerButton
                  label="Today"
                  isActive={dateMode === 'today'}
                  onClick={() => handleDateModeChange('today')}
                  theme={theme}
                />
                <DatePickerButton
                  label="Yesterday"
                  isActive={dateMode === 'yesterday'}
                  onClick={() => handleDateModeChange('yesterday')}
                  theme={theme}
                />
                <DatePickerButton
                  label="This Week"
                  isActive={dateMode === 'thisWeek'}
                  onClick={() => handleDateModeChange('thisWeek')}
                  theme={theme}
                />
                <DatePickerButton
                  label="Custom"
                  isActive={dateMode === 'custom'}
                  onClick={() => handleDateModeChange('custom')}
                  theme={theme}
                />

                {/* Sync button */}
                <button
                  onClick={handleSync}
                  disabled={isLoading}
                  style={{
                    marginLeft: 'auto',
                    padding: '6px 10px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--color-text-secondary)',
                    fontSize: '14px',
                    cursor: isLoading ? 'wait' : 'pointer',
                    borderRadius: '6px',
                    transition: 'all 0.15s',
                    animation: isLoading ? 'spin 1s linear infinite' : 'none',
                  }}
                >
                  ⟳
                </button>
              </div>

              {/* Week Day Navigation (when This Week is selected) */}
              {dateMode === 'thisWeek' && (
                <div
                  style={{
                    display: 'flex',
                    gap: '4px',
                    marginBottom: '16px',
                    overflowX: 'auto',
                    paddingBottom: '4px',
                  }}
                >
                  {weekDays.map((day, index) => {
                    const isSelected = weekDayIndex === index;
                    const isToday = day.toDateString() === new Date().toDateString();

                    return (
                      <button
                        key={index}
                        onClick={() => handleWeekDaySelect(index)}
                        style={{
                          padding: '8px 12px',
                          border: `1px solid ${isSelected ? 'var(--color-accent)' : 'var(--color-border-light)'}`,
                          background: isSelected ? 'var(--color-accent-subtle-sm)' : 'transparent',
                          color: isSelected ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                          fontSize: '11px',
                          fontWeight: '500',
                          cursor: 'pointer',
                          borderRadius: '6px',
                          transition: 'all 0.15s',
                          textAlign: 'center',
                          minWidth: '50px',
                          flexShrink: 0,
                          fontFamily: getFontFamily('english'),
                        }}
                      >
                        <div>{day.toLocaleDateString('en-US', { weekday: 'short' })}</div>
                        <div style={{ fontSize: '13px', fontWeight: '700', marginTop: '2px' }}>
                          {day.getDate()}
                        </div>
                        {isToday && (
                          <div
                            style={{
                              width: '4px',
                              height: '4px',
                              background: 'var(--color-accent)',
                              borderRadius: '50%',
                              margin: '4px auto 0',
                            }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Selected Date Display */}
              <div
                style={{
                  fontSize: '12px',
                  color: 'var(--color-text-muted)',
                  marginBottom: '12px',
                  fontFamily: getFontFamily('english'),
                }}
              >
                📅 {formatDisplayDate(selectedDate)}
              </div>

              {/* Summary Metrics */}
              <SummaryMetrics
                tasks={timelineData.tasks}
                breaks={timelineData.breaks}
                member={member}
                theme={theme}
              />

              {/* Timeline */}
              {isLoading ? (
                <div
                  style={{
                    textAlign: 'center',
                    padding: '40px',
                    color: 'var(--color-text-muted)',
                  }}
                >
                  <div style={{ fontSize: '24px', marginBottom: '8px' }}>⏳</div>
                  <div style={{ fontSize: '13px' }}>Loading timeline...</div>
                </div>
              ) : timelineData.tasks.length === 0 ? (
                <div
                  style={{
                    textAlign: 'center',
                    padding: '40px',
                    color: 'var(--color-text-muted)',
                  }}
                >
                  <div style={{ fontSize: '32px', marginBottom: '8px', opacity: 0.5 }}>📋</div>
                  <div style={{ fontSize: '13px', fontFamily: getFontFamily('english') }}>
                    No tasks recorded for this day
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {timelineData.tasks.map((task, index) => {
                    // Find break after this task
                    const breakAfter = timelineData.breaks.find(b => b.afterTaskId === task.id);

                    return (
                      <React.Fragment key={task.id}>
                        <TimelineTaskCard
                          task={task}
                          theme={theme}
                          isLive={task.isLive}
                        />
                        {breakAfter && (
                          <BreakCard breakData={breakAfter} theme={theme} />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* Performance Tab */}
          {activeTab === 'performance' && (() => {
            // Show loading state
            if (isPerfLoading) {
              return (
                <div style={{ textAlign: 'center', padding: '40px', color: 'var(--color-text-muted)' }}>
                  <div style={{ fontSize: '24px', marginBottom: '8px' }}>⏳</div>
                  <div style={{ fontSize: '13px' }}>Loading performance data...</div>
                </div>
              );
            }

            // Use real data from member object and fetched performance data
            const perfWorkingDays = member.workingDays ?? memberWorkingDays;
            const perfHours = memberHoursBand(member, perfWorkingDays);
            const targetHours = perfHours.maxTarget;
            const trackedHours = member.tracked || 0;
            const totalTasks = member.tasks || 0;
            const completedTasks = member.done || 0;

            // Use fetched weekly data if available
            const weeklyData = performanceData?.weeklyHours || [];
            const projectData = performanceData?.byProject || [];

            // Calculate percentages
            const timePercent = targetHours > 0 ? Math.round((trackedHours / targetHours) * 100) : 0;
            const tasksPercent = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
            const compliancePercent = targetHours > 0
              ? Math.round(Math.min((member.complianceHours || 0) / targetHours, 1) * 100)
              : 0;

            // Build performance data
            const monitored = (settings?.team?.membersToMonitor || []).map(String);
            const monitoredMembers = monitored.length > 0
              ? storeMembers.filter(m => monitored.includes(String(m.clickUpId)))
              : storeMembers;

            // Compute rank from monitored members sorted by score descending
            const sortedByScore = [...monitoredMembers]
              .sort((a, b) => (b.score || 0) - (a.score || 0));
            const memberRank = sortedByScore.findIndex(m =>
              String(m.clickUpId) === String(member.clickUpId)
            ) + 1;

            const perfData = {
              timePercent,
              hoursState: perfHours.state,
              hoursBandText: perfHours.minTarget === perfHours.maxTarget
                ? formatHoursToHM(perfHours.maxTarget)
                : `${formatHoursToHM(perfHours.minTarget)}–${formatHoursToHM(perfHours.maxTarget)}`,
              tasksPercent,
              compliancePercent,
              score: member.score != null ? Math.round(member.score) : 0,
              previousScore: 0,
              rank: memberRank || 1,
              teamSize: monitoredMembers.length || 8,
              tracked: { current: trackedHours, target: targetHours },
              tasks: { completed: completedTasks, total: totalTasks },
              weeklyHours: weeklyData,
              byProject: projectData,
            };

            // Calculate insights from real data
            const actualDays = perfData.weeklyHours.filter(d => !d.isFuture && d.hours > 0);
            const bestDay = actualDays.length > 0
              ? actualDays.reduce((a, b) => a.hours > b.hours ? a : b)
              : { day: 'N/A', hours: 0 };

            const scoreDiff = perfData.score - perfData.previousScore;
            const percentile = Math.round(((perfData.teamSize - perfData.rank + 1) / perfData.teamSize) * 100);
            // Use member.tracked (precise) instead of summing rounded per-day values
            const totalWeekHours = trackedHours || perfData.weeklyHours.filter(d => !d.isFuture).reduce((sum, d) => sum + d.hours, 0);

            // Prepare sparkline data
            const chartMode = performanceData?.chartMode || 'day';
            const chartTitle = chartMode === 'week' ? '📈 Hours by Week' : '📈 Daily Hours Trend';
            const sparklineData = perfData.weeklyHours.filter(d => !d.isFuture).map(d => d.hours);
            const sparklineLabels = perfData.weeklyHours.filter(d => !d.isFuture).map(d => d.day);

            return (
              <>
                {/* Performance Score Hero Card */}
                <div
                  style={{
                    background: `linear-gradient(135deg, var(--color-accent-subtle-sm), var(--color-accent-subtle-xs))`,
                    border: '1px solid var(--color-accent-border)',
                    borderRadius: '12px',
                    padding: '16px',
                    marginBottom: '12px',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '8px', fontFamily: getFontFamily('english') }}>
                    {scoreMode === 'indicators' ? '⏱️ Hours vs daily minimum' : '🏆 Performance Score'}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', marginBottom: '8px' }}>
                    <div style={{ fontSize: '36px', fontWeight: '700', color: 'var(--color-text)', ...tabularNumberStyle }}>
                      {perfData.score}
                    </div>
                    <div style={{ fontSize: '18px', color: 'var(--color-text-muted)', ...tabularNumberStyle }}>{scoreMode === 'indicators' ? '%' : '/100'}</div>
                    {scoreDiff !== 0 && (
                      <div
                        style={{
                          fontSize: '12px',
                          fontWeight: '600',
                          color: scoreDiff >= 0 ? 'var(--color-success)' : 'var(--color-danger)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '2px',
                        }}
                      >
                        {scoreDiff >= 0 ? '↑' : '↓'} {Math.abs(scoreDiff)}
                      </div>
                    )}
                  </div>
                  {/* Progress bar */}
                  <div style={{ width: '100%', height: '6px', background: 'var(--color-border)', borderRadius: '3px', marginBottom: '10px', overflow: 'hidden' }}>
                    <div style={{ width: `${perfData.score}%`, height: '100%', background: 'var(--color-accent)', borderRadius: '3px' }} />
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontFamily: getFontFamily('english') }}>
                    #{perfData.rank} of {perfData.teamSize} team members • Top {percentile}%
                  </div>
                </div>

                {/* 3 Metric Cards: Time, Tasks, On-Time */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginBottom: '12px' }}>
                  {[
                    {
                      icon: '⏱️',
                      label: 'Time',
                      value: formatHoursToHM(perfData.tracked.current),
                      sub: `/ ${perfData.hoursBandText}`,
                      percent: perfData.timePercent,
                      color: hoursBandColor(perfData.hoursState),
                    },
                    {
                      icon: '✅',
                      label: 'Tasks',
                      value: `${perfData.tasks.completed}/${perfData.tasks.total}`,
                      sub: `${perfData.tasksPercent}%`,
                      percent: perfData.tasksPercent,
                      color: perfData.tasksPercent >= 80 ? 'var(--color-success)' : 'var(--color-warning)',
                    },
                    {
                      icon: '🕐',
                      label: 'Compliance',
                      value: formatHoursToHM(member.complianceHours || 0),
                      sub: `${perfData.compliancePercent}%`,
                      percent: perfData.compliancePercent,
                      color: perfData.compliancePercent >= 80 ? 'var(--color-success)' : 'var(--color-warning)',
                    },
                  ].map((m, i) => (
                    <div
                      key={i}
                      style={{
                        background: 'var(--color-inner-bg)',
                        padding: '10px',
                        borderRadius: '8px',
                        border: `1px solid var(--color-border-light)`,
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: '9px', color: 'var(--color-text-muted)', marginBottom: '4px', fontFamily: getFontFamily('english') }}>
                        {m.icon} {m.label}
                      </div>
                      <div style={{ fontSize: '16px', fontWeight: '700', color: 'var(--color-text)', ...tabularNumberStyle }}>
                        {m.value}
                      </div>
                      <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)', marginBottom: '6px', ...tabularNumberStyle }}>
                        {m.sub}
                      </div>
                      <div style={{ width: '100%', height: '4px', background: 'var(--color-border)', borderRadius: '2px', overflow: 'hidden' }}>
                        <div style={{ width: `${Math.min(m.percent, 100)}%`, height: '100%', background: m.color, borderRadius: '2px' }} />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Hours Trend - Sparkline (adapts to date range) */}
                <div
                  style={{
                    background: 'var(--color-inner-bg)',
                    padding: '14px',
                    borderRadius: '8px',
                    border: `1px solid var(--color-border-light)`,
                    marginBottom: '12px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text)', fontFamily: getFontFamily('english') }}>
                      {chartTitle}
                    </div>
                    <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)', ...tabularNumberStyle }}>
                      {formatHoursToHM(totalWeekHours)} total
                    </div>
                  </div>

                  {/* Sparkline Chart */}
                  {sparklineData.length >= 2 ? (
                    <SparklineWithStats
                      data={sparklineData}
                      labels={sparklineLabels}
                      height={80}
                      color="var(--color-accent)"
                      theme={theme}
                      formatValue={(v) => formatHoursToHM(v)}
                    />
                  ) : (
                    <div style={{ textAlign: 'center', padding: '20px', color: 'var(--color-text-muted)', fontSize: '12px' }}>
                      Not enough data for trend chart
                    </div>
                  )}

                  {/* Daily breakdown bars */}
                  <div style={{ marginTop: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-end', gap: '4px', height: '60px' }}>
                      {perfData.weeklyHours.map((data, i) => {
                        const maxHours = 8;
                        const height = Math.max((data.hours / maxHours) * 100, data.isFuture ? 0 : 5);
                        return (
                          <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px', height: '100%', justifyContent: 'flex-end' }}>
                            {!data.isFuture && data.hours > 0 && (
                              <div style={{ fontSize: '8px', color: 'var(--color-text-muted)', ...tabularNumberStyle }}>
                                {data.hours.toFixed(1)}h
                              </div>
                            )}
                            <div
                              style={{
                                width: '100%',
                                height: `${height}%`,
                                minHeight: data.isFuture ? '0' : '4px',
                                background: data.isFuture ? 'var(--color-border)' : data.hours >= targetHours ? 'var(--color-success)' : data.hours > 0 ? 'var(--color-warning)' : 'var(--color-border)',
                                borderRadius: '3px 3px 0 0',
                                opacity: data.isFuture ? 0.3 : 1,
                              }}
                            />
                            <div style={{ fontSize: '9px', color: 'var(--color-text-muted)', fontFamily: getFontFamily('english') }}>
                              {data.day}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {/* Target line indicator */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', fontSize: '9px', color: 'var(--color-text-muted)' }}>
                      <span style={{ width: '12px', borderTop: `1px dashed var(--color-text-muted)` }} />
                      <span>{targetHours}h target</span>
                    </div>
                  </div>
                </div>

                {/* Tasks by Project */}
                <div
                  style={{
                    background: 'var(--color-inner-bg)',
                    padding: '14px',
                    borderRadius: '8px',
                    border: `1px solid var(--color-border-light)`,
                    marginBottom: '12px',
                  }}
                >
                  <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text)', marginBottom: '10px', fontFamily: getFontFamily('english') }}>
                    📁 Time by Project
                  </div>
                  {perfData.byProject.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '16px', color: 'var(--color-text-muted)', fontSize: '11px' }}>
                      No project data this week
                    </div>
                  ) : (
                    perfData.byProject.map((project, i) => {
                      const maxHours = Math.max(...perfData.byProject.map(p => p.hours), 1);
                      const percent = Math.round((project.hours / maxHours) * 100);
                      return (
                        <div key={i} style={{ marginBottom: i < perfData.byProject.length - 1 ? '10px' : '0' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                            <span style={{ fontSize: '11px', color: 'var(--color-text)', fontWeight: '600', fontFamily: getAdaptiveFontFamily(project.name) }}>
                              {project.name}
                            </span>
                            <span style={{ fontSize: '10px', color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: '4px', ...tabularNumberStyle }}>
                              {formatHoursToHM(project.hours)} • {project.tasks} tasks
                            </span>
                          </div>
                          <div style={{ width: '100%', height: '6px', background: 'var(--color-border)', borderRadius: '3px', overflow: 'hidden' }}>
                            <div
                              style={{
                                width: `${percent}%`,
                                height: '100%',
                                background: 'var(--color-accent)',
                                borderRadius: '3px',
                              }}
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Insights */}
                <div
                  style={{
                    background: 'var(--color-inner-bg)',
                    padding: '12px 14px',
                    borderRadius: '8px',
                    border: `1px solid var(--color-border-light)`,
                  }}
                >
                  <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text)', marginBottom: '8px', fontFamily: getFontFamily('english') }}>
                    💡 Insights
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '10px', color: 'var(--color-text-secondary)' }}>
                    {bestDay.hours > 0 && (
                      <span style={{ background: 'var(--color-card-bg)', padding: '4px 8px', borderRadius: '4px', fontFamily: getFontFamily('english') }}>
                        Best: {bestDay.day} ({formatHoursToHM(bestDay.hours)})
                      </span>
                    )}
                    <span style={{ background: 'var(--color-card-bg)', padding: '4px 8px', borderRadius: '4px', fontFamily: getFontFamily('english') }}>
                      {performanceData?.totalTasks || totalTasks} tasks worked this week
                    </span>
                    {perfData.hoursState === 'onTarget' && (
                      <span style={{ background: 'var(--color-success-subtle)', color: 'var(--color-success)', padding: '4px 8px', borderRadius: '4px', fontFamily: getFontFamily('english') }}>
                        On target
                      </span>
                    )}
                    {perfData.hoursState === 'over' && (
                      <span style={{ background: 'color-mix(in srgb, var(--color-overtime) 12%, transparent)', color: 'var(--color-overtime)', padding: '4px 8px', borderRadius: '4px', fontFamily: getFontFamily('english') }}>
                        {hoursBandLabel('over')}
                      </span>
                    )}
                    {perfData.hoursState === 'under' && perfData.tracked.current > 0 && (
                      <span style={{ background: 'var(--color-warning-subtle)', color: 'var(--color-warning)', padding: '4px 8px', borderRadius: '4px', fontFamily: getFontFamily('english') }}>
                        {hoursBandLabel('under')}
                      </span>
                    )}
                  </div>
                </div>
              </>
            );
          })()}

          {/* Leaves Tab */}
          {activeTab === 'leaves' && (() => {
            // Use real leaves data from state, or show loading/empty state
            if (!leavesData) {
              return (
                <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--color-text-secondary)' }}>
                  <div style={{ fontSize: '24px', marginBottom: '12px' }}>📅</div>
                  <div style={{ fontSize: '14px' }}>Loading leave data...</div>
                </div>
              );
            }

            // Total leave balance = annual + sick + bonus quotas combined
            const totalQuota = leavesData.annual.total + leavesData.sick.total + leavesData.bonus.total;
            const totalUsed = leavesData.annual.used + leavesData.sick.used + leavesData.bonus.used;
            const totalRemaining = totalQuota - totalUsed;
            const usedPercent = totalQuota > 0
              ? Math.round((totalUsed / totalQuota) * 100)
              : 0;
            const annualRemaining = leavesData.annual.total - leavesData.annual.used;
            const daysToLose = Math.max(0, annualRemaining - leavesData.annual.maxTransfer);

            // Generate mini calendar for current month
            const today = new Date();
            const currentMonth = today.getMonth();
            const currentYear = today.getFullYear();
            const firstDay = new Date(currentYear, currentMonth, 1).getDay();
            const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
            const monthName = today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

            // Use calendar events from leavesData
            const calendarEvents = leavesData.calendarEvents || {};

            return (
              <>
                {/* Year Overview Hero Card */}
                <div
                  style={{
                    background: `linear-gradient(135deg, var(--color-accent-subtle-sm), var(--color-accent-subtle-xs))`,
                    border: '1px solid var(--color-accent-border)',
                    borderRadius: '12px',
                    padding: '16px',
                    marginBottom: '12px',
                  }}
                >
                  <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '8px', fontFamily: getFontFamily('english') }}>
                    📅 {leavesData.year} Leave Balance
                  </div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '8px' }}>
                    <div style={{ fontSize: '28px', fontWeight: '700', color: 'var(--color-text)', ...tabularNumberStyle }}>
                      {totalRemaining}
                    </div>
                    <div style={{ fontSize: '14px', color: 'var(--color-text-muted)' }}>days remaining</div>
                    <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', ...tabularNumberStyle }}>
                      (of {totalQuota})
                    </div>
                  </div>
                  {/* Progress bar */}
                  <div style={{ width: '100%', height: '6px', background: 'var(--color-border)', borderRadius: '3px', marginBottom: '10px', overflow: 'hidden' }}>
                    <div style={{ width: `${usedPercent}%`, height: '100%', background: 'var(--color-accent)', borderRadius: '3px' }} />
                  </div>
                  <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontFamily: getFontFamily('english') }}>
                    {daysToLose > 0 && (
                      <span style={{ color: 'var(--color-warning)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        ⚠️ {daysToLose} days expire Dec 31
                      </span>
                    )}
                    <span>Max {leavesData.annual.maxTransfer} days transfer</span>
                  </div>
                </div>

                {/* 3 Leave Type Cards */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginBottom: '12px' }}>
                  {[
                    { icon: '🏖️', type: 'Annual', used: leavesData.annual.used, total: leavesData.annual.total, color: 'var(--color-accent)' },
                    { icon: '🏥', type: 'Sick', used: leavesData.sick.used, total: leavesData.sick.total, color: 'var(--color-warning)' },
                    { icon: '🎁', type: 'Bonus', used: leavesData.bonus.used, total: leavesData.bonus.total, color: 'var(--color-success)' },
                  ].map((q, i) => (
                    <div
                      key={i}
                      style={{
                        background: 'var(--color-inner-bg)',
                        padding: '10px',
                        borderRadius: '8px',
                        border: `1px solid var(--color-border-light)`,
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: '9px', color: 'var(--color-text-muted)', marginBottom: '4px', fontFamily: getFontFamily('english') }}>
                        {q.icon} {q.type}
                      </div>
                      <div style={{ fontSize: '16px', fontWeight: '700', color: 'var(--color-text)', ...tabularNumberStyle }}>
                        {q.total - q.used}
                      </div>
                      <div style={{ fontSize: '9px', color: 'var(--color-text-secondary)', ...tabularNumberStyle }}>
                        {q.used}/{q.total} used
                      </div>
                    </div>
                  ))}
                </div>

                {/* Mini Calendar with Month Navigation */}
                {(() => {
                  const calMonth = calendarDate.getMonth();
                  const calYear = calendarDate.getFullYear();
                  const calFirstDay = new Date(calYear, calMonth, 1).getDay();
                  const calDaysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
                  const calMonthName = calendarDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
                  const calEvents = buildCalendarEvents(memberLeavesRaw, calMonth, calYear);
                  const isCurrentMonth = calMonth === today.getMonth() && calYear === today.getFullYear();

                  // Leave type colors (not theme.accent — use explicit colors)
                  const leaveColor = '#3b82f6'; // blue
                  const wfhColor = '#8b5cf6'; // purple
                  const holidayColor = '#f59e0b'; // amber

                  return (
                    <div
                      style={{
                        background: 'var(--color-inner-bg)',
                        padding: '12px',
                        borderRadius: '8px',
                        border: `1px solid var(--color-border-light)`,
                        marginBottom: '12px',
                      }}
                    >
                      {/* Month navigation */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                        <button
                          onClick={() => setCalendarDate(new Date(calYear, calMonth - 1, 1))}
                          style={{ background: 'none', border: `1px solid var(--color-border)`, borderRadius: '4px', color: 'var(--color-text)', cursor: 'pointer', padding: '2px 8px', fontSize: '14px' }}
                        >&lsaquo;</button>
                        <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text)', fontFamily: getFontFamily('english') }}>
                          {calMonthName}
                        </span>
                        <button
                          onClick={() => setCalendarDate(new Date(calYear, calMonth + 1, 1))}
                          style={{ background: 'none', border: `1px solid var(--color-border)`, borderRadius: '4px', color: 'var(--color-text)', cursor: 'pointer', padding: '2px 8px', fontSize: '14px' }}
                        >&rsaquo;</button>
                      </div>
                      {/* Day headers */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px', marginBottom: '4px' }}>
                        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                          <div key={d} style={{ fontSize: '8px', color: 'var(--color-text-muted)', textAlign: 'center', fontFamily: getFontFamily('english') }}>
                            {d}
                          </div>
                        ))}
                      </div>
                      {/* Calendar grid */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px' }}>
                        {Array.from({ length: calFirstDay }).map((_, i) => (
                          <div key={`empty-${i}`} style={{ height: '24px' }} />
                        ))}
                        {Array.from({ length: calDaysInMonth }).map((_, i) => {
                          const day = i + 1;
                          const isTodayDay = isCurrentMonth && day === today.getDate();
                          const event = calEvents[day];
                          let bgColor = 'transparent';
                          let textColor = 'var(--color-text-secondary)';
                          if (event === 'leave') { bgColor = leaveColor; textColor = '#fff'; }
                          if (event === 'wfh') { bgColor = wfhColor; textColor = '#fff'; }
                          if (event === 'holiday') { bgColor = holidayColor; textColor = '#fff'; }
                          return (
                            <div
                              key={day}
                              style={{
                                height: '24px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '9px',
                                fontWeight: isTodayDay ? '700' : '500',
                                color: textColor,
                                background: bgColor,
                                borderRadius: '4px',
                                border: isTodayDay ? `2px solid var(--color-text)` : 'none',
                                ...tabularNumberStyle,
                              }}
                            >
                              {day}
                            </div>
                          );
                        })}
                      </div>
                      {/* Legend */}
                      <div style={{ display: 'flex', gap: '12px', marginTop: '8px', fontSize: '8px', color: 'var(--color-text-muted)', fontFamily: getFontFamily('english') }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <span style={{ width: '8px', height: '8px', background: leaveColor, borderRadius: '2px' }} /> Leave
                        </span>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <span style={{ width: '8px', height: '8px', background: wfhColor, borderRadius: '2px' }} /> WFH
                        </span>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <span style={{ width: '8px', height: '8px', background: holidayColor, borderRadius: '2px' }} /> Holiday
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Upcoming (Combined Leaves + WFH) */}
                <div
                  style={{
                    background: 'var(--color-inner-bg)',
                    padding: '12px',
                    borderRadius: '8px',
                    border: `1px solid var(--color-border-light)`,
                    marginBottom: '12px',
                  }}
                >
                  <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text)', marginBottom: '10px', fontFamily: getFontFamily('english') }}>
                    📋 Upcoming
                  </div>
                  {leavesData.upcoming.map((item, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '8px',
                        background: 'var(--color-card-bg)',
                        borderRadius: '6px',
                        marginBottom: i < leavesData.upcoming.length - 1 ? '6px' : '0',
                        border: `1px solid var(--color-border-light)`,
                      }}
                    >
                      <div style={{ fontSize: '16px' }}>{item.icon}</div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: '10px', fontWeight: '600', color: 'var(--color-text)', fontFamily: getFontFamily('english') }}>
                          {item.date} {item.day && `(${item.day})`}
                        </div>
                        <div style={{ fontSize: '9px', color: 'var(--color-text-secondary)', fontFamily: getFontFamily('english') }}>
                          {item.label} {item.days && `(${item.days}d)`}
                        </div>
                      </div>
                      <div
                        style={{
                          padding: '3px 6px',
                          borderRadius: '4px',
                          fontSize: '8px',
                          fontWeight: '600',
                          textTransform: 'uppercase',
                          background:
                            item.status === 'approved' ? 'var(--color-success-subtle)' :
                            item.status === 'scheduled' ? 'rgba(139, 92, 246, 0.12)' :
                            'var(--color-warning-subtle)',
                          color:
                            item.status === 'approved' ? 'var(--color-success)' :
                            item.status === 'scheduled' ? '#8b5cf6' :
                            'var(--color-warning)',
                          fontFamily: getFontFamily('english'),
                        }}
                      >
                        {item.status}
                      </div>
                    </div>
                  ))}
                </div>

                {/* WFH This Month */}
                <div
                  style={{
                    background: 'var(--color-inner-bg)',
                    padding: '12px',
                    borderRadius: '8px',
                    border: `1px solid var(--color-border-light)`,
                    marginBottom: '12px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text)', fontFamily: getFontFamily('english') }}>
                      🏠 WFH This Month
                    </div>
                    <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)', ...tabularNumberStyle }}>
                      {leavesData.wfh.usedThisMonth}/{leavesData.wfh.monthlyQuota} used
                    </div>
                  </div>
                  <div style={{ width: '100%', height: '6px', background: 'var(--color-border)', borderRadius: '3px', marginBottom: '8px', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${(leavesData.wfh.usedThisMonth / leavesData.wfh.monthlyQuota) * 100}%`,
                        height: '100%',
                        background: '#8b5cf6',
                        borderRadius: '3px',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: '9px', color: 'var(--color-text-secondary)', fontFamily: getFontFamily('english') }}>
                    {leavesData.wfh.monthlyQuota} days/month quota
                  </div>
                </div>

                {/* Smart Suggestions */}
                <div
                  style={{
                    background: 'var(--color-inner-bg)',
                    padding: '12px',
                    borderRadius: '8px',
                    border: `1px solid var(--color-border-light)`,
                  }}
                >
                  <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text)', marginBottom: '8px', fontFamily: getFontFamily('english') }}>
                    💡 Suggestions
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {leavesData.suggestions.map((s, i) => (
                      <div
                        key={i}
                        style={{
                          fontSize: '10px',
                          color: 'var(--color-text-secondary)',
                          padding: '6px 10px',
                          background: 'var(--color-card-bg)',
                          borderRadius: '4px',
                          fontFamily: getFontFamily('english'),
                        }}
                      >
                        • {s}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      </div>

      {/* Animations */}
      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes modalSlideIn {
          from { opacity: 0; transform: scale(0.98) translateY(-10px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes softPulse {
          0%, 100% { box-shadow: 0 0 12px var(--color-working-glow-sm); }
          50% { box-shadow: 0 0 20px var(--color-working-glow); }
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
};

export default MemberDetailModal;
