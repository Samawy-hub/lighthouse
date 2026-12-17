/**
 * Team completion uses the same rule as each member (AUDIT A-019):
 * done / (tasks that are not excluded). Excluded tasks are stopped, on hold,
 * waiting for help or blocked: outside the member's control.
 *
 * @param {Array} members - synced members (done, tasks, completionDenominator)
 * @returns {{ done: number, tasks: number, denominator: number, ratio: number }} ratio in percent
 */
export function teamCompletion(members = []) {
  let done = 0;
  let tasks = 0;
  let denominator = 0;
  for (const m of members || []) {
    const mDone = m?.done || 0;
    const mTasks = m?.tasks || 0;
    done += mDone;
    tasks += mTasks;
    denominator += Number.isFinite(m?.completionDenominator) ? m.completionDenominator : mTasks;
  }
  const ratio = denominator > 0 ? Math.min((done / denominator) * 100, 100) : 0;
  return { done, tasks, denominator, ratio };
}
