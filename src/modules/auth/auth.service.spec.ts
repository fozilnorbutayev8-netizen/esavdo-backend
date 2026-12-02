import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, type EntityManager } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service.js';
import { UsersService } from '../users/users.service.js';
import { DUMMY_BCRYPT_HASH } from './dummy-password-hash.js';
import { AuthSession } from './sessions/auth-session.entity.js';
import { AuthSessionEventType } from './sessions/auth-session-event.entity.js';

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
    decode: vi.fn(),
  };

  const mockSessionRepository = {
    create: vi.fn((value: object) => value),
    save: vi.fn(async (value: unknown) => value),
  };

  const mockTransactionManager = {
    getRepository: vi.fn((entity: unknown) => {
      if (entity === AuthSession) return mockSessionRepository;
      throw new Error('Unexpected repository requested');
    }),
  query: vi.fn(async () => undefined),
  };

  const mockDataSource = {
    transaction: vi.fn(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback(mockTransactionManager as unknown as EntityManager),
    ),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    compareMock.mockResolvedValue(false);
    mockJwtService.signAsync.mockResolvedValue('signed-access-token');
    mockJwtService.decode.mockReturnValue({ exp: 2_000_000_000 });
    mockSessionRepository.create.mockImplementation((value: object) => value);
    mockSessionRepository.save.mockImplementation(
      async (value: unknown) => value,
    );
    mockTransactionManager.query.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsersService },
        { provide: JwtService, useValue: mockJwtService },
        { provide: DataSource, useValue: mockDataSource },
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

  it('creates a session and login audit event in the same transaction', async () => {
    const user = {
      id: '11111111-1111-4111-8111-111111111111',
      phone: '+998901234567',
      passwordHash: DUMMY_BCRYPT_HASH,
      isActive: true,
    };
    mockUsersService.findByPhoneWithPassword.mockResolvedValue(user);
    compareMock.mockResolvedValue(true);

    await expect(
      service.login(user.phone, 'valid-password', 'Some raw User-Agent'),
    ).resolves.toEqual({ access_token: 'signed-access-token' });

    const payload = mockJwtService.signAsync.mock.calls[0]?.[0] as {
      sub: string;
      phone: string;
      sid: string;
    };
    const sessionInput = mockSessionRepository.create.mock.calls[0]?.[0] as {
      id: string;
      user: { id: string };
      deviceName: string;
      createdAt: Date;
      lastSeenAt: Date;
      expiresAt: Date;
      revokedAt: Date | null;
    };
    const auditInsert = mockTransactionManager.query.mock.calls[1];

    expect(payload).toMatchObject({ sub: user.id, phone: user.phone });
    expect(payload.sid).toMatch(/^[0-9a-f-]{36}$/i);
    expect(sessionInput.id).toBe(payload.sid);
    expect(sessionInput.user).toEqual({ id: user.id });
    expect(sessionInput.deviceName).toBe("Noma'lum qurilma");
    expect(sessionInput.createdAt).toBeInstanceOf(Date);
    expect(sessionInput.lastSeenAt).toEqual(sessionInput.createdAt);
    expect(sessionInput.expiresAt).toEqual(new Date(2_000_000_000 * 1000));
    expect(sessionInput.revokedAt).toBeNull();
    expect(String(auditInsert?.[0])).toContain(
      'INSERT INTO "auth_session_events"',
    );
    expect(auditInsert?.[1]).toEqual([
      AuthSessionEventType.LOGIN,
      user.id,
      user.id,
      payload.sid,
      sessionInput.createdAt,
    ]);
    expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);
    expect(mockTransactionManager.query.mock.calls[0]?.[0]).toContain(
      'FROM "users" WHERE "id" = $1::uuid FOR UPDATE',
    );
    expect(mockTransactionManager.getRepository).toHaveBeenCalledWith(AuthSession);
    expect(mockSessionRepository.save).toHaveBeenCalledTimes(1);
    expect(mockTransactionManager.query).toHaveBeenCalledTimes(2);
    expect(String(auditInsert?.[0])).not.toContain('RETURNING');
    expect(JSON.stringify(sessionInput)).not.toContain('Some raw User-Agent');
    expect(JSON.stringify(sessionInput)).not.toContain(DUMMY_BCRYPT_HASH);
  });

  it('does not return a token if session persistence fails', async () => {
    const user = {
      id: '11111111-1111-4111-8111-111111111111',
      phone: '+998901234567',
      passwordHash: DUMMY_BCRYPT_HASH,
      isActive: true,
    };
    mockUsersService.findByPhoneWithPassword.mockResolvedValue(user);
    compareMock.mockResolvedValue(true);
    const persistenceError = new Error('Session persistence failed');
    mockSessionRepository.save.mockRejectedValueOnce(persistenceError);

    await expect(service.login(user.phone, 'valid-password')).rejects.toBe(
      persistenceError,
    );
    expect(mockJwtService.signAsync).toHaveBeenCalledTimes(1);
    expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);
    expect(mockTransactionManager.query).toHaveBeenCalledTimes(1);
    expect(mockTransactionManager.query.mock.calls[0]?.[0]).toContain(
      'FROM "users" WHERE "id" = $1::uuid FOR UPDATE',
    );
  });

  it('does not return a token if the login audit event cannot be persisted', async () => {
    const user = {
      id: '11111111-1111-4111-8111-111111111111',
      phone: '+998901234567',
      passwordHash: DUMMY_BCRYPT_HASH,
      isActive: true,
    };
    mockUsersService.findByPhoneWithPassword.mockResolvedValue(user);
    compareMock.mockResolvedValue(true);
    const auditError = new Error('Audit persistence failed');
    mockTransactionManager.query.mockResolvedValueOnce(undefined);
    mockTransactionManager.query.mockRejectedValueOnce(auditError);

    await expect(service.login(user.phone, 'valid-password')).rejects.toBe(
      auditError,
    );
    expect(mockSessionRepository.save).toHaveBeenCalledTimes(1);
    expect(mockTransactionManager.query).toHaveBeenCalledTimes(2);
    expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    { userAgent: undefined },
    { userAgent: '\r\n\u0000invalid-user-agent' },
  ])('uses the safe fallback device label', async ({ userAgent }) => {
    const user = {
      id: '11111111-1111-4111-8111-111111111111',
      phone: '+998901234567',
      passwordHash: DUMMY_BCRYPT_HASH,
      isActive: true,
    };
    mockUsersService.findByPhoneWithPassword.mockResolvedValue(user);
    compareMock.mockResolvedValue(true);

    await service.login(user.phone, 'valid-password', userAgent);

    expect(mockSessionRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ deviceName: "Noma'lum qurilma" }),
    );
  });
});
