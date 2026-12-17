/**
 * ClickUp API Helper Functions
 *
 * Utilities for fetching data from ClickUp API to populate settings
 */

import { logger } from './logger';

async function clickUpGet(apiKey, path) {
  // Read-only: this helper only ever issues GET requests.
  const response = await fetch(`https://api.clickup.com/api/v2${path}`, {
    method: 'GET',
    headers: { Authorization: apiKey },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }
  return response.json();
}

function toList(list, space, folder) {
  return {
    id: String(list.id),
    name: list.name,
    task_count: list.task_count || 0,
    folder: folder ? folder.name : null,
    folderId: folder ? String(folder.id) : null,
    space: space.name,
  };
}

/**
 * Load the workspace hierarchy (spaces → folders → lists) with read-only calls.
 * The /team/{id}/space response does not include folders or lists, so each
 * space needs its own /folder and folderless /list request.
 *
 * @param {string} apiKey - ClickUp API key
 * @param {string} teamId - ClickUp workspace (team) ID
 * @returns {Promise<Array<{id,name,folders:Array<{id,name,lists:Array}>,lists:Array}>>}
 */
export const fetchWorkspaceHierarchy = async (apiKey, teamId) => {
  try {
    const { spaces = [] } = await clickUpGet(apiKey, `/team/${teamId}/space?archived=false`);
    const result = [];
    for (const space of spaces) {
      const [folderData, listData] = await Promise.all([
        clickUpGet(apiKey, `/space/${space.id}/folder?archived=false`),
        clickUpGet(apiKey, `/space/${space.id}/list?archived=false`),
      ]);
      result.push({
        id: String(space.id),
        name: space.name,
        folders: (folderData.folders || []).map(folder => ({
          id: String(folder.id),
          name: folder.name,
          lists: (folder.lists || []).map(list => toList(list, space, folder)),
        })),
        lists: (listData.lists || []).map(list => toList(list, space, null)),
      });
    }
    return result;
  } catch (error) {
    logger.error('Failed to fetch ClickUp hierarchy:', error);
    throw error;
  }
};

/**
 * Fetch all lists in the workspace as a flat array.
 * @param {string} apiKey - ClickUp API key
 * @param {string} teamId - ClickUp team ID
 * @returns {Promise<Array>} Array of lists with id, name, task_count, folder, space
 */
export const fetchClickUpLists = async (apiKey, teamId) => {
  const spaces = await fetchWorkspaceHierarchy(apiKey, teamId);
  return spaces.flatMap(space => [
    ...space.lists,
    ...space.folders.flatMap(folder => folder.lists),
  ]);
};

/**
 * Fetch custom fields from a specific list
 * @param {string} apiKey - ClickUp API key
 * @param {string} listId - ClickUp list ID
 * @returns {Promise<Array>} Array of custom fields
 */
export const fetchCustomFields = async (apiKey, listId) => {
  try {
    const response = await fetch(
      `https://api.clickup.com/api/v2/list/${listId}/field`,
      {
        headers: { Authorization: apiKey }
      }
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    return data.fields || [];
  } catch (error) {
    logger.error('Failed to fetch custom fields:', error);
    throw error;
  }
};

/**
 * Fetch all team members from ClickUp
 * @param {string} apiKey - ClickUp API key
 * @param {string} teamId - ClickUp team ID
 * @returns {Promise<Array>} Array of team members
 */
export const fetchTeamMembers = async (apiKey, teamId) => {
  try {
    const response = await fetch(
      `https://api.clickup.com/api/v2/team/${teamId}`,
      {
        headers: { Authorization: apiKey }
      }
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();

    // Transform to simpler format
    return data.team.members.map(member => ({
      id: member.user.id,
      username: member.user.username,
      email: member.user.email,
      color: member.user.color,
      initials: member.user.initials,
      profilePicture: member.user.profilePicture,
      role: member.user.role, // ClickUp role: 1=owner, 2=admin, 3=member, 4=viewer
    }));
  } catch (error) {
    logger.error('Failed to fetch team members:', error);
    throw error;
  }
};

/**
 * Get list name by ID (helper for displaying tracked projects)
 * @param {string} apiKey - ClickUp API key
 * @param {string} listId - ClickUp list ID
 * @returns {Promise<string>} List name
 */
export const getListName = async (apiKey, listId) => {
  try {
    const response = await fetch(
      `https://api.clickup.com/api/v2/list/${listId}`,
      {
        headers: { Authorization: apiKey }
      }
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    return data.name;
  } catch (error) {
    logger.error('Failed to fetch list name:', error);
    return 'Unknown List';
  }
};
