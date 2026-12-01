import { InternalServerErrorException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { ExecutionContext } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { CurrentUserLoader } from './current-user-loader.service.js';

describe('JwtAuthGuard', () => {
  const user = {
    id: '11111111-1111-4111-8111-111111111111',
    phone: '+998901234567',
    isActive: true,
  } as never;

  const makeContext = (authorization?: string) => {
    const request = { headers: { authorization } } as Record<string, unknown>;
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { context, request };
  };

  it('requires a Bearer authorization header', async () => {
    const jwtService = { verifyAsync: vi.fn() } as unknown as JwtService;
    const currentUserLoader = { loadActiveUser: vi.fn() } as unknown as CurrentUserLoader;
    const guard = new JwtAuthGuard(jwtService, currentUserLoader);
    const { context } = makeContext();

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwtService.verifyAsync).not.toHaveBeenCalled();
  });

  it('loads the active user and builds request.user from database data', async () => {
    const jwtService = { verifyAsync: vi.fn().mockResolvedValue({
      sub: user.id,
      phone: '+998000000000',
    }) } as unknown as JwtService;
    const currentUserLoader = {
      loadActiveUser: vi.fn().mockResolvedValue(user),
    } as unknown as CurrentUserLoader;
    const guard = new JwtAuthGuard(jwtService, currentUserLoader);
    const { context, request } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(currentUserLoader.loadActiveUser).toHaveBeenCalledWith(user.id);
    expect(request.user).toEqual({ sub: user.id, phone: user.phone });
  });

  it('rejects a token with a non-UUID subject', async () => {
    const jwtService = { verifyAsync: vi.fn().mockResolvedValue({ sub: 'user-1' }) } as unknown as JwtService;
    const currentUserLoader = { loadActiveUser: vi.fn() } as unknown as CurrentUserLoader;
    const guard = new JwtAuthGuard(jwtService, currentUserLoader);
    const { context } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(currentUserLoader.loadActiveUser).not.toHaveBeenCalled();
  });

  it('rejects a token with a null payload without leaking an infrastructure error', async () => {
    const jwtService = { verifyAsync: vi.fn().mockResolvedValue(null) } as unknown as JwtService;
    const currentUserLoader = { loadActiveUser: vi.fn() } as unknown as CurrentUserLoader;
    const guard = new JwtAuthGuard(jwtService, currentUserLoader);
    const { context } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(currentUserLoader.loadActiveUser).not.toHaveBeenCalled();
  });

  it('rejects a missing or inactive user with the same authentication boundary', async () => {
    const jwtService = { verifyAsync: vi.fn().mockResolvedValue({ sub: user.id }) } as unknown as JwtService;
    const currentUserLoader = { loadActiveUser: vi.fn().mockResolvedValue(null) } as unknown as CurrentUserLoader;
    const guard = new JwtAuthGuard(jwtService, currentUserLoader);
    const { context } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('does not convert a database lookup failure into 401', async () => {
    const jwtService = { verifyAsync: vi.fn().mockResolvedValue({ sub: user.id }) } as unknown as JwtService;
    const currentUserLoader = {
      loadActiveUser: vi.fn().mockRejectedValue(new Error('database unavailable')),
    } as unknown as CurrentUserLoader;
    const guard = new JwtAuthGuard(jwtService, currentUserLoader);
    const { context } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});
