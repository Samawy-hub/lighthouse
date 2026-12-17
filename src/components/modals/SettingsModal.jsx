/**
 * Settings Modal Component
 *
 * Comprehensive settings management with 7 tabs:
 * - ClickUp Integration
 * - Team Configuration
 * - Score Configuration
 * - Thresholds
 * - Sync & Cache
 * - Calendar & Schedule
 * - Display Preferences
 */

import React, { useState, useEffect, useMemo } from 'react';
import { logger } from '../../utils/logger';
import { useSettings } from '../../hooks/useSettings';
import { useTheme } from '../../hooks/useTheme';
import { useWindowSize } from '../../hooks/useWindowSize';
import { useAppStore } from '../../stores/useAppStore';
import {
  validateClickUpApiKey,
} from '../../utils/settingsValidation';
import {
  SYNC_INTERVAL_OPTIONS,
  CACHE_CLEAR_OPTIONS,
  WORK_DAYS,
  DEFAULT_MEMBER_QUOTAS,
} from '../../constants/defaults';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db';
import { useIsAdmin } from '../../stores/useAppStore';
import { isProxyMode } from '../../services/apiTransport';
import { tabularNumberStyle } from '../../utils/typography';
import { fetchTeamMembers } from '../../utils/clickupHelpers';
import TrackedProjectsEditor from '../settings/TrackedProjectsEditor';
import { hexToRgba } from '../../utils/colorHelpers';
import { lockScroll, unlockScroll } from '../../utils/scrollLock';
import { getAdaptiveFontFamily } from '../../utils/typography';
import { getHoursBand } from '../../utils/hoursBand';
import StatusRulesEditor from '../settings/StatusRulesEditor';
import RiskSettingsEditor from '../settings/RiskSettingsEditor';

// Egyptian Public Holidays 2026
const EGYPTIAN_HOLIDAYS_2026 = [
  { date: '2026-01-07', name: 'Coptic Christmas' },
  { date: '2026-01-25', name: 'Revolution Day (Jan 25)' },
  { date: '2026-03-20', name: 'Eid al-Fitr (expected)' },
  { date: '2026-03-21', name: 'Eid al-Fitr Day 2' },
  { date: '2026-03-22', name: 'Eid al-Fitr Day 3' },
  { date: '2026-04-20', name: 'Sham El-Nessim' },
  { date: '2026-04-25', name: 'Sinai Liberation Day' },
  { date: '2026-05-01', name: 'Labour Day' },
  { date: '2026-05-27', name: 'Eid al-Adha (expected)' },
  { date: '2026-05-28', name: 'Eid al-Adha Day 2' },
  { date: '2026-05-29', name: 'Eid al-Adha Day 3' },
  { date: '2026-06-17', name: 'Islamic New Year (expected)' },
  { date: '2026-06-30', name: 'June 30 Revolution Day' },
  { date: '2026-07-23', name: 'Revolution Day (Jul 23)' },
  { date: '2026-08-26', name: "Prophet's Birthday (expected)" },
  { date: '2026-10-06', name: 'Armed Forces Day' },
];

// Section header component
const SectionHeader = ({ title, description, theme }) => (
  <div style={{ marginBottom: '8px', paddingBottom: '8px', borderBottom: `1px solid var(--color-border)` }}>
    <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--color-text)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{title}</div>
    {description && <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginTop: '2px' }}>{description}</div>}
  </div>
);

// Reusable UI components
const FieldLabel = ({ children, theme }) => (
  <label style={{ display: 'block', marginBottom: '8px', fontSize: '14px', fontWeight: '500', color: 'var(--color-text)' }}>
    {children}
  </label>
);

const FieldHint = ({ children, theme }) => (
  <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--color-text-secondary)' }}>{children}</p>
);

const inputStyle = (theme, width = '100%') => ({
  width,
  padding: '10px 12px',
  background: 'var(--color-inner-bg)',
  border: `1px solid var(--color-border)`,
  borderRadius: '8px',
  color: 'var(--color-text)',
  fontSize: '14px',
});

const selectStyle = (theme) => inputStyle(theme, '100%');

// Toggle switch with green active state + visible knob
const ToggleSwitch = ({ value, onChange, theme }) => (
  <button
    onClick={onChange}
    style={{
      width: '48px',
      height: '28px',
      background: value ? '#10B981' : 'var(--color-border)',
      border: 'none',
      borderRadius: '14px',
      position: 'relative',
      cursor: 'pointer',
      transition: 'background 0.2s',
      flexShrink: 0,
    }}
  >
    <div
      style={{
        width: '20px',
        height: '20px',
        background: '#ffffff',
        borderRadius: '50%',
        position: 'absolute',
        top: '4px',
        left: value ? '24px' : '4px',
        transition: 'left 0.2s',
      }}
    />
  </button>
);

// Primary button
const PrimaryButton = ({ children, onClick, disabled, small }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    style={{
      padding: small ? '8px 16px' : '10px 20px',
      background: '#ffffff',
      border: 'none',
      borderRadius: '8px',
      color: '#000000',
      fontSize: small ? '13px' : '14px',
      fontWeight: '500',
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.6 : 1,
    }}
  >
    {children}
  </button>
);

