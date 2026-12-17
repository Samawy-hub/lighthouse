import { describe, it, expect, vi } from 'vitest';

vi.mock('../../db', () => ({ db: { authUser: {} } }));

import { appRoleForClickUpRole } from '../authService';

describe('appRoleForClickUpRole', () => {
  it('workspace owners and admins are app admins', () => {
    expect(appRoleForClickUpRole(1)).toBe('admin');
    expect(appRoleForClickUpRole(2)).toBe('admin');
    expect(appRoleForClickUpRole('2')).toBe('admin');
  });
  it('members, guests and unknown roles are users', () => {
    expect(appRoleForClickUpRole(3)).toBe('user');
    expect(appRoleForClickUpRole(4)).toBe('user');
    expect(appRoleForClickUpRole(null)).toBe('user');
  });
});
