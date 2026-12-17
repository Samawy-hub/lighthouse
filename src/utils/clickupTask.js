/**
 * Helpers that read fields from a ClickUp task object.
 * Pure functions; no caching and no API calls.
 */


/**
 * Extract custom fields from ClickUp task response
 * @param {Object} task - Task data from ClickUp API
 * @returns {Object} Extracted custom fields
 */
export function extractCustomFields(task) {
  if (!task) {
    return {
      publisher: null,
      genre: null,
      project: null,
      tags: []
    };
  }

  const fields = {
    publisher: null,
    genre: null,
    project: null,
    tags: []
  };

  // Extract custom fields
  if (task.custom_fields) {
    task.custom_fields.forEach(field => {
      const name = field.name?.toLowerCase();

      if (name === 'publisher' && (field.type === 'text' || field.type === 'short_text')) {
        // Multiple Publisher fields exist — keep first non-null value
        if (!fields.publisher) fields.publisher = field.value || null;
      } else if (name === 'genre') {
        if (!fields.genre) fields.genre = field.value || null;
      } else if (name === 'project') {
        if (!fields.project) fields.project = field.value || null;
      }
    });
  }

  // Extract tags
  if (task.tags && Array.isArray(task.tags)) {
    fields.tags = task.tags.map(tag => tag.name).filter(Boolean);
  }

  // Extract project from list if not in custom fields
  if (!fields.project && task.list?.name) {
    fields.project = task.list.name;
  }

  return fields;
}

/**
 * Extract priority from ClickUp task
 * @param {Object} task - Task data from ClickUp API
 * @returns {string} Priority level
 */
export function extractPriority(task) {
  if (!task || !task.priority) {
    return 'Normal';
  }

  const priorityMap = {
    1: 'Urgent',
    2: 'High',
    3: 'Normal',
    4: 'Low'
  };

  return priorityMap[task.priority.id] || 'Normal';
}

/**
 * Extract task status
 * @param {Object} task - Task data from ClickUp API
 * @returns {string} Task status (returns actual ClickUp status, capitalized)
 */
export function extractStatus(task) {
  if (!task || !task.status) {
    return 'Paused';
  }

  // Return the actual ClickUp status with proper capitalization
  const status = task.status.status || 'Active';

  // Capitalize first letter of each word
  return status
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Extract task status color from ClickUp
 * @param {Object} task - Task data from ClickUp API
 * @returns {string|null} Status color (hex code like #6f42c1) or null
 */
export function extractStatusColor(task) {
  if (!task || !task.status || !task.status.color) {
    return null;
  }

  return task.status.color;
}
