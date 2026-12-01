
import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller.js';
import { UsersService } from '../users/users.service.js';
import { AuthService } from './auth.service.js';
import { JwtService } from '@nestjs/jwt';
import { RolesService } from '../roles/roles.service.js';
import { CurrentUserLoader } from './current-user-loader.service.js';

describe('AuthController', () => {
  let controller: AuthController;

  const mockUsersService = {
    setPassword: vi.fn(),
  };

  const mockAuthService = {
    login: vi.fn(),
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
});
