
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
          useValue: { loadActiveUser: vi.fn() },
        },
        {
          provide: LoginRateLimiter,
          useValue: mockLoginRateLimiter,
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
});
