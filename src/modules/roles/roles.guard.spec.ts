import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { PermissionsGuard } from './permissions.guard.js';
import { RolesGuard } from './roles.guard.js';
import { RolesService } from './roles.service.js';

function makeContext(userId = 'user-1'): ExecutionContext {
  const request = { user: { sub: userId } } as AuthenticatedRequest;
  return {
    getHandler: vi.fn(),
    getClass: vi.fn(),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  it('allows a user with one of the required roles', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['admin', 'seller']),
    } as unknown as Reflector;
    const rolesService = {
      userHasAnyRole: vi.fn().mockResolvedValue(true),
    } as unknown as RolesService;
    const guard = new RolesGuard(reflector, rolesService);

    await expect(guard.canActivate(makeContext())).resolves.toBe(true);
  });

  it('rejects a user without any required role', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['admin']),
    } as unknown as Reflector;
    const rolesService = {
      userHasAnyRole: vi.fn().mockResolvedValue(false),
    } as unknown as RolesService;
    const guard = new RolesGuard(reflector, rolesService);

    await expect(guard.canActivate(makeContext())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('allows routes without role metadata', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const userHasAnyRole = vi.fn();
    const rolesService = { userHasAnyRole } as unknown as RolesService;
    const guard = new RolesGuard(reflector, rolesService);

    await expect(guard.canActivate(makeContext())).resolves.toBe(true);
    expect(userHasAnyRole).not.toHaveBeenCalled();
  });
});

describe('PermissionsGuard', () => {
  it('requires every permission declared on the route', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['users.roles.manage']),
    } as unknown as Reflector;
    const userHasPermissions = vi.fn().mockResolvedValue(true);
    const rolesService = { userHasPermissions } as unknown as RolesService;
    const guard = new PermissionsGuard(reflector, rolesService);

    await expect(guard.canActivate(makeContext())).resolves.toBe(true);
    expect(userHasPermissions).toHaveBeenCalledWith(
      'user-1',
      ['users.roles.manage'],
    );
  });

  it('rejects a user missing a required permission', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['users.roles.manage']),
    } as unknown as Reflector;
    const rolesService = {
      userHasPermissions: vi.fn().mockResolvedValue(false),
    } as unknown as RolesService;
    const guard = new PermissionsGuard(reflector, rolesService);

    await expect(guard.canActivate(makeContext())).rejects.toThrow(
      ForbiddenException,
    );
  });
});
