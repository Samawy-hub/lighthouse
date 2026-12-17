import Dexie from 'dexie';
import { logger } from '../utils/logger';

// Initialize Dexie database
export const db = new Dexie('LighthouseDB');

/**
 * Database Schema v16 - Added timestamp indexes
 * All data is ephemeral (re-fetched from ClickUp API every sync cycle)
 * v16: Added timestamp index to sessions and breaks for pruning
 */
db.version(16).stores({
  members: '++id, name, status, project, clickUpId',
  sessions: '++id, memberId, date, startTime, endTime, totalMinutes, timestamp',
  breaks: '++id, sessionId, memberId, startTime, endTime, duration, timestamp',
  tasks: '++id, memberId, clickUpId, status, project, name',
  leaves: '++id, memberId, type, startDate, endDate, returnDate',
  syncQueue: '++id, action, entity, data, timestamp, retryCount',
  baselines: 'key, value, updatedAt',
  clickUpTasks: 'id, dateUpdated, *assigneeIds',
  taskSyncMeta: 'key'
});

/**
 * Database Schema v17 - Fixed syncQueue indexes
 * v17: Added 'status' index to syncQueue. The table is no longer used (the app is read-only toward
 *      ClickUp); it stays in the schema so existing installs keep opening without a migration.
 */
db.version(17).stores({
  members: '++id, name, status, project, clickUpId',
  sessions: '++id, memberId, date, startTime, endTime, totalMinutes, timestamp',
  breaks: '++id, sessionId, memberId, startTime, endTime, duration, timestamp',
  tasks: '++id, memberId, clickUpId, status, project, name',
  leaves: '++id, memberId, type, startDate, endDate, returnDate',
  syncQueue: '++id, type, status, timestamp',
  baselines: 'key, value, updatedAt',
  clickUpTasks: 'id, dateUpdated, *assigneeIds',
  taskSyncMeta: 'key'
});

/**
 * Database Schema v18 - Daily snapshots for score comparison
 * v18: Added dailySnapshots table (date is primary key, e.g. "2026-02-25")
 */
db.version(18).stores({
  members: '++id, name, status, project, clickUpId',
  sessions: '++id, memberId, date, startTime, endTime, totalMinutes, timestamp',
  breaks: '++id, sessionId, memberId, startTime, endTime, duration, timestamp',
  tasks: '++id, memberId, clickUpId, status, project, name',
  leaves: '++id, memberId, type, startDate, endDate, returnDate',
  syncQueue: '++id, type, status, timestamp',
  baselines: 'key, value, updatedAt',
  clickUpTasks: 'id, dateUpdated, *assigneeIds',
  taskSyncMeta: 'key',
  dailySnapshots: 'date, teamScore, memberCount'
});

/**
 * Database Schema v19 - Remove unnecessary indexes from dailySnapshots
 * v19: teamScore and memberCount are never queried by index — drop them to reduce write overhead.
 *      Only 'date' (primary key) is needed; all other fields are stored as plain data.
 */
db.version(19).stores({
  members: '++id, name, status, project, clickUpId',
  sessions: '++id, memberId, date, startTime, endTime, totalMinutes, timestamp',
  breaks: '++id, sessionId, memberId, startTime, endTime, duration, timestamp',
  tasks: '++id, memberId, clickUpId, status, project, name',
  leaves: '++id, memberId, type, startDate, endDate, returnDate',
  syncQueue: '++id, type, status, timestamp',
  baselines: 'key, value, updatedAt',
  clickUpTasks: 'id, dateUpdated, *assigneeIds',
  taskSyncMeta: 'key',
  dailySnapshots: 'date', // Only date as primary key, teamScore/memberCount are plain data
});

/**
 * Database Schema v20 - Time entry day-level cache
 * v20: Cache historical time entries per day to avoid re-fetching unchanged data.
 *      dateKey is "YYYY-MM-DD" (local time). Today is never cached — always fresh.
 */
db.version(20).stores({
  members: '++id, name, status, project, clickUpId',
  sessions: '++id, memberId, date, startTime, endTime, totalMinutes, timestamp',
  breaks: '++id, sessionId, memberId, startTime, endTime, duration, timestamp',
  tasks: '++id, memberId, clickUpId, status, project, name',
  leaves: '++id, memberId, type, startDate, endDate, returnDate',
  syncQueue: '++id, type, status, timestamp',
  baselines: 'key, value, updatedAt',
  clickUpTasks: 'id, dateUpdated, *assigneeIds',
  taskSyncMeta: 'key',
  dailySnapshots: 'date',
  timeEntryCache: 'dateKey'  // primary key = "YYYY-MM-DD", data: { entries: [], fetchedAt: timestamp }
});

/**
 * Database Schema v21 - Authentication & audit logging
 * v21: Added authUser (persisted login credentials) and auditLogs (session tracking)
 */
