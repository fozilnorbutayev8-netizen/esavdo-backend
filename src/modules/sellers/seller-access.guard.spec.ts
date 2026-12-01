import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { RolesService } from '../roles/roles.service.js';
import { SellersService } from './sellers.service.js';
import { SellerAccessGuard } from './seller-access.guard.js';

function makeContext(userId = 'seller-1'): ExecutionContext {
  const request = { user: { sub: userId } } as AuthenticatedRequest;
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('SellerAccessGuard', () => {
  it('denies users without the seller role', async () => {
    const rolesService = {
      userHasAnyRole: vi.fn().mockResolvedValue(false),
    } as unknown as RolesService;
    const hasApprovedActiveProfile = vi.fn().mockResolvedValue(true);
    const sellersService = {
      hasApprovedActiveProfile,
    } as unknown as SellersService;
    const guard = new SellerAccessGuard(rolesService, sellersService);

    await expect(guard.canActivate(makeContext())).rejects.toThrow(
      ForbiddenException,
    );
    expect(hasApprovedActiveProfile).not.toHaveBeenCalled();
  });

  it('denies seller-role users until their profile is approved and active', async () => {
    const rolesService = {
      userHasAnyRole: vi.fn().mockResolvedValue(true),
    } as unknown as RolesService;
    const sellersService = {
      hasApprovedActiveProfile: vi.fn().mockResolvedValue(false),
    } as unknown as SellersService;
    const guard = new SellerAccessGuard(rolesService, sellersService);

    await expect(guard.canActivate(makeContext())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('allows only users with seller role and an approved active profile', async () => {
    const userHasAnyRole = vi.fn().mockResolvedValue(true);
    const hasApprovedActiveProfile = vi.fn().mockResolvedValue(true);
    const rolesService = {
      userHasAnyRole,
    } as unknown as RolesService;
    const sellersService = {
      hasApprovedActiveProfile,
    } as unknown as SellersService;
    const guard = new SellerAccessGuard(rolesService, sellersService);

    await expect(guard.canActivate(makeContext())).resolves.toBe(true);
    expect(userHasAnyRole).toHaveBeenCalledWith('seller-1', ['seller']);
    expect(hasApprovedActiveProfile).toHaveBeenCalledWith('seller-1');
  });
});
