
import { ServiceUnavailableException } from '@nestjs/common';
import type { Response } from 'express';
import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller.js';
import { UsersService } from '../users/users.service.js';
import { AuthService } from './auth.service.js';
import { JwtService } from '@nestjs/jwt';
import { RolesService } from '../roles/roles.service.js';
import { CurrentUserLoader } from './current-user-loader.service.js';
import { LoginRateLimiter } from './login-rate-limit/login-rate-limiter.service.js';
import { AuthSessionsService } from './sessions/auth-sessions.service.js';

describe('AuthController', () => {
  let controller: AuthController;

  const mockUsersService = {
    setPassword: vi.fn(),
  };

  const mockAuthService = {
    login: vi.fn(),
  };

  const mockLoginRateLimiter = {
    consumePhone: vi.fn(),
  };

  const mockAuthSessionsService = {
    listActive: vi.fn(),
    logoutCurrent: vi.fn(),
    revokeOne: vi.fn(),
    logoutAll: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
        {
          provide: AuthService,
          useValue: mockAuthService,
        },
        {
          provide: JwtService,
          useValue: { verifyAsync: vi.fn() },
        },
        {
          provide: CurrentUserLoader,
          useValue: { loadActiveSessionUser: vi.fn() },
        },
        {
          provide: LoginRateLimiter,
          useValue: mockLoginRateLimiter,
        },
        {
          provide: AuthSessionsService,
          useValue: mockAuthSessionsService,
        },
        {
          provide: RolesService,
          useValue: { getRoleKeysForUser: vi.fn().mockResolvedValue([]) },
        },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('passes the User-Agent header to the login service without changing rate limiting', async () => {
    mockLoginRateLimiter.consumePhone.mockResolvedValue({
      allowed: true,
      retryAfterSeconds: 0,
    });
    const response = { setHeader: vi.fn() } as unknown as Response;
    const userAgent = 'test-user-agent';

    await controller.login(
      { phone: '+998901234567', password: 'valid-test-password' },
      response,
      userAgent,
    );

    expect(mockLoginRateLimiter.consumePhone).toHaveBeenCalledWith(
      '+998901234567',
    );
    expect(mockAuthService.login).toHaveBeenCalledWith(
      '+998901234567',
      'valid-test-password',
      userAgent,
    );
  });

  it('sets Retry-After and skips login when the phone limit is exceeded', async () => {
    mockLoginRateLimiter.consumePhone.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 240,
    });
    const setHeader = vi.fn();
    const response = { setHeader } as unknown as Response;

    await expect(
      controller.login(
        { phone: '+998901234567', password: 'valid-test-password' },
        response,
      ),
    ).rejects.toMatchObject({ status: 429 });

    expect(setHeader).toHaveBeenCalledWith('Retry-After', '240');
    expect(mockAuthService.login).not.toHaveBeenCalled();
  });

  it('does not continue login when the limiter reports Redis unavailable', async () => {
    mockLoginRateLimiter.consumePhone.mockRejectedValue(
      new ServiceUnavailableException('Login rate limit is temporarily unavailable'),
    );
    const response = { setHeader: vi.fn() } as unknown as Response;

    await expect(
      controller.login(
        { phone: '+998901234567', password: 'valid-test-password' },
        response,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(mockAuthService.login).not.toHaveBeenCalled();
  });

  it('uses the authenticated principal for session listing', async () => {
    const request = {
      user: {
        sub: '11111111-1111-4111-8111-111111111111',
        sid: '22222222-2222-4222-8222-222222222222',
        phone: '+998901234567',
      },
    } as never;

    await controller.getSessions(request);

    expect(mockAuthSessionsService.listActive).toHaveBeenCalledWith(
      request.user.sub,
      request.user.sid,
    );
  });

  it('routes current logout and logout-all using authenticated identity only', async () => {
    const request = {
      user: {
        sub: '11111111-1111-4111-8111-111111111111',
        sid: '22222222-2222-4222-8222-222222222222',
        phone: '+998901234567',
      },
    } as never;

    await controller.logout(request);
    await controller.logoutAll(request);

    expect(mockAuthSessionsService.logoutCurrent).toHaveBeenCalledWith(
      request.user.sub,
      request.user.sid,
    );
    expect(mockAuthSessionsService.logoutAll).toHaveBeenCalledWith(
      request.user.sub,
    );
  });

  it('routes session revoke with the authenticated owner and validated session id', async () => {
    const request = {
      user: {
        sub: '11111111-1111-4111-8111-111111111111',
        sid: '22222222-2222-4222-8222-222222222222',
        phone: '+998901234567',
      },
    } as never;
    const targetSessionId = '33333333-3333-4333-8333-333333333333';

    await controller.revokeSession(request, targetSessionId);

    expect(mockAuthSessionsService.revokeOne).toHaveBeenCalledWith(
      request.user.sub,
      targetSessionId,
    );
  });
});
