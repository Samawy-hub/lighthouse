/**
 * Score modes (Settings → Score → Score formula), PLAN 3.3 / docs/SCORE_ANALYSIS.md.
 *
 * classic    - the original formula: weights from Settings (default 40/20/30/10),
 *              time and compliance measured against the daily maximum (6.5 h).
 * v2         - recommended formula: fixed weights 40/15/35/10, time and compliance
 *              measured against the daily minimum (6 h), so a day inside the band
 *              earns full time credit and extra hours earn nothing.
 * indicators - no combined score. The headline number is hours against the band
 *              minimum; done, workload and compliance are shown as separate indicators.
 *
 * One module computes member and team numbers so the store, the dashboard and the
 * modals never disagree (they used to hold three copies of the team formula).
 */

import { calculateMemberScore, SCORE_WEIGHTS } from './scoreCalculation';
import { teamCompletion } from './teamCompletion';

export const SCORE_MODES = ['classic', 'v2', 'indicators'];
export const DEFAULT_SCORE_MODE = 'classic';

export const V2_WEIGHTS = {
  trackedTime: 0.40,
  tasksWorked: 0.15,
  tasksDone: 0.35,
  compliance: 0.10,
};

const CLASSIC_WEIGHTS = {
  trackedTime: SCORE_WEIGHTS.TRACKED_TIME,
  tasksWorked: SCORE_WEIGHTS.TASKS_WORKED,
  tasksDone: SCORE_WEIGHTS.TASKS_DONE,
  compliance: SCORE_WEIGHTS.COMPLIANCE,
};

export function normalizeScoreMode(mode) {
  return SCORE_MODES.includes(mode) ? mode : DEFAULT_SCORE_MODE;
}

/** Labels for the headline number in each mode. */
export function scoreLabel(mode) {
  return normalizeScoreMode(mode) === 'indicators' ? 'Hours' : 'Score';
}

/** Weights used by a mode, camelCase keys. Settings weights only apply to classic. */
export function weightsForMode(mode, settingsWeights) {
  const m = normalizeScoreMode(mode);
  if (m !== 'classic') return { ...V2_WEIGHTS };
  const pick = (v, d) => (Number.isFinite(v) ? v : d);
  return {
    trackedTime: pick(settingsWeights?.trackedTime, CLASSIC_WEIGHTS.trackedTime),
    tasksWorked: pick(settingsWeights?.tasksWorked, CLASSIC_WEIGHTS.tasksWorked),
    tasksDone: pick(settingsWeights?.tasksDone, CLASSIC_WEIGHTS.tasksDone),
    compliance: pick(settingsWeights?.compliance, CLASSIC_WEIGHTS.compliance),
  };
}

/** Daily hours a mode measures time and compliance against. */
function dailyTargetFor(mode, member) {
  const max = Number.isFinite(member?.target) && member.target > 0 ? member.target : 6.5;
  if (normalizeScoreMode(mode) === 'classic') return max;
  const min = Number.isFinite(member?.minTarget) && member.minTarget > 0 ? member.minTarget : max;
  return Math.min(min, max);
}

const complianceOf = (m) => m.complianceHours ?? (m.tracked || 0) * 0.85;

/**
 * Score one member in a mode.
 * @returns {{ total:number, breakdown:Object }}
 */
export function scoreMember(member, { mode, weights, baseline = 3, workingDays = 1 } = {}) {
  const m = normalizeScoreMode(mode);
  const result = calculateMemberScore({
    tracked: member.tracked || 0,
    tasks: member.tasks || 0,
    done: member.done || 0,
    completionDenominator: member.completionDenominator,
    complianceHours: complianceOf(member),
    avgTasksBaseline: baseline,
    weights: weightsForMode(m, weights),
    targetHours: dailyTargetFor(m, member),
    workingDays: member.workingDays ?? workingDays,
  });
  if (m === 'indicators') {
    // Headline = hours against the band minimum (0-100). No combined score.
    return { total: result.breakdown.tracked.ratio, breakdown: result.breakdown };
  }
  return result;
}

/**
 * Team numbers for the overview cards and the score breakdown card.
 * @param {Array} members
 * @param {{mode?:string, weights?:Object, baseline?:number, workingDays?:number}} options
 * @returns {{ teamStats: Object|null, scoreMetrics: Object|null }}
 */
export function calculateTeamScore(members, { mode, weights, baseline = 3, workingDays = 1 } = {}) {
  if (!members || members.length === 0) return { teamStats: null, scoreMetrics: null };
  const m = normalizeScoreMode(mode);
  const w = weightsForMode(m, weights);
  const daysOf = (member) => member.workingDays ?? workingDays;

  const totalTracked = members.reduce((s, x) => s + (x.tracked || 0), 0);
  const totalMaxTarget = members.reduce((s, x) => s + dailyTargetFor('classic', x) * daysOf(x), 0);
  const totalMinTarget = members.reduce((s, x) => s + dailyTargetFor('v2', x) * daysOf(x), 0);
  const scoreTarget = m === 'classic' ? totalMaxTarget : totalMinTarget;
  const totalTasks = members.reduce((s, x) => s + (x.tasks || 0), 0);
  const totalCompliance = members.reduce((s, x) => s + complianceOf(x), 0);
  const completion = teamCompletion(members);

  const pct = (value, target) => (target > 0 ? Math.min((value / target) * 100, 100) : value > 0 ? 100 : 0);
  const timeRatio = pct(totalTracked, scoreTarget);
  const taskBaseline = members.length * baseline * workingDays;
  const workloadRatio = taskBaseline > 0 ? Math.min((totalTasks / taskBaseline) * 100, 100) : 0;
  const completionRatio = completion.ratio;
  const complianceRatio = pct(totalCompliance, scoreTarget);

  const weighted = {
    time: (timeRatio / 100) * w.trackedTime * 100,
    workload: (workloadRatio / 100) * w.tasksWorked * 100,
    completion: (completionRatio / 100) * w.tasksDone * 100,
    compliance: (complianceRatio / 100) * w.compliance * 100,
  };
  const combined = Math.min(weighted.time + weighted.workload + weighted.completion + weighted.compliance, 100);
  const total = Math.round(m === 'indicators' ? timeRatio : combined);
  const round1 = (v) => Math.round(v * 10) / 10;

  return {
    teamStats: {
      tracked: { value: totalTracked, target: totalMaxTarget, minTarget: totalMinTarget, progress: pct(totalTracked, totalMaxTarget) },
      tasks: { done: completion.done, total: totalTasks, progress: completionRatio },
    },
    scoreMetrics: {
      mode: m,
      total,
      time: Math.round(timeRatio),
      workload: Math.round(workloadRatio),
      tasks: Math.round(completionRatio),
      compliance: Math.round(complianceRatio),
      weighted: {
        time: round1(weighted.time),
        workload: round1(weighted.workload),
        completion: round1(weighted.completion),
        compliance: round1(weighted.compliance),
      },
      weights: {
        TIME: w.trackedTime,
        WORKLOAD: w.tasksWorked,
        COMPLETION: w.tasksDone,
        COMPLIANCE: w.compliance,
      },
    },
  };
}
