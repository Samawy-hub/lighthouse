/**
 * Settings Management Hook
 *
 * Manages application settings with localStorage persistence.
 *
 * All components share ONE settings store (module level). Before v2 every
 * useSettings() call kept its own copy, so a change made in the Settings modal
 * did not reach the dashboard or the sync until the page was reloaded.
 */

import { useCallback, useSyncExternalStore } from 'react';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../constants/defaults';
import { sanitizeSettings } from '../utils/settingsValidation';
import { logger } from '../utils/logger';

/**
 * Load settings from localStorage
 *
 * @returns {Object} Settings object
 */
function loadSettings() {
  try {
    const stored = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      const sanitized = sanitizeSettings(parsed, DEFAULT_SETTINGS);
      // Rewrite at once when an old copy of the ClickUp key was stored with the settings (A-076).
      if (parsed?.clickup && ('apiKey' in parsed.clickup || 'teamId' in parsed.clickup)) {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
      }
      return sanitized;
    }
  } catch (error) {
    logger.error('Error loading settings from localStorage:', error);
  }
  return DEFAULT_SETTINGS;
}

/**
 * Save settings to localStorage
 *
 * @param {Object} settings - Settings object to save
 */
function saveSettings(settings) {
  try {
    const sanitized = sanitizeSettings(settings, DEFAULT_SETTINGS);
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
    return true;
  } catch (error) {
    logger.error('Error saving settings to localStorage:', error);
    return false;
  }
}

/**
 * Hook for managing application settings
 *
 * @returns {Object} { settings, updateSettings, resetSettings, getSetting }
 */
// ===== Shared store =====
let currentSettings = null;
const listeners = new Set();

function getSnapshot() {
  if (currentSettings === null) currentSettings = loadSettings();
  return currentSettings;
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setSharedSettings(updater) {
  const prev = getSnapshot();
  const next = typeof updater === 'function' ? updater(prev) : updater;
  if (next === prev) return;
  currentSettings = next;
  saveSettings(next);
  listeners.forEach((l) => l());
}

// Another tab changed the settings: reload them here too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== SETTINGS_STORAGE_KEY) return;
    currentSettings = loadSettings();
    listeners.forEach((l) => l());
  });
}

/**
 * Deep-merge a partial update (one level per section) into the shared settings,
 * save it and notify every component that uses settings.
 */
export function applySettingsUpdate(updates) {
  setSharedSettings((prev) => {
    const updated = { ...prev };
    for (const key in updates) {
      if (updates[key] && typeof updates[key] === 'object' && !Array.isArray(updates[key])) {
        updated[key] = { ...prev[key], ...updates[key] };
      } else {
        updated[key] = updates[key];
      }
    }
    return updated;
  });
}

/** Listen for settings changes outside React. Returns an unsubscribe function. */
export function subscribeSettings(listener) {
  return subscribe(listener);
}

/** Read the shared settings outside React (sync code). */
export function getCurrentSettings() {
  return getSnapshot();
}

/** Test helper: drop the shared copy so the next read comes from localStorage. */
export function __resetSettingsStoreForTests() {
  currentSettings = null;
}

export function useSettings() {
  const settings = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  /**
   * Update settings (deep merge)
   *
   * @param {Object} updates - Partial settings object to update
   */
  const updateSettings = useCallback((updates) => applySettingsUpdate(updates), []);

  /**
   * Reset settings to defaults
   */
  const resetSettings = useCallback(() => {
    localStorage.removeItem(SETTINGS_STORAGE_KEY);
    currentSettings = DEFAULT_SETTINGS;
    listeners.forEach((l) => l());
  }, []);

  /**
   * Get a specific setting value by path
   *
   * @param {string} path - Dot-separated path (e.g., 'score.weights.trackedTime')
   * @returns {any} Setting value
   */
  const getSetting = useCallback(
    (path) => {
      const keys = path.split('.');
      let value = settings;
      for (const key of keys) {
        value = value?.[key];
        if (value === undefined) break;
      }
      return value;
    },
    [settings]
  );

  /**
   * Update a single nested setting
   *
   * @param {string} path - Dot-separated path (e.g., 'score.weights.trackedTime')
   * @param {any} value - New value
   */
  const setSetting = useCallback((path, value) => {
    setSharedSettings((prev) => {
      const keys = path.split('.');
      const updated = { ...prev };
      let current = updated;

      for (let i = 0; i < keys.length - 1; i++) {
        const key = keys[i];
        current[key] = { ...current[key] };
        current = current[key];
      }

      current[keys[keys.length - 1]] = value;
      return updated;
    });
  }, []);

  return {
    settings,
    updateSettings,
    resetSettings,
    getSetting,
    setSetting,
  };
}

/**
 * Hook for a specific settings section
 *
 * @param {string} section - Section name ('team', 'clickup', 'score', etc.)
 * @returns {Object} { data, update }
 */
export function useSettingsSection(section) {
  const { settings, updateSettings } = useSettings();

  const update = useCallback(
    (sectionData) => {
      updateSettings({ [section]: sectionData });
    },
    [section, updateSettings]
  );

  return {
    data: settings[section] || {},
    update,
  };
}
