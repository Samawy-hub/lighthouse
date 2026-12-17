/**
 * Settings Validation Utilities
 *
 * Validation functions for settings values and API key verification
 */

import { normalizeTrackedProjects } from './trackedProjects';
import { normalizeScoreMode } from './teamScore';
import { getRiskSettings } from '../services/risk/atRisk';
import { fetchClickUp } from '../services/apiTransport';

/**
 * Validate ClickUp API key by calling the /user endpoint
 *
 * @param {string} apiKey - The ClickUp API key to validate
 * @returns {Promise<{valid: boolean, user?: object, error?: string}>}
 */
export async function validateClickUpApiKey(apiKey) {
  if (!apiKey || apiKey.trim() === '') {
    return { valid: false, error: 'API key is required' };
  }

  try {
    const response = await fetchClickUp('/user', apiKey);

    if (!response.ok) {
      if (response.status === 401) {
        return { valid: false, error: 'Invalid API key' };
      }
      return { valid: false, error: `API error: ${response.status}` };
    }

    const data = await response.json();
    return {
      valid: true,
      user: data.user, // { id, username, email, color, profilePicture, ... }
    };
  } catch (error) {
    return {
      valid: false,
      error: `Network error: ${error.message}`,
    };
  }
}

/**
 * Validate score weights sum to 100%
 *
 * @param {Object} weights - Score weights object
 * @returns {boolean}
 */
export function validateScoreWeights(weights) {
  const sum = weights.trackedTime + weights.tasksWorked + weights.tasksDone + weights.compliance;
  return Math.abs(sum - 1.0) < 0.001; // Allow tiny floating point errors
}

/**
 * Auto-balance score weights when one changes
 *
 * @param {Object} weights - Current weights
 * @param {string} changedKey - Which weight was changed
 * @param {number} newValue - New value (0-1)
 * @returns {Object} - Balanced weights
 */
export function balanceScoreWeights(weights, changedKey, newValue) {
  // Ensure newValue is between 0 and 1
  newValue = Math.max(0, Math.min(1, newValue));

  const otherKeys = ['trackedTime', 'tasksWorked', 'tasksDone', 'compliance'].filter(
    (k) => k !== changedKey
  );

  // Calculate remaining weight to distribute
  const remaining = 1.0 - newValue;

  // Get current sum of other weights
  const otherSum = otherKeys.reduce((sum, k) => sum + weights[k], 0);

  // Create new weights object
  const newWeights = { ...weights, [changedKey]: newValue };

  if (otherSum === 0) {
    // If all others are 0, distribute equally
    const equalShare = remaining / otherKeys.length;
    otherKeys.forEach((k) => {
      newWeights[k] = equalShare;
    });
  } else {
    // Distribute proportionally
    otherKeys.forEach((k) => {
      newWeights[k] = (weights[k] / otherSum) * remaining;
    });
  }

  return newWeights;
}

/**
 * Validate time format (HH:MM)
 *
 * @param {string} time - Time string
 * @returns {boolean}
 */
export function validateTimeFormat(time) {
  const regex = /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/;
  return regex.test(time);
}

/**
 * Validate date format (YYYY-MM-DD)
 *
 * @param {string} date - Date string
 * @returns {boolean}
 */
export function validateDateFormat(date) {
  const regex = /^\d{4}-\d{2}-\d{2}$/;
  if (!regex.test(date)) return false;

  const d = new Date(date);
  return d instanceof Date && !isNaN(d);
}

/**
 * Validate number is positive integer
 *
 * @param {number} value - Number to validate
 * @returns {boolean}
 */
export function validatePositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

/**
 * Validate number is within range
 *
 * @param {number} value - Number to validate
 * @param {number} min - Minimum value (inclusive)
 * @param {number} max - Maximum value (inclusive)
 * @returns {boolean}
 */
export function validateRange(value, min, max) {
  return typeof value === 'number' && value >= min && value <= max;
}

/**
 * Sanitize settings object before saving
 * Ensures all required fields exist and have valid types
 *
 * @param {Object} settings - Settings object
 * @param {Object} defaults - Default settings
 * @returns {Object} - Sanitized settings
 */
export function sanitizeSettings(settings, defaults) {
  const sanitized = {};

  // Deep merge with defaults
  for (const key in defaults) {
    if (typeof defaults[key] === 'object' && !Array.isArray(defaults[key])) {
      sanitized[key] = {
        ...defaults[key],
        ...(settings[key] || {}),
      };
    } else {
      sanitized[key] = settings[key] !== undefined ? settings[key] : defaults[key];
    }
  }

  // Schedule hours band: older settings only stored dailyTargetHours (one target).
  // Treat it as the maximum, keep min <= max and keep the legacy alias in sync.
  if (sanitized.schedule && defaults.schedule && 'maxDailyHours' in defaults.schedule) {
    const stored = (settings && settings.schedule) || {};
    const valid = (v) => Number.isFinite(v) && v > 0;
    let max = valid(stored.maxDailyHours)
      ? stored.maxDailyHours
      : valid(stored.dailyTargetHours)
        ? stored.dailyTargetHours
        : defaults.schedule.maxDailyHours;
    let min = valid(stored.minDailyHours) ? stored.minDailyHours : Math.min(defaults.schedule.minDailyHours, max);
    if (min > max) min = max;
    sanitized.schedule = { ...sanitized.schedule, minDailyHours: min, maxDailyHours: max, dailyTargetHours: max };
  }

  // Tracked projects: older settings stored plain list IDs. Keep them as list entries.
  if (sanitized.clickup && 'projectsToTrack' in sanitized.clickup) {
    sanitized.clickup = {
      ...sanitized.clickup,
      projectsToTrack: normalizeTrackedProjects(sanitized.clickup.projectsToTrack),
    };
  }

  if (sanitized.score) {
    sanitized.score = { ...sanitized.score, mode: normalizeScoreMode(sanitized.score.mode) };
  }

  // Settings once kept a second copy of the ClickUp key and workspace ID in localStorage (A-076).
  // The session holds them now, so drop any old copy.
  if (sanitized.clickup) {
    const { apiKey: _key, teamId: _team, ...clickupRest } = sanitized.clickup;
    sanitized.clickup = clickupRest;
  }

  if (defaults.risk) {
    sanitized.risk = getRiskSettings(sanitized.risk);
  }

  return sanitized;
}
