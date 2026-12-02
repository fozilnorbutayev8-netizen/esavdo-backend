import {
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { ExecutionContext } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { CurrentUserLoader } from './current-user-loader.service.js';

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+998901234567',
  isActive: true,
};
const sessionId = '22222222-2222-4222-8222-222222222222';
const validPayload = {
  sub: user.id,
  sid: sessionId,
  exp: 2_000_000_000,
  phone: '+998000000000',
};
const principal = { sub: user.id, phone: user.phone, sid: sessionId };

describe('JwtAuthGuard', () => {
  const makeContext = (authorization?: string) => {
    const request = { headers: { authorization } } as Record<string, unknown>;
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { context, request };
  };

  const createGuard = (
    payload: unknown,
    loadedPrincipal: typeof principal | null = principal,
    loadError?: Error,
  ) => {
    const verifyAsync = vi.fn().mockResolvedValue(payload);
    const jwtService = {
      verifyAsync,
    } as unknown as JwtService;
    const loadActiveSessionUser = loadError
      ? vi.fn().mockRejectedValue(loadError)
      : vi.fn().mockResolvedValue(loadedPrincipal);
    const currentUserLoader = {
      loadActiveSessionUser,
    } as unknown as CurrentUserLoader;
    const guard = new JwtAuthGuard(jwtService, currentUserLoader);
    return { guard, verifyAsync, loadActiveSessionUser };
  };

  it('requires a Bearer authorization header', async () => {
    const { guard, verifyAsync, loadActiveSessionUser } = createGuard(validPayload);
    const { context } = makeContext();

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(verifyAsync).not.toHaveBeenCalled();
    expect(loadActiveSessionUser).not.toHaveBeenCalled();
  });

  it('loads the matching active session and builds request.user from database data', async () => {
    const { guard, verifyAsync, loadActiveSessionUser } = createGuard(validPayload);
    const { context, request } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verifyAsync).toHaveBeenCalledWith('token');
    expect(loadActiveSessionUser).toHaveBeenCalledWith(user.id, sessionId);
    expect(request.user).toEqual(principal);
    expect(request.user).not.toHaveProperty('phone', validPayload.phone);
  });

  it.each([
    ['missing sub', { ...validPayload, sub: undefined }],
    ['invalid sub UUID', { ...validPayload, sub: 'user-1' }],
    ['missing sid', { sub: user.id, exp: validPayload.exp }],
    ['invalid sid UUID', { ...validPayload, sid: 'session-1' }],
    ['missing exp', { sub: user.id, sid: sessionId }],
    ['nonnumeric exp', { ...validPayload, exp: 'tomorrow' }],
    ['nonfinite exp', { ...validPayload, exp: Number.NaN }],
  ])('rejects %s with a generic authentication error', async (_name, payload) => {
    const { guard, loadActiveSessionUser } = createGuard(payload);
    const { context } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(loadActiveSessionUser).not.toHaveBeenCalled();
  });

  it('rejects a null verified payload', async () => {
    const { guard, loadActiveSessionUser } = createGuard(null);
    const { context } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(loadActiveSessionUser).not.toHaveBeenCalled();
  });

  it.each([
    'session missing',
    'session belongs to another user',
    'session revoked',
    'session expired',
    'user inactive',
  ])('rejects when PostgreSQL reports %s', async () => {
    const { guard, loadActiveSessionUser } = createGuard(validPayload, null);
    const { context } = makeContext('Bearer token');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(loadActiveSessionUser).toHaveBeenCalledWith(user.id, sessionId);
  });

  it('fails closed with a safe 5xx when the database query fails', async () => {
    const { guard } = createGuard(
      validPayload,
      null,
      new Error('database unavailable'),
    );
    const { context } = makeContext('Bearer token');

    const error = await guard.canActivate(context).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect((error as InternalServerErrorException).getStatus()).toBe(500);
    expect((error as Error).message).not.toContain('database unavailable');
  });
});
