/**
 * At-risk tasks (Phase 4): keeps the store's `atRisk` up to date.
 *
 * - On start, shows the last stored list at once (IndexedDB).
 * - Refreshes from ClickUp when the stored data is older than Settings -> At-risk -> refresh time,
 *   when the team changes, or when someone presses Refresh. Only while the tab is visible and online.
 * - Re-applies the rules every few minutes and whenever settings, members or leave change,
 *   without new requests.
 */

import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAppStore } from '../stores/useAppStore';
import { db } from '../db';
import { clickup } from '../services/clickup';
import { logger } from '../utils/logger';
import { getRiskSettings, itemsFromRiskData, riskCountsByMember, riskTotals } from '../services/risk/atRisk';
import { fetchRiskData, isRiskDataFresh, loadStoredRiskData, storeRiskData } from '../services/risk/riskData';

const CHECK_EVERY_MS = 60 * 1000;
const RECOMPUTE_EVERY_MS = 5 * 60 * 1000;

/** ClickUp user ids of the team shown on the dashboard. */
export function teamAssigneeIds(members, settings) {
  const monitored = (settings?.team?.membersToMonitor || []).map(String);
  const all = (members || []).map((m) => m?.clickUpId).filter((id) => id !== undefined && id !== null && id !== '').map(String);
  const ids = monitored.length > 0 ? all.filter((id) => monitored.includes(id)) : all;
  return [...new Set(ids)];
}

export function useAtRisk({ enabled, settings }) {
  const members = useAppStore((s) => s.members);
  const refreshToken = useAppStore((s) => s.atRiskRefreshToken);
  const setAtRisk = useAppStore((s) => s.setAtRisk);
  const leaves = useLiveQuery(() => db.leaves.toArray(), []);

  const dataRef = useRef(null);
  const busyRef = useRef(false);
  const lastTokenRef = useRef(refreshToken);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const riskSettings = getRiskSettings(settings?.risk);
  const assigneeIds = teamAssigneeIds(members, settings);
  const assigneeKey = assigneeIds.join(',');

  // Apply the rules to the data we have
  const recompute = () => {
    const s = settingsRef.current;
    const data = dataRef.current;
    const items = itemsFromRiskData(data, {
      settings: s,
      leaves: leaves || [],
      memberIds: teamAssigneeIds(useAppStore.getState().members, s),
    });
    setAtRisk({
      items,
      totals: riskTotals(items),
      byMember: Object.fromEntries(riskCountsByMember(items)),
      fetchedAt: data?.fetchedAt || null,
      approxStuck: Boolean(data) && !data.statusSinceAvailable,
      truncated: Boolean(data?.truncated),
      trackingKnown: Boolean(data?.trackingKnown),
    });
  };
  const recomputeRef = useRef(recompute);
  recomputeRef.current = recompute;

  // Show the stored list at once
  useEffect(() => {
    let cancelled = false;
    loadStoredRiskData().then((stored) => {
      if (cancelled || !stored || dataRef.current) return;
      dataRef.current = stored;
      recomputeRef.current();
    });
    return () => { cancelled = true; };
  }, []);

  // Re-apply rules when inputs change, and every few minutes (overdue moves with the clock)
  useEffect(() => {
    recomputeRef.current();
    const id = setInterval(() => recomputeRef.current(), RECOMPUTE_EVERY_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, leaves, assigneeKey]);

  // Refresh from ClickUp when stale
  useEffect(() => {
    if (!enabled || !riskSettings.enabled || assigneeIds.length === 0) return undefined;
    let cancelled = false;
    const controller = new AbortController();

    const check = async () => {
      if (cancelled || busyRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!clickup.apiKey || !clickup.teamId) return;
      const forced = lastTokenRef.current !== useAppStore.getState().atRiskRefreshToken;
      const fresh = isRiskDataFresh(dataRef.current, { refreshMinutes: riskSettings.refreshMinutes, assigneeIds });
      if (fresh && !forced) return;
      lastTokenRef.current = useAppStore.getState().atRiskRefreshToken;

      busyRef.current = true;
      setAtRisk({ loading: true });
      try {
        const data = await fetchRiskData({ client: clickup, assigneeIds, settings: settingsRef.current, signal: controller.signal });
        if (cancelled) return;
        dataRef.current = data;
        await storeRiskData(data);
        setAtRisk({ error: null });
        recomputeRef.current();
      } catch (err) {
        if (!cancelled) {
          logger.warn('At-risk refresh failed:', err?.message);
          setAtRisk({ error: err?.status === 429 ? 'ClickUp is busy, will try again soon.' : 'Could not refresh at-risk tasks.' });
        }
      } finally {
        busyRef.current = false;
        if (!cancelled) setAtRisk({ loading: false });
      }
    };

    // Give the main sync a head start on page load; a Refresh press runs at once
    const pressed = lastTokenRef.current !== useAppStore.getState().atRiskRefreshToken;
    const first = setTimeout(check, pressed ? 0 : 5000);
    const id = setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      controller.abort();
      busyRef.current = false;
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, riskSettings.enabled, riskSettings.refreshMinutes, assigneeKey, refreshToken]);
}
