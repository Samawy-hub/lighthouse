import { describe, it, expect } from 'vitest';
import { teamCompletion } from '../teamCompletion';

describe('teamCompletion (A-019)', () => {
  it('leaves excluded tasks out of the denominator like member scores do', () => {
    const r = teamCompletion([
      { done: 2, tasks: 5, completionDenominator: 4 }, // one stopped task
      { done: 1, tasks: 2, completionDenominator: 2 },
    ]);
    expect(r).toEqual({ done: 3, tasks: 7, denominator: 6, ratio: 50 });
  });
  it('falls back to tasks for members synced before the field existed', () => {
    expect(teamCompletion([{ done: 1, tasks: 4 }]).ratio).toBe(25);
  });
  it('handles empty input', () => {
    expect(teamCompletion([]).ratio).toBe(0);
    expect(teamCompletion(undefined).ratio).toBe(0);
  });
});
