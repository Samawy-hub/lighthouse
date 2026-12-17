import { describe, it, expect } from 'vitest';
import {
  scoreMember,
  calculateTeamScore,
  weightsForMode,
  normalizeScoreMode,
  scoreLabel,
  V2_WEIGHTS,
} from '../teamScore';
import { calculateMemberScore } from '../scoreCalculation';
import { sanitizeSettings } from '../settingsValidation';
import { DEFAULT_SETTINGS } from '../../constants/defaults';

// Band 6 to 6.5 h, baseline 3 tasks per day
const steady = { tracked: 6.2, tasks: 3, done: 2, completionDenominator: 3, complianceHours: 6.2, target: 6.5, minTarget: 6, workingDays: 1 };
const longHours = { tracked: 9, tasks: 1, done: 0, completionDenominator: 1, complianceHours: 7, target: 6.5, minTarget: 6, workingDays: 1 };
const halfDay = { tracked: 3, tasks: 2, done: 2, completionDenominator: 2, complianceHours: 3, target: 6.5, minTarget: 6, workingDays: 0.5 };

describe('normalizeScoreMode / scoreLabel', () => {
  it('falls back to classic for unknown values', () => {
    expect(normalizeScoreMode(undefined)).toBe('classic');
    expect(normalizeScoreMode('fancy')).toBe('classic');
    expect(normalizeScoreMode('v2')).toBe('v2');
  });
  it('labels the headline number', () => {
    expect(scoreLabel('classic')).toBe('Score');
    expect(scoreLabel('v2')).toBe('Score');
    expect(scoreLabel('indicators')).toBe('Hours');
  });
  it('settings default to classic and migrate unknown modes', () => {
    expect(sanitizeSettings({}, DEFAULT_SETTINGS).score.mode).toBe('classic');
    expect(sanitizeSettings({ score: { mode: 'x' } }, DEFAULT_SETTINGS).score.mode).toBe('classic');
    expect(sanitizeSettings({ score: { mode: 'indicators' } }, DEFAULT_SETTINGS).score.mode).toBe('indicators');
  });
});

describe('weightsForMode', () => {
  it('classic uses Settings weights and fills gaps with defaults', () => {
    expect(weightsForMode('classic', { trackedTime: 0.5, tasksWorked: 0.1, tasksDone: 0.3, compliance: 0.1 }))
      .toEqual({ trackedTime: 0.5, tasksWorked: 0.1, tasksDone: 0.3, compliance: 0.1 });
    expect(weightsForMode('classic', null)).toEqual({ trackedTime: 0.4, tasksWorked: 0.2, tasksDone: 0.3, compliance: 0.1 });
  });
  it('v2 and indicators ignore Settings weights', () => {
    expect(weightsForMode('v2', { trackedTime: 1 })).toEqual(V2_WEIGHTS);
    expect(weightsForMode('indicators', { trackedTime: 1 })).toEqual(V2_WEIGHTS);
  });
});

describe('scoreMember', () => {
  it('classic matches the original formula exactly', () => {
    const expected = calculateMemberScore({ ...steady, avgTasksBaseline: 3, targetHours: 6.5 }).total;
    expect(scoreMember(steady, { mode: 'classic', baseline: 3 }).total).toBe(expected);
  });

  it('v2 gives full time credit inside the band and nothing extra for overtime', () => {
    const r = scoreMember(steady, { mode: 'v2', baseline: 3 });
    expect(r.breakdown.tracked.ratio).toBe(100);
    // 40 + 15 + 35 * 2/3 + 10 = 88.3
    expect(r.total).toBeCloseTo(88.3, 1);
    const overtime = scoreMember({ ...steady, tracked: 9 }, { mode: 'v2', baseline: 3 });
    expect(overtime.total).toBe(r.total);
  });

  it('v2 scores a half day against half the minimum', () => {
    const r = scoreMember(halfDay, { mode: 'v2', baseline: 3 });
    expect(r.breakdown.tracked.ratio).toBe(100); // 3 h of 3 h
    expect(r.total).toBeGreaterThan(scoreMember(halfDay, { mode: 'classic', baseline: 3 }).total);
  });

  it('indicators returns hours against the minimum as the headline', () => {
    expect(scoreMember({ ...steady, tracked: 3 }, { mode: 'indicators', baseline: 3 }).total).toBe(50);
    expect(scoreMember(longHours, { mode: 'indicators', baseline: 3 }).total).toBe(100);
  });

  it('ranking order differs by mode where the formulas disagree', () => {
    const shortDay = { ...steady, tracked: 5, complianceHours: 5, done: 3 };
    const rank = (mode) => [shortDay, longHours]
      .map((m, i) => ({ i, s: scoreMember(m, { mode, baseline: 3 }).total }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.i);
    expect(rank('classic')).toEqual([0, 1]);
    expect(rank('v2')).toEqual([0, 1]);
    // indicators: 9 h ranks above 5 h when only hours count
    expect(rank('indicators')[0]).toBe(1); // more hours ranks first when only hours count
  });
});

describe('calculateTeamScore', () => {
  it('returns nulls with no members', () => {
    expect(calculateTeamScore([], {})).toEqual({ teamStats: null, scoreMetrics: null });
  });

  it('classic team total matches the old store formula', () => {
    const members = [steady, longHours];
    const { scoreMetrics, teamStats } = calculateTeamScore(members, { mode: 'classic', baseline: 3 });
    const tracked = 15.2; const target = 13; const tasks = 4; const done = 2; const denom = 4; const comp = 13.2;
    const time = Math.min(tracked / target, 1) * 100;
    const work = Math.min(tasks / (2 * 3), 1) * 100;
    const completion = (done / denom) * 100;
    const compliance = Math.min(comp / target, 1) * 100;
    const total = Math.round(time * 0.4 + work * 0.2 + completion * 0.3 + compliance * 0.1);
    expect(scoreMetrics.total).toBe(total);
    expect(scoreMetrics.mode).toBe('classic');
    expect(teamStats.tracked.target).toBe(13);
    expect(teamStats.tracked.minTarget).toBe(12);
    expect(teamStats.tasks.done).toBe(2);
  });

  it('v2 measures time against the band minimum and uses v2 weights', () => {
    const { scoreMetrics } = calculateTeamScore([steady], { mode: 'v2', baseline: 3 });
    expect(scoreMetrics.time).toBe(100);
    expect(scoreMetrics.weights).toEqual({ TIME: 0.4, WORKLOAD: 0.15, COMPLETION: 0.35, COMPLIANCE: 0.1 });
  });

  it('indicators headline is team hours against the minimum', () => {
    const { scoreMetrics } = calculateTeamScore([{ ...steady, tracked: 3 }], { mode: 'indicators', baseline: 3 });
    expect(scoreMetrics.total).toBe(50);
    expect(scoreMetrics.mode).toBe('indicators');
  });

  it('a team with zero working days and no work never returns NaN', () => {
    const { scoreMetrics } = calculateTeamScore([{ ...steady, tracked: 0, tasks: 0, done: 0, completionDenominator: 0, complianceHours: 0, workingDays: 0 }], { mode: 'v2', baseline: 3, workingDays: 0 });
    expect(Number.isNaN(scoreMetrics.total)).toBe(false);
    expect(scoreMetrics.total).toBe(0);
  });
});
