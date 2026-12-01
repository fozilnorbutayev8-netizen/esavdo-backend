
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service.js';
import { UsersService } from '../users/users.service.js';
import * as bcrypt from 'bcrypt';
import { DUMMY_BCRYPT_HASH } from './dummy-password-hash.js';

const compareMock = vi.hoisted(() => vi.fn());

vi.mock('bcrypt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('bcrypt')>()),
  compare: compareMock,
}));

describe('AuthService', () => {
  let service: AuthService;

  const mockUsersService = {
    findByPhoneWithPassword: vi.fn(),
  };

  const mockJwtService = {
    signAsync: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    compareMock.mockResolvedValue(false);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
        {
          provide: JwtService,
          useValue: mockJwtService,
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('compares an unknown user password against the dummy hash', async () => {
    mockUsersService.findByPhoneWithPassword.mockResolvedValue(null);

    await expect(service.login('+998901234567', 'wrong-password')).rejects.toThrow(
      'Telefon raqami yoki parol noto‘g‘ri',
    );
    expect(bcrypt.compare).toHaveBeenCalledWith('wrong-password', DUMMY_BCRYPT_HASH);
  });

  it('uses the same login error for an inactive user', async () => {
    mockUsersService.findByPhoneWithPassword.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      phone: '+998901234567',
      passwordHash: DUMMY_BCRYPT_HASH,
      isActive: false,
    });

    await expect(service.login('+998901234567', 'esavdo-dummy-password-sentinel')).rejects.toThrow(
      'Telefon raqami yoki parol noto‘g‘ri',
    );
  });

  it('compares against the dummy hash when the account has no password hash', async () => {
    mockUsersService.findByPhoneWithPassword.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      phone: '+998901234567',
      passwordHash: null,
      isActive: true,
    });

    await expect(service.login('+998901234567', 'wrong-password')).rejects.toThrow(
      'Telefon raqami yoki parol noto‘g‘ri',
    );
    expect(bcrypt.compare).toHaveBeenCalledWith('wrong-password', DUMMY_BCRYPT_HASH);
  });
});