db.version(21).stores({
  members: '++id, name, status, project, clickUpId',
  sessions: '++id, memberId, date, startTime, endTime, totalMinutes, timestamp',
  breaks: '++id, sessionId, memberId, startTime, endTime, duration, timestamp',
  tasks: '++id, memberId, clickUpId, status, project, name',
  leaves: '++id, memberId, type, startDate, endDate, returnDate',
  syncQueue: '++id, type, status, timestamp',
  baselines: 'key, value, updatedAt',
  clickUpTasks: 'id, dateUpdated, *assigneeIds',
  taskSyncMeta: 'key',
  dailySnapshots: 'date',
  timeEntryCache: 'dateKey',
  authUser: 'user_id',              // Persisted login: { user_id, user_name, email, apiKey, teamId, role, profilePicture }
  auditLogs: '++id, user_id, login_time, logout_time'  // Session audit trail
});

/**
 * Seeds the database with mock data on first run
 * @param {Array} mockMembers - Array of member objects
 */
export async function seedDatabase(mockMembers) {
  try {
    const count = await db.members.count();

    if (count === 0) {
      logger.info('Seeding database with mock data...');

      const membersToAdd = mockMembers.map(member => ({
        ...member,
        clickUpId: member.clickUpId || null,
        createdAt: Date.now(),
        updatedAt: Date.now()
      }));

      await db.members.bulkPut(membersToAdd);
      logger.info(`Seeded ${membersToAdd.length} members`);
    }
  } catch (error) {
    logger.error('Error seeding database:', error);
  }
}

/**
 * Clears all data from the database
 */
export async function clearDatabase() {
  try {
    await db.members.clear();
    await db.sessions.clear();
    await db.breaks.clear();
    await db.tasks.clear();
    await db.leaves.clear();
    await db.syncQueue.clear();
    await db.baselines.clear();
    await db.clickUpTasks.clear();
    await db.taskSyncMeta.clear();
    await db.timeEntryCache.clear();  // NEW
    logger.info('Database cleared');
  } catch (error) {
    logger.error('Error clearing database:', error);
  }
}

/**
 * Gets all members from the database
 */
export async function getAllMembers() {
  try {
    return await db.members.toArray();
  } catch (error) {
    logger.error('Error getting members:', error);
    return [];
  }
}

/**
 * Updates a member in the database
 */
export async function updateMember(id, updates) {
  try {
    await db.members.update(id, {
      ...updates,
      updatedAt: Date.now()
    });
  } catch (error) {
    logger.error('Error updating member:', error);
  }
}

/**
 * Bulk updates members (used for API sync)
 */
export async function bulkUpdateMembers(members) {
  try {
    const updatedMembers = members.map(member => ({
      ...member,
      updatedAt: Date.now()
    }));

    await db.members.bulkPut(updatedMembers);
  } catch (error) {
    logger.error('Error bulk updating members:', error);
  }
}

/**
 * Auto-clears cache tables older than specified frequency
 */
export async function autoClearCache(frequency = 'weekly') {
  const now = Date.now();
  const intervals = {
    daily: 24 * 60 * 60 * 1000,
    weekly: 7 * 24 * 60 * 60 * 1000,
    monthly: 30 * 24 * 60 * 60 * 1000
  };

  const interval = intervals[frequency] || intervals.weekly;

  try {
    const lastClear = localStorage.getItem('lastCacheClear');
    if (!lastClear || now - parseInt(lastClear) > interval) {
      await db.clickUpTasks.clear();
      await db.taskSyncMeta.clear();
      localStorage.setItem('lastCacheClear', now.toString());
      logger.info(`Cache cleared (${frequency} schedule)`);
    }
  } catch (error) {
    logger.error('Error auto-clearing cache:', error);
  }
}

/**
 * Prunes old data from sessions and breaks tables
 */
export async function pruneOldData(retentionDays = 30) {
  const cutoffDate = Date.now() - (retentionDays * 24 * 60 * 60 * 1000);

  try {
    await db.sessions
      .where('timestamp')
      .below(cutoffDate)
      .delete();

    await db.breaks
      .where('timestamp')
      .below(cutoffDate)
      .delete();

    logger.info(`Pruned data older than ${retentionDays} days`);
  } catch (error) {
    logger.error('Error pruning old data:', error);
  }
}

/**
 * Opens IndexedDB with automatic corruption recovery.
 * If the backing store is corrupted (DatabaseClosedError / UnknownError),
 * deletes the database and reloads so a fresh one is created.
 */
export async function initDB() {
  try {
    await db.open();
    logger.info(`IndexedDB opened (v${db.verno})`);
  } catch (err) {
    logger.error('Failed to open IndexedDB:', err);

    const isCorrupted =
      err.name === 'DatabaseClosedError' ||
      err.name === 'UnknownError' ||
      err.name === 'InvalidStateError';

    if (isCorrupted) {
      logger.warn('Corrupted IndexedDB detected — deleting and reloading for a fresh start...');
      try {
        await Dexie.delete('LighthouseDB');
        logger.info('Database deleted successfully — reloading...');
      } catch (deleteErr) {
        logger.warn('Could not delete database:', deleteErr);
      }
      // Reload regardless — a fresh DB will be created on next open
      window.location.reload();
    }
    // If unavailable for other reasons (private mode, quota), the app
    // continues — individual operations have their own try/catch blocks.
  }
}