const SettingsModal = ({ isOpen, onClose, theme }) => {
  const { setTheme: setAppTheme } = useTheme();
  const { settings, updateSettings, resetSettings } = useSettings();
  const { isMobile } = useWindowSize();
  const storeMembers = useAppStore(state => state.members);
  // ClickUp calls in Settings use the signed-in connection; Settings keeps no copy of the key (A-076).
  const connection = useAppStore(state => state.auth);
  const credential = connection?.apiKey || '';
  const workspaceId = connection?.teamId || '';
  const proxyMode = isProxyMode();
  const projectBreakdown = useAppStore(state => state.projectBreakdown);
  const seenStatuses = useMemo(
    () => Object.values(projectBreakdown || {}).flatMap((p) => Object.keys(p?.statuses || {})),
    [projectBreakdown]
  );
  const isAdmin = useIsAdmin();
  const auditLogs = useLiveQuery(
    () => db.auditLogs.orderBy('login_time').reverse().limit(200).toArray(),
    []
  );
  const [activeTab, setActiveTab] = useState('clickup');
  const [apiValidation, setApiValidation] = useState({ status: 'idle', message: '', user: null });
  const [isValidating, setIsValidating] = useState(false);

  // Toast
  const [saveToast, setSaveToast] = useState(null);
  const showToast = (message, type = 'success') => {
    setSaveToast({ message, type });
    setTimeout(() => setSaveToast(null), 2200);
  };

  // Team members state
  const [clickUpMembers, setClickUpMembers] = useState([]);
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [membersError, setMembersError] = useState(null);


  // Handle ESC key and body scroll lock
  useEffect(() => {
    const handleEsc = (e) => { if (e.key === 'Escape') onClose(); };
    if (isOpen) {
      document.addEventListener('keydown', handleEsc);
      lockScroll();
    }
    return () => {
      document.removeEventListener('keydown', handleEsc);
      if (isOpen) unlockScroll();
    };
  }, [isOpen, onClose]);

  // Auto-load members when modal opens: use synced members from store/db,
  // then try ClickUp API for fresh data
  useEffect(() => {
    if (!isOpen) return;

    const loadMembers = async () => {
      // 1. First populate from already-synced store members (instant, no API call)
      if (storeMembers && storeMembers.length > 0 && clickUpMembers.length === 0) {
        const fromStore = storeMembers.map(m => ({
          id: m.clickUpId ? String(m.clickUpId) : String(m.id),
          username: m.name,
          profilePicture: m.profilePicture || null,
          color: m.clickUpColor || null,
          initials: m.name ? m.name.substring(0, 2).toUpperCase() : '??',
        }));
        setClickUpMembers(fromStore);
      }

      // 2. Also try db.members for any persisted data not in store
      if (clickUpMembers.length === 0) {
        try {
          const dbMembers = await db.members.toArray();
          if (dbMembers && dbMembers.length > 0) {
            const fromDb = dbMembers.map(m => ({
              id: m.clickUpId ? String(m.clickUpId) : String(m.id),
              username: m.name,
              profilePicture: m.profilePicture || null,
              color: m.clickUpColor || null,
              initials: m.name ? m.name.substring(0, 2).toUpperCase() : '??',
            }));
            setClickUpMembers(fromDb);
          }
        } catch (err) {
          logger.warn('Could not load members from db:', err);
        }
      }

      // 3. Try API fetch for latest data (non-blocking, enriches the list)
      if (credential && workspaceId) {
        try {
          const apiMembers = await fetchTeamMembers(credential, workspaceId);
          if (apiMembers && apiMembers.length > 0) {
            // Normalize IDs to strings for consistency
            const normalized = apiMembers.map(m => ({
              ...m,
              id: String(m.id),
            }));
            setClickUpMembers(normalized);
          }
        } catch (err) {
          // Silently fail — we already have store/db members as fallback
          logger.warn('API fetch failed, using cached members:', err.message);
        }
      }
    };

    loadMembers();
  }, [isOpen, credential, workspaceId]);

  if (!isOpen) return null;

  // === Handlers ===

  const handleValidateApiKey = async () => {
    if (!credential) {
      setApiValidation({ status: 'error', message: 'Sign in first' });
      return;
    }
    setIsValidating(true);
    setApiValidation({ status: 'validating', message: 'Validating...' });
    try {
      const result = await validateClickUpApiKey(credential);
      if (result.valid) {
        setApiValidation({ status: 'success', message: `Connected as ${result.user.username}`, user: result.user });
      } else {
        setApiValidation({ status: 'error', message: result.error || 'Validation failed' });
      }
    } catch {
      setApiValidation({ status: 'error', message: 'Validation timed out' });
    }
    setIsValidating(false);
  };

  const handleIndependentWeightChange = (key, newPercent) => {
    const fraction = newPercent / 100;
    updateSettings({
      score: {
        ...settings.score,
        weights: { ...settings.score.weights, [key]: fraction }
      }
    });
  };

  const handleClearCache = async () => {
    try {
      await db.members.clear();
      // Also clear time entry cache (historical day-level cache)
      const { timeEntryCache } = await import('../../services/timeEntryCacheService');
      await timeEntryCache.clearAll();
      showToast('Cache cleared successfully');
    } catch (error) {
      showToast(`Failed to clear cache: ${error.message}`, 'error');
    }
  };

  const handleReloadAllData = async () => {
    try {
      // Clear time entry cache + task caches
      const { timeEntryCache } = await import('../../services/timeEntryCacheService');
      await timeEntryCache.clearAll();
      await db.clickUpTasks.clear();
      await db.taskSyncMeta.clear();
      // Force a full re-sync by momentarily switching to a dummy preset then back.
      // This guarantees the dateRange useEffect detects a change even if the
      // current range values are identical to the previous ones.
      const { dateRange, setDateRange } = useAppStore.getState();
      setDateRange(null, null, '__reload__');
      setTimeout(() => {
        setDateRange(
          dateRange?.startDate || null,
          dateRange?.endDate || null,
          dateRange?.preset || 'today'
        );
      }, 50);
      showToast('Cache cleared — reloading all data from ClickUp...');
    } catch (error) {
      showToast(`Failed to reload data: ${error.message}`, 'error');
    }
  };

  const handleReset = () => {
    if (confirm('Are you sure you want to reset all settings to defaults?')) {
      resetSettings();
      setApiValidation({ status: 'idle', message: '', user: null });
      showToast('Settings reset to defaults');
    }
  };

  const handleFetchMembers = async () => {
    if (!credential || !workspaceId) { setMembersError('Sign in first'); return; }
    setIsLoadingMembers(true);
    setMembersError(null);
    try {
      const members = await fetchTeamMembers(credential, workspaceId);
      setClickUpMembers(members);
    } catch (error) { setMembersError(error.message); }
    finally { setIsLoadingMembers(false); }
  };

  const handleToggleMember = (memberId, checked) => {
    const strId = String(memberId);
    const cur = (settings.team?.membersToMonitor || []).map(String);
    updateSettings({ team: { ...settings.team, membersToMonitor: checked ? [...cur, strId] : cur.filter(id => id !== strId) } });
  };

  const handleSelectAllMembers = () => updateSettings({ team: { ...settings.team, membersToMonitor: clickUpMembers.map(m => String(m.id)) } });
  const handleDeselectAllMembers = () => updateSettings({ team: { ...settings.team, membersToMonitor: [] } });

  const handleUpdateLeaveQuota = (memberId, days) => {
    updateSettings({ team: { ...settings.team, leaveQuotas: { ...(settings.team?.leaveQuotas || {}), [memberId]: days } } });
  };

  const handleUpdateWfhQuota = (memberId, days) => {
    updateSettings({ team: { ...settings.team, wfhQuotas: { ...(settings.team?.wfhQuotas || {}), [memberId]: days } } });
  };

  const handleUpdateSickQuota = (memberId, days) => {
    updateSettings({
      team: {
        ...settings.team,
        sickQuotas: { ...(settings.team?.sickQuotas || {}), [memberId]: days },
      },
    });
  };

  const handleUpdateBonusQuota = (memberId, days) => {
    updateSettings({
      team: {
        ...settings.team,
        bonusQuotas: { ...(settings.team?.bonusQuotas || {}), [memberId]: days },
      },
    });
  };

  const handleAddHoliday = () => {
    const cur = settings.schedule?.publicHolidays || [];
    updateSettings({ schedule: { ...settings.schedule, publicHolidays: [...cur, { date: '', name: '' }] } });
  };

  const handleUpdateHoliday = (index, field, value) => {
    const cur = [...(settings.schedule?.publicHolidays || [])];
    cur[index] = { ...cur[index], [field]: value };
    updateSettings({ schedule: { ...settings.schedule, publicHolidays: cur } });
  };

  const handleRemoveHoliday = (index) => {
    const cur = [...(settings.schedule?.publicHolidays || [])];
    cur.splice(index, 1);
    updateSettings({ schedule: { ...settings.schedule, publicHolidays: cur } });
  };

  const handleLoadEgyptianHolidays = () => {
    const cur = settings.schedule?.publicHolidays || [];
    const existingDates = new Set(cur.map(h => h.date));
    const newOnes = EGYPTIAN_HOLIDAYS_2026.filter(h => !existingDates.has(h.date));
    updateSettings({ schedule: { ...settings.schedule, publicHolidays: [...cur, ...newOnes].sort((a, b) => a.date.localeCompare(b.date)) } });
    showToast(`Added ${newOnes.length} Egyptian holidays`);
  };

  // Tab config
  const tabs = [
    { id: 'clickup', label: 'ClickUp', icon: '🔗' },
    { id: 'team', label: 'Team', icon: '👥' },
    { id: 'score', label: 'Score', icon: '📊' },
    { id: 'thresholds', label: 'Thresholds', icon: '⏱️' },
    { id: 'risk', label: 'At-risk', icon: '⚠️' },
    { id: 'sync', label: 'Sync', icon: '🔄' },
    { id: 'calendar', label: 'Calendar', icon: '📅' },
    { id: 'display', label: 'Display', icon: '🎨' },
    ...(isAdmin ? [{ id: 'audit', label: 'Audit', icon: '🔐' }] : []),
  ];

  const selectedCount = (settings.team?.membersToMonitor || []).length;
  const totalCount = clickUpMembers.length;

  // Score weight config with colors and descriptions
  const weightConfig = [
    { key: 'trackedTime', label: 'Tracked Time', desc: 'Hours tracked vs daily target', color: '#3b82f6' },
    { key: 'tasksWorked', label: 'Tasks Worked', desc: 'Number of tasks worked on', color: '#8b5cf6' },
    { key: 'tasksDone', label: 'Tasks Done', desc: 'Completion rate of assigned tasks', color: '#10b981' },
    { key: 'compliance', label: 'Compliance', desc: 'Hours within work window', color: '#f59e0b' },
  ];

  return (
    <div
      style={{
        position: 'fixed', inset: 0,
        background: 'rgba(0, 0, 0, 0.85)',
        backdropFilter: 'blur(8px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        zIndex: 1000,
        padding: isMobile ? '0' : '20px',
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: 'var(--color-card-bg)',
          border: isMobile ? 'none' : `1px solid var(--color-border)`,
          borderRadius: isMobile ? '0' : '16px',
          maxWidth: isMobile ? '100%' : '900px',
          width: '100%',
          height: isMobile ? '100%' : 'auto',
          maxHeight: isMobile ? '100%' : '90vh',
          overflow: 'hidden',
          display: 'flex', flexDirection: 'column',
          position: 'relative',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ padding: isMobile ? '14px 16px' : '18px 24px', borderBottom: `1px solid var(--color-border)`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: isMobile ? '20px' : '24px', fontWeight: '600', color: 'var(--color-text)' }}>Settings</h2>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--color-text-secondary)', fontSize: '24px', cursor: 'pointer', padding: '10px 8px', minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
        </div>

        {/* Toast */}
        {saveToast && (
          <div style={{
            position: 'absolute', top: '72px', left: '50%', transform: 'translateX(-50%)', zIndex: 1001,
            padding: '8px 20px', borderRadius: '8px', fontSize: '13px', fontWeight: '500', pointerEvents: 'none',
            background: saveToast.type === 'success' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
            color: saveToast.type === 'success' ? '#10B981' : '#EF4444',
            border: `1px solid ${saveToast.type === 'success' ? 'rgba(16,185,129,0.3)' : 'rgba(239,68,68,0.3)'}`,
          }}>{saveToast.message}</div>
        )}

        {/* Tabs */}
        <div style={{
          display: 'flex', gap: '2px', padding: `10px ${isMobile ? '10px' : '16px'} 0`,
          borderBottom: `1px solid var(--color-border)`,
          overflowX: 'auto', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none',
        }}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                background: activeTab === tab.id ? 'var(--color-inner-bg)' : 'transparent',
                borderTop: activeTab === tab.id ? `1px solid var(--color-border)` : '1px solid transparent',
                borderLeft: activeTab === tab.id ? `1px solid var(--color-border)` : '1px solid transparent',
                borderRight: activeTab === tab.id ? `1px solid var(--color-border)` : '1px solid transparent',
                borderBottom: 'none',
                borderRadius: '8px 8px 0 0',
                padding: isMobile ? '8px 10px' : '10px 14px',
                color: activeTab === tab.id ? 'var(--color-text)' : 'var(--color-text-secondary)',
                fontSize: '13px',
                fontWeight: activeTab === tab.id ? '600' : '400',
                cursor: 'pointer', whiteSpace: 'nowrap',
                display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0,
              }}
            >
              <span>{tab.icon}</span>
              {!isMobile && <span>{tab.label}</span>}
            </button>
          ))}
          {/* Spacer so last tab gets right padding even when overflowing */}
          <div style={{ flexShrink: 0, width: isMobile ? '10px' : '16px' }} />
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: isMobile ? '16px' : '24px', paddingBottom: '60px' }}>

          {/* ========== CLICKUP TAB ========== */}
          {activeTab === 'clickup' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div data-testid="settings-connection">
                <FieldLabel theme={theme}>Connection</FieldLabel>
                <FieldHint theme={theme}>
                  {proxyMode
                    ? 'Through the Lighthouse server. The ClickUp key is kept on the server, not on this device.'
                    : 'Directly to ClickUp with the key you signed in with. The key is kept on this device only.'}
                </FieldHint>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '10px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>
                    Workspace <span style={{ color: 'var(--color-text)', ...tabularNumberStyle }}>{workspaceId || 'not signed in'}</span>
                  </span>
                  <PrimaryButton onClick={handleValidateApiKey} disabled={isValidating || !credential} small>
                    {isValidating ? 'Checking...' : 'Check connection'}
                  </PrimaryButton>
                </div>
                {apiValidation.status !== 'idle' && (
                  <div style={{
                    marginTop: '8px', padding: '8px 12px', borderRadius: '6px', fontSize: '13px',
                    background: apiValidation.status === 'success' ? 'rgba(16,185,129,0.1)' : apiValidation.status === 'error' ? 'rgba(239,68,68,0.1)' : 'var(--color-inner-bg)',
                    color: apiValidation.status === 'success' ? '#10B981' : apiValidation.status === 'error' ? '#EF4444' : 'var(--color-text-secondary)',
                  }}>{apiValidation.message}</div>
                )}
                <FieldHint theme={theme}>To use another key or workspace, sign out and sign in again.</FieldHint>
              </div>

              {/* Projects to Track */}
              <div>
                <FieldLabel theme={theme}>Projects to Track</FieldLabel>
                <FieldHint theme={theme}>Lists or folders the dashboard groups work under. Give each one a display name and color.</FieldHint>
                <div style={{ marginTop: '12px' }}>
                  <TrackedProjectsEditor
                    value={settings.clickup?.projectsToTrack}
                    onChange={(projectsToTrack) => updateSettings({ clickup: { ...settings.clickup, projectsToTrack } })}
                    apiKey={credential}
                    teamId={workspaceId}
                  />
                </div>
              </div>

              {/* Leave & WFH List IDs */}
              <div>
                <FieldLabel theme={theme}>Leave Tracking List ID</FieldLabel>
                <FieldHint theme={theme}>Fields: Start of Time-Off, End of Time-Off, Requested Days</FieldHint>
                <input type="text" value={settings.clickup.leaveListId || ''}
                  onChange={(e) => updateSettings({ clickup: { ...settings.clickup, leaveListId: e.target.value } })}
                  placeholder="e.g., 123456789" style={{ ...inputStyle(theme), marginTop: '8px' }} />
              </div>
              <div>
                <FieldLabel theme={theme}>WFH Tracking List ID</FieldLabel>
                <FieldHint theme={theme}>Field: WFH Date Request</FieldHint>
                <input type="text" value={settings.clickup.wfhListId || ''}
                  onChange={(e) => updateSettings({ clickup: { ...settings.clickup, wfhListId: e.target.value } })}
                  placeholder="e.g., 987654321" style={{ ...inputStyle(theme), marginTop: '8px' }} />
              </div>
            </div>
          )}

          {/* ========== TEAM TAB ========== */}
          {activeTab === 'team' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div>
                <SectionHeader title="Team Members" description="Select members to appear on dashboard and affect team averages" theme={theme} />
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap' }}>
                  <PrimaryButton onClick={handleFetchMembers} disabled={isLoadingMembers || !credential || !workspaceId} small>
                    {isLoadingMembers ? 'Loading...' : 'Load Members'}
                  </PrimaryButton>
                  {totalCount > 0 && (
                    <>
                      <button onClick={handleSelectAllMembers} style={{ padding: '8px 12px', background: 'transparent', border: `1px solid var(--color-border)`, borderRadius: '6px', color: 'var(--color-text-secondary)', fontSize: '12px', cursor: 'pointer' }}>Select All</button>
                      <button onClick={handleDeselectAllMembers} style={{ padding: '8px 12px', background: 'transparent', border: `1px solid var(--color-border)`, borderRadius: '6px', color: 'var(--color-text-secondary)', fontSize: '12px', cursor: 'pointer' }}>Deselect All</button>
                      <span style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginLeft: 'auto' }}>{selectedCount} of {totalCount} selected</span>
                    </>
                  )}
                </div>

                {membersError && <div style={{ padding: '8px 12px', borderRadius: '6px', fontSize: '13px', background: 'rgba(239,68,68,0.1)', color: '#EF4444', marginBottom: '12px' }}>{membersError}</div>}

                {totalCount > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '6px', maxHeight: 'min(280px, 40vh)', overflowY: 'auto', padding: '4px' }}>
                    {clickUpMembers.map((member) => {
                      const memberId = member.id;
                      const memberName = member.username || 'Unknown';
                      const memberAvatar = member.profilePicture;
                      const isSelected = (settings.team?.membersToMonitor || []).some(id => String(id) === String(memberId));
                      return (
                        <div key={memberId} style={{
                          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', padding: '8px 6px', borderRadius: '8px',
                          background: isSelected ? hexToRgba('#10B981', 0.08) : 'var(--color-inner-bg)',
                          border: isSelected ? '1px solid rgba(16,185,129,0.3)' : `1px solid var(--color-border)`,
                          cursor: 'pointer', transition: 'all 0.15s', position: 'relative',
                        }} onClick={() => handleToggleMember(memberId, !isSelected)}>
                          {isSelected && (
                            <div style={{ position: 'absolute', top: '4px', right: '4px', width: '14px', height: '14px', borderRadius: '50%', background: '#10B981', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <span style={{ fontSize: '9px', color: '#fff', lineHeight: 1 }}>✓</span>
                            </div>
                          )}
                          {memberAvatar ? (
                            <img src={memberAvatar} alt={memberName} style={{ width: '32px', height: '32px', borderRadius: '8px', objectFit: 'cover' }} />
                          ) : (
                            <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: member.color || 'var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: member.color ? '#ffffff' : 'var(--color-text)', fontSize: '12px', fontWeight: '600', fontFamily: getAdaptiveFontFamily(memberName) }}>
                              {memberName.substring(0, 2).toUpperCase()}
                            </div>
                          )}
                          <span style={{ fontSize: '11px', color: 'var(--color-text)', fontFamily: getAdaptiveFontFamily(memberName), textAlign: 'center', lineHeight: '1.2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>{memberName}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
                {selectedCount === 0 && (
                  <p data-testid="members-empty-note" style={{ fontSize: '13px', color: 'var(--color-text-secondary)', marginTop: '8px' }}>
                    No members picked: the dashboard shows everyone in the workspace. Pick members to show only them and to make each sync lighter.
                  </p>
                )}
                {totalCount === 0 && selectedCount > 0 && (
                  <div data-testid="monitored-members" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                    {(settings.team?.membersToMonitor || []).map((memberId) => {
                      const storeMember = storeMembers.find(m => String(m.clickUpId) === String(memberId) || String(m.id) === String(memberId));
                      const memberName = storeMember?.name || `Member ${memberId}`;
                      return (
                        <span key={memberId} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 8px', borderRadius: '999px', border: '1px solid var(--color-border)', background: 'var(--color-inner-bg)', fontSize: '12px', color: 'var(--color-text)', fontFamily: getAdaptiveFontFamily(memberName) }}>
                          {memberName}
                          <button type="button" onClick={() => handleToggleMember(memberId, false)} aria-label={`Remove ${memberName}`}
                            style={{ background: 'transparent', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', fontSize: '12px', padding: 0 }}>✕</button>
                        </span>
                      );
                    })}
                  </div>
                )}
                {totalCount === 0 && !isLoadingMembers && (
                  <p style={{ fontSize: '13px', color: 'var(--color-text-muted)', fontStyle: 'italic', marginTop: '8px' }}>Click "Load Members" to add or remove members from your ClickUp workspace</p>
                )}
              </div>

              {/* Leave & WFH Quotas */}
              {selectedCount > 0 && (
                <div>
                  <SectionHeader title="Leave & WFH Quotas" description="Set annual, sick, bonus, and WFH allowances per member" theme={theme} />
                  <div style={{ display: 'flex', gap: '16px', marginBottom: '16px', flexWrap: 'wrap' }}>
                    <div style={{ padding: '10px 16px', background: 'var(--color-inner-bg)', borderRadius: '8px', border: `1px solid var(--color-border)`, flex: 1, minWidth: '120px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Default Annual</div>
                      <div style={{ fontSize: '18px', fontWeight: '600', color: 'var(--color-text)' }}>{DEFAULT_MEMBER_QUOTAS.annualLeave} days/yr</div>
                    </div>
                    <div style={{ padding: '10px 16px', background: 'var(--color-inner-bg)', borderRadius: '8px', border: `1px solid var(--color-border)`, flex: 1, minWidth: '120px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Default Sick</div>
                      <div style={{ fontSize: '18px', fontWeight: '600', color: 'var(--color-text)' }}>{DEFAULT_MEMBER_QUOTAS.sickLeaveQuota} days/yr</div>
                    </div>
                    <div style={{ padding: '10px 16px', background: 'var(--color-inner-bg)', borderRadius: '8px', border: `1px solid var(--color-border)`, flex: 1, minWidth: '120px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Default Bonus</div>
                      <div style={{ fontSize: '18px', fontWeight: '600', color: 'var(--color-text)' }}>{DEFAULT_MEMBER_QUOTAS.bonusLeaveQuota} days/yr</div>
                    </div>
                    <div style={{ padding: '10px 16px', background: 'var(--color-inner-bg)', borderRadius: '8px', border: `1px solid var(--color-border)`, flex: 1, minWidth: '120px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Default WFH</div>
                      <div style={{ fontSize: '18px', fontWeight: '600', color: 'var(--color-text)' }}>{DEFAULT_MEMBER_QUOTAS.wfhDays} days/mo</div>
                    </div>
                  </div>

                  {isMobile ? (
                    /* Mobile: card per member */
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {(settings.team?.membersToMonitor || []).map((memberId) => {
                        const member = clickUpMembers.find(m => String(m.id) === String(memberId));
                        const storeMember = !member ? storeMembers.find(m => String(m.clickUpId) === String(memberId) || String(m.id) === String(memberId)) : null;
                        const memberName = member?.username || storeMember?.name || `Member ${memberId}`;
                        const leaveQuota = settings.team?.leaveQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.annualLeave;
                        const sickQuota = settings.team?.sickQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.sickLeaveQuota;
                        const bonusQuota = settings.team?.bonusQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.bonusLeaveQuota;
                        const wfhQuota = settings.team?.wfhQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.wfhDays;
                        const inputStyle = { width: '100%', padding: '8px', background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '6px', color: 'var(--color-text)', fontSize: '14px', textAlign: 'center' };
                        return (
                          <div key={memberId} style={{ background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '8px', padding: '12px' }}>
                            <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--color-text)', marginBottom: '10px', fontFamily: getAdaptiveFontFamily(memberName) }}>{memberName}</div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                              <div>
                                <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>Annual/yr</div>
                                <input type="number" min="0" max="365" value={leaveQuota} onChange={(e) => handleUpdateLeaveQuota(memberId, parseInt(e.target.value) || 0)} style={inputStyle} />
                              </div>
                              <div>
                                <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>Sick/yr</div>
                                <input type="number" min="0" max="365" value={sickQuota} onChange={(e) => handleUpdateSickQuota(memberId, parseInt(e.target.value) || 0)} style={inputStyle} />
                              </div>
                              <div>
                                <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>Bonus/yr</div>
                                <input type="number" min="0" max="365" value={bonusQuota} onChange={(e) => handleUpdateBonusQuota(memberId, parseInt(e.target.value) || 0)} style={inputStyle} />
                              </div>
                              <div>
                                <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>WFH/mo</div>
                                <input type="number" min="0" max="31" value={wfhQuota} onChange={(e) => handleUpdateWfhQuota(memberId, parseInt(e.target.value) || 0)} style={inputStyle} />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    /* Desktop: table */
                    <div style={{ background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '8px', overflow: 'hidden' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px 90px 90px', gap: '8px', padding: '10px 16px', borderBottom: `1px solid var(--color-border)` }}>
                        <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Member</span>
                        <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text-muted)', textTransform: 'uppercase', textAlign: 'center' }}>Annual/yr</span>
                        <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text-muted)', textTransform: 'uppercase', textAlign: 'center' }}>Sick/yr</span>
                        <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text-muted)', textTransform: 'uppercase', textAlign: 'center' }}>Bonus/yr</span>
                        <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text-muted)', textTransform: 'uppercase', textAlign: 'center' }}>WFH/mo</span>
                      </div>
                      {(settings.team?.membersToMonitor || []).map((memberId) => {
                        const member = clickUpMembers.find(m => String(m.id) === String(memberId));
                        const storeMember = !member ? storeMembers.find(m => String(m.clickUpId) === String(memberId) || String(m.id) === String(memberId)) : null;
                        const memberName = member?.username || storeMember?.name || `Member ${memberId}`;
                        const leaveQuota = settings.team?.leaveQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.annualLeave;
                        const sickQuota = settings.team?.sickQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.sickLeaveQuota;
                        const bonusQuota = settings.team?.bonusQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.bonusLeaveQuota;
                        const wfhQuota = settings.team?.wfhQuotas?.[memberId] ?? DEFAULT_MEMBER_QUOTAS.wfhDays;
                        return (
                          <div key={memberId} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px 90px 90px', gap: '8px', padding: '10px 16px', borderBottom: `1px solid var(--color-border)`, alignItems: 'center' }}>
                            <span style={{ fontSize: '13px', color: 'var(--color-text)', fontFamily: getAdaptiveFontFamily(memberName) }}>{memberName}</span>
                            <input type="number" min="0" max="365" value={leaveQuota}
                              onChange={(e) => handleUpdateLeaveQuota(memberId, parseInt(e.target.value) || 0)}
                              style={{ width: '72px', padding: '6px 8px', background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '6px', color: 'var(--color-text)', fontSize: '13px', textAlign: 'center', justifySelf: 'center' }} />
                            <input type="number" min="0" max="365" value={sickQuota}
                              onChange={(e) => handleUpdateSickQuota(memberId, parseInt(e.target.value) || 0)}
                              style={{ width: '72px', padding: '6px 8px', background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '6px', color: 'var(--color-text)', fontSize: '13px', textAlign: 'center', justifySelf: 'center' }} />
                            <input type="number" min="0" max="365" value={bonusQuota}
                              onChange={(e) => handleUpdateBonusQuota(memberId, parseInt(e.target.value) || 0)}
                              style={{ width: '72px', padding: '6px 8px', background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '6px', color: 'var(--color-text)', fontSize: '13px', textAlign: 'center', justifySelf: 'center' }} />
                            <input type="number" min="0" max="31" value={wfhQuota}
                              onChange={(e) => handleUpdateWfhQuota(memberId, parseInt(e.target.value) || 0)}
                              style={{ width: '72px', padding: '6px 8px', background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '6px', color: 'var(--color-text)', fontSize: '13px', textAlign: 'center', justifySelf: 'center' }} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ========== SCORE TAB ========== */}
          {activeTab === 'score' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {/* Score formula mode (PLAN 3.3, docs/SCORE_ANALYSIS.md) */}
              <div data-testid="score-mode">
                <FieldLabel theme={theme}>Score formula</FieldLabel>
                <div role="radiogroup" aria-label="Score formula" style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                  {[
                    { value: 'classic', label: 'Classic', hint: 'The weights below. Time and compliance are measured against the daily maximum.' },
                    { value: 'v2', label: 'v2 (recommended)', hint: 'Fixed weights 40 / 15 / 35 / 10. A day inside the hours band gets full time credit; extra hours earn nothing more.' },
                    { value: 'indicators', label: 'Indicators', hint: 'No combined score. Hours, workload, completion and compliance are shown on their own; ranking uses hours.' },
                  ].map((opt) => {
                    const selected = (settings.score?.mode || 'classic') === opt.value;
                    return (
                      <label key={opt.value} style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '10px 12px', borderRadius: '8px', cursor: 'pointer', border: '1px solid var(--color-border)', background: selected ? 'var(--color-accent-subtle-sm)' : 'var(--color-inner-bg)' }}>
                        <input type="radio" name="score-mode" value={opt.value} checked={selected}
                          onChange={() => updateSettings({ score: { ...settings.score, mode: opt.value } })}
                          style={{ marginTop: '3px', cursor: 'pointer' }} />
                        <span>
                          <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--color-text)' }}>{opt.label}</span>
                          <span style={{ display: 'block', fontSize: '12px', color: 'var(--color-text-secondary)', marginTop: '2px' }}>{opt.hint}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {(settings.score?.mode || 'classic') !== 'classic' && (
                  <FieldHint theme={theme}>The weights below apply to the classic formula only.</FieldHint>
                )}
              </div>

              {/* Formula preview */}
              <div style={{ padding: '16px', background: 'var(--color-inner-bg)', borderRadius: '10px', border: `1px solid var(--color-border)` }}>
                <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: '10px' }}>Score Formula</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', fontSize: '13px' }}>
                  {weightConfig.map((w, i) => (
                    <React.Fragment key={w.key}>
                      {i > 0 && <span style={{ color: 'var(--color-text-muted)' }}>+</span>}
                      <span style={{ color: w.color, fontWeight: '600' }}>{w.label} {Math.round(settings.score.weights[w.key] * 100)}%</span>
                    </React.Fragment>
                  ))}
                  <span style={{ color: 'var(--color-text-muted)' }}>=</span>
                  <span style={{ fontWeight: '700', color: 'var(--color-text)' }}>Score</span>
                </div>
              </div>

              {/* Visual weight bar */}
              <div>
                {(() => {
                  return (
                    <div style={{ display: 'flex', height: '8px', borderRadius: '4px', overflow: 'hidden' }}>
                      {weightConfig.map((w) => (
                        <div key={w.key} style={{ flex: settings.score.weights[w.key], background: w.color, transition: 'flex 0.2s' }} />
                      ))}
                    </div>
                  );
                })()}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '4px' }}>
                  <span style={{ fontSize: '11px', fontWeight: '600', color: Math.round(Object.values(settings.score.weights).reduce((s, v) => s + v, 0) * 100) === 100 ? '#10B981' : '#F59E0B' }}>
                    Total: {Math.round(Object.values(settings.score.weights).reduce((s, v) => s + v, 0) * 100)}%
                  </span>
                </div>
              </div>

              {/* Dynamic weight total banner */}
              {(() => {
                const totalPct = Math.round(Object.values(settings.score.weights).reduce((s, v) => s + v, 0) * 100);
                if (totalPct === 100) {
                  return (
                    <div style={{ padding: '10px 14px', background: 'rgba(16,185,129,0.08)', borderRadius: '8px', border: '1px solid rgba(16,185,129,0.25)', display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <span style={{ fontSize: '16px' }}>✓</span>
                      <p style={{ margin: 0, fontSize: '11px', color: 'var(--color-text-secondary)' }}>Weights sum to 100% — scoring is fully calibrated.</p>
                    </div>
                  );
                }
                return (
                  <div style={{ padding: '10px 14px', background: 'rgba(245,158,11,0.08)', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.25)', display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                    <span style={{ fontSize: '16px' }}>⚠</span>
                    <p style={{ margin: 0, fontSize: '11px', color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
                      Weights total <strong style={{ color: 'var(--color-text)' }}>{totalPct}%</strong> — {totalPct > 100 ? 'scores will be capped at 100 even if metrics are perfect.' : 'max achievable score is ' + totalPct + '.'}
                    </p>
                  </div>
                );
              })()}

              {/* Weight cards */}
              {weightConfig.map((w) => {
                const value = Math.round(settings.score.weights[w.key] * 100);
                return (
                  <div key={w.key} style={{ padding: '16px', background: 'var(--color-inner-bg)', borderRadius: '10px', border: `1px solid var(--color-border)`, borderLeft: `3px solid ${w.color}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--color-text)' }}>{w.label}</div>
                        <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginTop: '2px' }}>{w.desc}</div>
                      </div>
                      <div style={{ fontSize: '20px', fontWeight: '700', color: w.color, minWidth: '50px', textAlign: 'right' }}>{value}%</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px' }}>
                      <button
                        onClick={() => handleIndependentWeightChange(w.key, Math.max(0, value - 5))}
                        style={{ width: '32px', height: '32px', borderRadius: '8px', border: `1px solid var(--color-border)`, background: 'var(--color-inner-bg)', color: 'var(--color-text)', fontSize: '18px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'monospace' }}
                      >−</button>
                      <input
                        type="number"
                        min="0"
                        max="200"
                        value={value}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          if (!isNaN(v)) handleIndependentWeightChange(w.key, Math.max(0, Math.min(200, v)));
                        }}
                        style={{ width: '64px', textAlign: 'center', background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '8px', color: w.color, fontSize: '18px', fontWeight: '700', padding: '6px', fontFamily: 'JetBrains Mono, monospace' }}
                      />
                      <button
                        onClick={() => handleIndependentWeightChange(w.key, Math.min(200, value + 5))}
                        style={{ width: '32px', height: '32px', borderRadius: '8px', border: `1px solid var(--color-border)`, background: 'var(--color-inner-bg)', color: 'var(--color-text)', fontSize: '18px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'monospace' }}
                      >+</button>
                      <span style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginLeft: '4px' }}>%</span>
                    </div>
                  </div>
                );
              })}

              {/* Task statuses: which count as done (AUDIT A-010) */}
              <StatusRulesEditor
                value={settings.clickup.statusRules}
                onChange={(statusRules) => updateSettings({ clickup: { ...settings.clickup, statusRules } })}
                seenStatuses={seenStatuses}
              />

              {/* Task Baseline */}
              <div style={{ padding: '16px', background: 'var(--color-inner-bg)', borderRadius: '10px', border: `1px solid var(--color-border)` }}>
                <FieldLabel theme={theme}>Task Baseline</FieldLabel>
                <FieldHint theme={theme}>Members working on this many tasks/day get full marks for "Tasks Worked". The app also auto-calculates a 3-month average from your team's history — this setting overrides it.</FieldHint>
                <input type="number" min="1" max="20" value={settings.score.taskBaseline}
                  onChange={(e) => updateSettings({ score: { ...settings.score, taskBaseline: parseInt(e.target.value) || 3 } })}
                  style={{ ...inputStyle(theme, '100px'), marginTop: '10px' }} />
              </div>
            </div>
          )}

          {/* ========== THRESHOLDS TAB (Simplified) ========== */}
          {activeTab === 'thresholds' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {/* Visual timeline */}
              <div style={{ padding: '16px', background: 'var(--color-inner-bg)', borderRadius: '10px', border: `1px solid var(--color-border)` }}>
                <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: '12px' }}>How Status Detection Works</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0', fontSize: '12px', overflowX: 'auto' }}>
                  <div style={{ padding: '6px 12px', background: 'rgba(16,185,129,0.15)', borderRadius: '6px 0 0 6px', color: '#10B981', fontWeight: '600', whiteSpace: 'nowrap' }}>Working</div>
                  <div style={{ padding: '6px 8px', background: 'var(--color-inner-bg)', color: 'var(--color-text-muted)', borderTop: `1px dashed var(--color-border)`, borderBottom: `1px dashed var(--color-border)`, whiteSpace: 'nowrap', textAlign: 'center', minWidth: '60px' }}>
                    &lt;{settings.thresholds.breakGapMinutes}m<div style={{ fontSize: '10px' }}>ignored</div>
                  </div>
                  <div style={{ padding: '6px 12px', background: 'rgba(16,185,129,0.15)', color: '#10B981', fontWeight: '600', whiteSpace: 'nowrap' }}>Working</div>
                  <div style={{ padding: '6px 8px', background: 'rgba(245,158,11,0.15)', color: '#F59E0B', borderTop: '1px solid rgba(245,158,11,0.3)', borderBottom: '1px solid rgba(245,158,11,0.3)', whiteSpace: 'nowrap', textAlign: 'center', minWidth: '60px' }}>
                    {settings.thresholds.breakMinutes}m+<div style={{ fontSize: '10px' }}>Break</div>
                  </div>
                  <div style={{ padding: '6px 12px', background: 'rgba(107,114,128,0.15)', borderRadius: '0 6px 6px 0', color: '#6B7280', fontWeight: '600', whiteSpace: 'nowrap', textAlign: 'center' }}>
                    {settings.thresholds.offlineMinutes}m+<div style={{ fontSize: '10px' }}>Offline</div>
                  </div>
                </div>
              </div>

              <SectionHeader title="Status Detection" description="When to change a member's status after their timer stops" theme={theme} />

              <div>
                <FieldLabel theme={theme}>Break after (minutes)</FieldLabel>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <input type="number" min="0" max="60" value={settings.thresholds.breakMinutes}
                    onChange={(e) => {
                      const val = parseInt(e.target.value) || 0;
                      const updates = { breakMinutes: val };
                      if (val >= settings.thresholds.offlineMinutes) updates.offlineMinutes = val + 30;
                      updateSettings({ thresholds: { ...settings.thresholds, ...updates } });
                    }}
                    style={inputStyle(theme, '100px')} />
                  <span style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>0 = immediately when timer stops</span>
                </div>
                <FieldHint theme={theme}>How long without an active timer before marking as "on break"</FieldHint>
              </div>

              <div>
                <FieldLabel theme={theme}>Offline after (minutes)</FieldLabel>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <input type="number" min={Math.max(1, settings.thresholds.breakMinutes + 1)} max="480" value={settings.thresholds.offlineMinutes}
                    onChange={(e) => updateSettings({ thresholds: { ...settings.thresholds, offlineMinutes: parseInt(e.target.value) || 60 } })}
                    style={inputStyle(theme, '100px')} />
                  <span style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>must be &gt; break threshold</span>
                </div>
                <FieldHint theme={theme}>How long on break before marking as "offline"</FieldHint>
                {settings.thresholds.offlineMinutes <= settings.thresholds.breakMinutes && (
                  <div style={{ marginTop: '6px', fontSize: '12px', color: '#EF4444' }}>⚠ Offline must be greater than break threshold</div>
                )}
              </div>

              <SectionHeader title="Break Calculation" description="How gaps between time entries are interpreted" theme={theme} />

              <div>
                <FieldLabel theme={theme}>Ignore gaps under (minutes)</FieldLabel>
                <input type="number" min="1" max="15" value={settings.thresholds.breakGapMinutes}
                  onChange={(e) => updateSettings({ thresholds: { ...settings.thresholds, breakGapMinutes: parseInt(e.target.value) || 5 } })}
                  style={inputStyle(theme, '100px')} />
                <FieldHint theme={theme}>Tiny pauses between timers (switching tasks, etc.) won't count as breaks</FieldHint>
              </div>
            </div>
          )}

          {/* ========== AT-RISK TAB (Phase 4) ========== */}
          {activeTab === 'risk' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <SectionHeader title="At-risk tasks" description="When an open task shows in Needs attention" theme={theme} />
              <RiskSettingsEditor
                value={settings.risk}
                onChange={(risk) => updateSettings({ risk })}
                seenStatuses={seenStatuses}
              />
            </div>
          )}

          {/* ========== SYNC TAB ========== */}
          {activeTab === 'sync' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <SectionHeader title="Sync Settings" description="Control how often data is fetched from ClickUp" theme={theme} />
              <div>
                <FieldLabel theme={theme}>Sync Interval</FieldLabel>
                <select value={settings.sync.intervalMs}
                  onChange={(e) => updateSettings({ sync: { ...settings.sync, intervalMs: parseInt(e.target.value) } })}
                  style={selectStyle(theme)}>
                  {SYNC_INTERVAL_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <FieldHint theme={theme}>How often to fetch data (auto 60s on mobile)</FieldHint>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '16px' }}>
                <div>
                  <FieldLabel theme={theme}>Batch Size</FieldLabel>
                  <input type="number" min="1" max="50" value={settings.sync.batchSize}
                    onChange={(e) => updateSettings({ sync: { ...settings.sync, batchSize: parseInt(e.target.value) || 10 } })}
                    style={inputStyle(theme, '100px')} />
                  <FieldHint theme={theme}>Concurrent API requests</FieldHint>
                </div>
                <div>
                  <FieldLabel theme={theme}>Batch Delay (ms)</FieldLabel>
                  <input type="number" min="50" max="2000" value={settings.sync.batchDelayMs}
                    onChange={(e) => updateSettings({ sync: { ...settings.sync, batchDelayMs: parseInt(e.target.value) || 150 } })}
                    style={inputStyle(theme, '100px')} />
                  <FieldHint theme={theme}>Delay between batches</FieldHint>
                </div>
              </div>

              <SectionHeader title="Cache Management" description="Control how cached data is stored and cleaned up" theme={theme} />

              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '16px' }}>
                <div>
                  <FieldLabel theme={theme}>Auto-Clear Cache</FieldLabel>
                  <select value={settings.sync.autoClearCache}
                    onChange={(e) => updateSettings({ sync: { ...settings.sync, autoClearCache: e.target.value } })}
                    style={selectStyle(theme)}>
                    {CACHE_CLEAR_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <div>
                  <FieldLabel theme={theme}>Data Retention</FieldLabel>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <input type="number" min="7" max="365" value={settings.sync.dataRetentionDays}
                      onChange={(e) => updateSettings({ sync: { ...settings.sync, dataRetentionDays: parseInt(e.target.value) || 30 } })}
                      style={inputStyle(theme, '80px')} />
                    <span style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>days</span>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <button onClick={handleClearCache} style={{ padding: '10px 20px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: '8px', color: '#EF4444', fontSize: '14px', fontWeight: '500', cursor: 'pointer' }}>
                    Clear Cache Now
                  </button>
                  <button onClick={handleReloadAllData} style={{ padding: '10px 20px', background: 'rgba(99,102,241,0.1)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: '8px', color: '#818cf8', fontSize: '14px', fontWeight: '500', cursor: 'pointer' }}>
                    Reload All Data
                  </button>
                </div>
                <FieldHint theme={theme}>Clear Cache removes local data. Reload All Data clears the time entry and task cache then forces a full re-sync from ClickUp.</FieldHint>
              </div>
            </div>
          )}

          {/* ========== CALENDAR TAB ========== */}
          {activeTab === 'calendar' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <SectionHeader title="Work Hours" description="Define the expected work schedule" theme={theme} />
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr 1fr', gap: '16px' }}>
                <div>
                  <FieldLabel theme={theme}>Start Time</FieldLabel>
                  <input type="time" value={settings.schedule.startTime}
                    onChange={(e) => updateSettings({ schedule: { ...settings.schedule, startTime: e.target.value } })}
                    style={inputStyle(theme, '150px')} />
                </div>
                <div>
                  <FieldLabel theme={theme}>End Time</FieldLabel>
                  <input type="time" value={settings.schedule.endTime}
                    onChange={(e) => updateSettings({ schedule: { ...settings.schedule, endTime: e.target.value } })}
                    style={inputStyle(theme, '150px')} />
                </div>
                <div>
                  <FieldLabel theme={theme}>Daily Hours (min to max)</FieldLabel>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <input type="number" min="0.5" max="24" step="0.25" aria-label="Minimum daily hours"
                      value={getHoursBand(settings.schedule).min}
                      onChange={(e) => {
                        const max = getHoursBand(settings.schedule).max;
                        const min = Math.min(parseFloat(e.target.value) || max, max);
                        updateSettings({ schedule: { ...settings.schedule, minDailyHours: min } });
                      }}
                      style={inputStyle(theme, '70px')} />
                    <span style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>to</span>
                    <input type="number" min="0.5" max="24" step="0.25" aria-label="Maximum daily hours"
                      value={getHoursBand(settings.schedule).max}
                      onChange={(e) => {
                        const band = getHoursBand(settings.schedule);
                        const max = parseFloat(e.target.value) || band.max;
                        updateSettings({ schedule: { ...settings.schedule, maxDailyHours: max, dailyTargetHours: max, minDailyHours: Math.min(band.min, max) } });
                      }}
                      style={inputStyle(theme, '70px')} />
                    <span style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>hours</span>
                  </div>
                  <div style={{ fontSize: '11px', marginTop: '4px', color: 'var(--color-text-muted)' }}>Below min is under target, above max is overtime.</div>
                </div>
              </div>

              <SectionHeader title="Work Days" description="Select which days count as working days" theme={theme} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {WORK_DAYS.map((day) => {
                  const isSelected = settings.schedule.workDays.includes(day.value);
                  return (
                    <button key={day.value} onClick={() => {
                      const newDays = isSelected ? settings.schedule.workDays.filter(d => d !== day.value) : [...settings.schedule.workDays, day.value];
                      updateSettings({ schedule: { ...settings.schedule, workDays: newDays } });
                    }} style={{ padding: '8px 16px', background: isSelected ? '#ffffff' : 'var(--color-inner-bg)', border: `1px solid ${isSelected ? '#ffffff' : 'var(--color-border)'}`, borderRadius: '6px', color: isSelected ? '#000000' : 'var(--color-text)', fontSize: '13px', fontWeight: isSelected ? '500' : '400', cursor: 'pointer' }}>
                      {day.label}
                    </button>
                  );
                })}
              </div>

              {/* Public Holidays */}
              <SectionHeader title="Public Holidays" description={`${(settings.schedule?.publicHolidays || []).length} holidays configured — excluded from work day calculations`} theme={theme} />
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button onClick={handleLoadEgyptianHolidays} style={{ padding: '8px 16px', background: hexToRgba('#3b82f6', 0.1), border: '1px solid rgba(59,130,246,0.2)', borderRadius: '6px', color: '#3b82f6', fontSize: '13px', fontWeight: '500', cursor: 'pointer' }}>
                  Load Egyptian Holidays 2026
                </button>
                <button onClick={handleAddHoliday} style={{ padding: '8px 16px', background: '#ffffff', border: 'none', borderRadius: '6px', color: '#000000', fontSize: '13px', fontWeight: '500', cursor: 'pointer' }}>
                  + Add Custom
                </button>
              </div>

              {(settings.schedule?.publicHolidays || []).length > 0 && (
                <div style={{ background: 'var(--color-inner-bg)', border: `1px solid var(--color-border)`, borderRadius: '8px', padding: '8px', maxHeight: 'min(300px, 40vh)', overflowY: 'auto' }}>
                  {[...(settings.schedule?.publicHolidays || [])].sort((a, b) => (a.date || '').localeCompare(b.date || '')).map((holiday, index) => {
                    const origIndex = (settings.schedule?.publicHolidays || []).findIndex(h => h === holiday);
                    return (
                      <div key={index} style={{ display: 'flex', gap: '8px', padding: '8px', alignItems: 'center', borderBottom: index < (settings.schedule?.publicHolidays || []).length - 1 ? `1px solid var(--color-border)` : 'none' }}>
                        <input type="date" value={holiday.date}
                          onChange={(e) => handleUpdateHoliday(origIndex, 'date', e.target.value)}
                          style={{ ...inputStyle(theme, 'auto'), flex: isMobile ? 1 : '0 0 150px', padding: '6px 10px', fontSize: '13px' }} />
                        <input type="text" value={holiday.name} placeholder="Holiday name"
                          onChange={(e) => handleUpdateHoliday(origIndex, 'name', e.target.value)}
                          style={{ ...inputStyle(theme), flex: 1, padding: '6px 10px', fontSize: '13px' }} />
                        <button onClick={() => handleRemoveHoliday(origIndex)} style={{ padding: '6px 10px', background: 'rgba(239,68,68,0.1)', border: 'none', borderRadius: '6px', color: '#EF4444', fontSize: '13px', cursor: 'pointer', flexShrink: 0 }}>✕</button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ========== DISPLAY TAB ========== */}
          {activeTab === 'display' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div>
                <FieldLabel theme={theme}>Theme</FieldLabel>
                <select value={settings.display.theme} onChange={(e) => { updateSettings({ display: { ...settings.display, theme: e.target.value } }); setAppTheme(e.target.value); }} style={selectStyle(theme)}>
                  <option value="trueBlack">True Black + Emerald</option>
                  <option value="noirGlass">Noir Glass</option>
                </select>
              </div>
              <div>
                <FieldLabel theme={theme}>Default View</FieldLabel>
                <select value={settings.display.defaultView} onChange={(e) => updateSettings({ display: { ...settings.display, defaultView: e.target.value } })} style={selectStyle(theme)}>
                  <option value="grid">Grid View</option>
                  <option value="list">List View</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px', background: 'var(--color-inner-bg)', borderRadius: '8px' }}>
                <label style={{ fontSize: '14px', fontWeight: '500', color: 'var(--color-text)' }}>Show Profile Pictures</label>
                <ToggleSwitch value={settings.display.showProfilePictures} onChange={() => updateSettings({ display: { ...settings.display, showProfilePictures: !settings.display.showProfilePictures } })} theme={theme} />
              </div>

              <SectionHeader title="Developer" description="Advanced options for debugging and diagnostics" theme={theme} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px', background: 'var(--color-inner-bg)', borderRadius: '8px' }}>
                <div>
                  <label style={{ fontSize: '14px', fontWeight: '500', color: 'var(--color-text)' }}>Developer Mode</label>
                  <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--color-text-muted)' }}>Show sync timing, request counts, and cache stats</p>
                </div>
                <ToggleSwitch value={settings.display.developerMode} onChange={() => updateSettings({ display: { ...settings.display, developerMode: !settings.display.developerMode } })} theme={theme} />
              </div>
            </div>
          )}

          {/* ===== AUDIT TAB (Admin Only) ===== */}
          {activeTab === 'audit' && isAdmin && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ fontSize: '13px', color: 'var(--color-text-muted)', marginBottom: '4px' }}>
                Login sessions for all users. Active sessions are highlighted.
              </div>

              {/* Audit Log Table */}
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ borderBottom: `1px solid var(--color-border)` }}>
                      {['User', 'Role', 'Login', 'Logout', 'Duration'].map((h) => (
                        <th key={h} style={{
                          textAlign: 'left',
                          padding: '8px 10px',
                          color: 'var(--color-text-muted)',
                          fontWeight: '500',
                          fontSize: '11px',
                          letterSpacing: '0.5px',
                          textTransform: 'uppercase',
                        }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(auditLogs || []).map((log) => {
                      const isActive = log.logout_time === null;
                      const formatTime = (ts) => {
                        if (!ts) return '—';
                        const d = new Date(ts);
                        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' +
                               d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
                      };
                      const formatDuration = (ms) => {
                        if (!ms) return '—';
                        const hours = Math.floor(ms / 3600000);
                        const mins = Math.floor((ms % 3600000) / 60000);
                        return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
                      };

                      return (
                        <tr key={log.id} style={{
                          borderBottom: `1px solid var(--color-border-light)`,
                          background: isActive ? 'rgba(16, 185, 129, 0.05)' : 'transparent',
                        }}>
                          <td style={{ padding: '10px', color: 'var(--color-text)', fontWeight: '500' }}>
                            {log.user_name}
                          </td>
                          <td style={{ padding: '10px' }}>
                            <span style={{
                              display: 'inline-block',
                              padding: '2px 8px',
                              borderRadius: '4px',
                              fontSize: '11px',
                              fontWeight: '500',
                              background: log.role === 'admin' ? 'rgba(139, 92, 246, 0.15)' : 'rgba(107, 114, 128, 0.15)',
                              color: log.role === 'admin' ? '#A78BFA' : 'var(--color-text-secondary)',
                            }}>
                              {log.role}
                            </span>
                          </td>
                          <td style={{ padding: '10px', color: 'var(--color-text-secondary)', fontFamily: "'JetBrains Mono', monospace", fontSize: '12px' }}>
                            {formatTime(log.login_time)}
                          </td>
                          <td style={{ padding: '10px', color: 'var(--color-text-secondary)', fontFamily: "'JetBrains Mono', monospace", fontSize: '12px' }}>
                            {isActive ? (
                              <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--color-working)' }}>
                                <span style={{
                                  width: '6px', height: '6px',
                                  borderRadius: '50%',
                                  background: 'var(--color-working)',
                                  animation: 'statusPulse 2s ease-in-out infinite',
                                }} />
                                Active
                              </span>
                            ) : formatTime(log.logout_time)}
                          </td>
                          <td style={{ padding: '10px', color: 'var(--color-text-secondary)', fontFamily: "'JetBrains Mono', monospace", fontSize: '12px' }}>
                            {isActive
                              ? formatDuration(Date.now() - log.login_time)
                              : formatDuration(log.session_duration)}
                          </td>
                        </tr>
                      );
                    })}
                    {(auditLogs || []).length === 0 && (
                      <tr>
                        <td colSpan="5" style={{ padding: '24px', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '13px' }}>
                          No login sessions recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: isMobile ? '16px' : '20px 24px', borderTop: `1px solid var(--color-border)`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <button onClick={handleReset} style={{ padding: '10px 20px', background: 'transparent', border: `1px solid var(--color-border)`, borderRadius: '8px', color: 'var(--color-text-secondary)', fontSize: '14px', fontWeight: '500', cursor: 'pointer' }}>
            Reset
          </button>
          <button onClick={onClose} style={{ padding: '10px 24px', background: '#ffffff', border: 'none', borderRadius: '8px', color: '#000000', fontSize: '14px', fontWeight: '500', cursor: 'pointer' }}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;
