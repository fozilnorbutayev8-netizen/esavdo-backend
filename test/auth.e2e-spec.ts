import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuthController } from '../src/modules/auth/auth.controller.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { LoginRateLimiter } from '../src/modules/auth/login-rate-limit/login-rate-limiter.service.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import { CurrentUserLoader } from '../src/modules/auth/current-user-loader.service.js';
import { OTP_CODE_GENERATOR, OtpService } from '../src/modules/otp/otp.service.js';
import {
  OTP_HASH_SECRET,
  OTP_STORE,
  type OtpStore,
  type OtpVerificationResult,
} from '../src/modules/otp/otp-store.js';
import { SMS_PROVIDER } from '../src/modules/otp/sms-provider.js';
import { MockSmsProvider } from '../src/modules/otp/mock-sms.provider.js';
import { OtpController } from '../src/modules/otp/otp.controller.js';
import { User } from '../src/modules/users/user.entity.js';
import { UsersController } from '../src/modules/users/users.controller.js';
import { UsersService } from '../src/modules/users/users.service.js';
import { RolesService } from '../src/modules/roles/roles.service.js';
import { RolesController } from '../src/modules/roles/roles.controller.js';
import { RolesGuard } from '../src/modules/roles/roles.guard.js';
import { PermissionsGuard } from '../src/modules/roles/permissions.guard.js';
import { Role } from '../src/modules/roles/role.entity.js';

const TEST_JWT_SECRET = 'isolated-e2e-secret-with-sufficient-entropy';
const TEST_OTP = 123456;
const TEST_PHONE = '+998901234567';
const TEST_PASSWORD = 'e2e-Secure-pass-42';
const TEST_OTP_HASH_SECRET = 'test-only-otp-hmac-key-with-enough-entropy';

class InMemoryOtpStore implements OtpStore {
  private readonly codes = new Map<
    string,
    { codeHash: string; expiresAt: number; attempts: number }
  >();
  private readonly cooldowns = new Map<string, number>();

  async issue(
    phone: string,
    codeHash: string,
    ttlSeconds: number,
    cooldownSeconds: number,
  ): Promise<boolean> {
    const now = Date.now();
    if ((this.cooldowns.get(phone) ?? 0) > now) return false;
    this.cooldowns.set(phone, now + cooldownSeconds * 1000);
    this.codes.set(phone, {
      codeHash,
      expiresAt: now + ttlSeconds * 1000,
      attempts: 0,
    });
    return true;
  }

  async verify(
    phone: string,
    codeHash: string,
    maxAttempts: number,
  ): Promise<OtpVerificationResult> {
    const entry = this.codes.get(phone);
    if (!entry || entry.expiresAt <= Date.now()) {
      this.codes.delete(phone);
      return { status: 'missing' };
    }
    if (entry.codeHash === codeHash) {
      this.codes.delete(phone);
      return { status: 'accepted' };
    }
    entry.attempts += 1;
    if (entry.attempts >= maxAttempts) {
      this.codes.delete(phone);
      return { status: 'locked' };
    }
    return {
      status: 'invalid',
      attemptsRemaining: maxAttempts - entry.attempts,
    };
  }

  async clear(phone: string): Promise<void> {
    this.codes.delete(phone);
  }
}

class InMemoryUsersRepository {
  readonly users: User[] = [];

  findOne(options: { where: Partial<User> }): Promise<User | null> {
    return Promise.resolve(
      this.users.find((user) =>
        Object.entries(options.where).every(
          ([key, value]) => user[key as keyof User] === value,
        ),
      ) ?? null,
    );
  }

  create(values: Partial<User>): User {
    const user = {
      id: randomUUID(),
      phone: values.phone ?? '',
      email: values.email ?? null,
      fullName: values.fullName ?? null,
      isActive: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...values,
    } as User;

    return user;
  }

  async save(user: User): Promise<User> {
    const index = this.users.findIndex((item) => item.id === user.id);
    if (index < 0) this.users.push(user);
    else this.users[index] = user;
    return user;
  }

  async update(id: string, values: Partial<User>): Promise<{ affected: number }> {
    const user = this.users.find((item) => item.id === id);
    if (!user) return { affected: 0 };
    Object.assign(user, values);
    return { affected: 1 };
  }

  createQueryBuilder(): InMemoryUserQueryBuilder {
    return new InMemoryUserQueryBuilder(this);
  }
}

class InMemoryUserQueryBuilder {
  private readonly parameters: Record<string, unknown> = {};
  private values: Partial<User> = {};
  private isUpdate = false;

  constructor(private readonly repository: InMemoryUsersRepository) {}

  addSelect(): this {
    return this;
  }

  where(_condition: string, parameters: Record<string, unknown>): this {
    Object.assign(this.parameters, parameters);
    return this;
  }

  andWhere(_condition: string, parameters: Record<string, unknown>): this {
    Object.assign(this.parameters, parameters);
    return this;
  }

  update(): this {
    this.isUpdate = true;
    return this;
  }

  set(values: Partial<User>): this {
    this.values = values;
    return this;
  }

  async getOne(): Promise<User | null> {
    return this.repository.users.find((user) => {
      if (this.parameters.phone !== undefined && user.phone !== this.parameters.phone) {
        return false;
      }
      if (
        this.parameters.tokenHash !== undefined &&
        user.passwordSetupTokenHash !== this.parameters.tokenHash
      ) {
        return false;
      }
      return true;
    }) ?? null;
  }

  async execute(): Promise<{ affected: number }> {
    if (!this.isUpdate) return { affected: 0 };
    const user = this.repository.users.find((item) => {
      if (this.parameters.id !== undefined && item.id !== this.parameters.id) {
        return false;
      }
      if (
        this.parameters.tokenHash !== undefined &&
        item.passwordSetupTokenHash !== this.parameters.tokenHash
      ) {
        return false;
      }
      if (
        this.parameters.now instanceof Date &&
        (!item.passwordSetupExpiresAt ||
          item.passwordSetupExpiresAt <= this.parameters.now)
      ) {
        return false;
      }
      return true;
    });

    if (!user) return { affected: 0 };
    Object.assign(user, this.values);
    return { affected: 1 };
  }
}

describe('Auth registration flow (e2e)', () => {
  let app: INestApplication<App>;
  let repository: InMemoryUsersRepository;

  beforeEach(async () => {
    repository = new InMemoryUsersRepository();
    const userRoles = (userId: string) =>
      repository.users.find((user) => user.id === userId)?.roles ?? [];
    const rolesService = {
      findRoleByKey: vi.fn().mockResolvedValue({
        id: 'test-buyer-role',
        key: 'buyer',
        name: 'Buyer',
        permissions: [],
      }),
      getRoleKeysForUser: vi.fn().mockImplementation(async (userId: string) =>
        userRoles(userId)
          .map((role) => role.key)
          .sort(),
      ),
      userHasAnyRole: vi.fn().mockImplementation(
        async (userId: string, requiredRoles: string[]) =>
          userRoles(userId).some((role) => requiredRoles.includes(role.key)),
      ),
      userHasPermissions: vi.fn().mockImplementation(
        async (userId: string, requiredPermissions: string[]) => {
          const hasAdmin = userRoles(userId).some(
            (role) => role.key === 'admin',
          );
          return (
            hasAdmin &&
            requiredPermissions.every(
              (permission) => permission === 'users.roles.manage',
            )
          );
        },
      ),
      assignRole: vi.fn().mockImplementation(
        async (userId: string, roleKey: string) => {
          const user = repository.users.find((item) => item.id === userId);
          if (!user) throw new Error('missing test user');
          user.roles ??= [];
          const exists = user.roles.some((role) => role.key === roleKey);
          if (!exists) {
            user.roles.push({
              id: `test-${roleKey}-role`,
              key: roleKey,
              name: roleKey,
              description: null,
              createdAt: new Date(),
            } as Role);
          }
          return { userId, role: roleKey, assigned: !exists };
        },
      ),
      removeRole: vi.fn().mockImplementation(
        async (userId: string, roleKey: string) => {
          const user = repository.users.find((item) => item.id === userId);
          if (!user) throw new Error('missing test user');
          const oldCount = user.roles?.length ?? 0;
          user.roles = user.roles?.filter((role) => role.key !== roleKey) ?? [];
          return {
            userId,
            role: roleKey,
            removed: user.roles.length < oldCount,
          };
        },
      ),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [
        UsersController,
        OtpController,
        AuthController,
        RolesController,
      ],
      providers: [
        UsersService,
        OtpService,
        AuthService,
        {
          provide: LoginRateLimiter,
          useValue: {
            consumePhone: vi.fn().mockResolvedValue({
              allowed: true,
              retryAfterSeconds: 0,
            }),
          },
        },
        CurrentUserLoader,
        JwtAuthGuard,
        RolesGuard,
        PermissionsGuard,
        {
          provide: RolesService,
          useValue: rolesService,
        },
        {
          provide: OTP_STORE,
          useValue: new InMemoryOtpStore(),
        },
        {
          provide: OTP_HASH_SECRET,
          useValue: TEST_OTP_HASH_SECRET,
        },
        {
          provide: SMS_PROVIDER,
          useValue: new MockSmsProvider(),
        },
        {
          provide: getRepositoryToken(User),
          useValue: repository as unknown as Repository<User>,
        },
        {
          provide: OTP_CODE_GENERATOR,
          useValue: () => TEST_OTP,
        },
        {
          provide: JwtService,
          useValue: new JwtService({
            secret: TEST_JWT_SECRET,
            signOptions: { expiresIn: '1d' },
          }),
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('registers, verifies OTP, sets a one-time password, logs in, and authorizes a protected request', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const registration = await request(app.getHttpServer())
      .post('/users/register')
      .send({ phone: TEST_PHONE, fullName: 'E2E Buyer' })
      .expect(201);

    expect(registration.body.isActive).toBe(false);
    expect(registration.body).not.toHaveProperty('passwordHash');
    expect(registration.body).not.toHaveProperty('passwordSetupTokenHash');

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: TEST_PHONE, password: TEST_PASSWORD })
      .expect(401);

    await request(app.getHttpServer())
      .post('/otp/send')
      .send({ phone: TEST_PHONE })
      .expect(201);

    await request(app.getHttpServer())
      .post('/otp/verify')
      .send({ phone: TEST_PHONE, code: '000000' })
      .expect(400);

    const verification = await request(app.getHttpServer())
      .post('/otp/verify')
      .send({ phone: TEST_PHONE, code: String(TEST_OTP) })
      .expect(201);

    const setupToken = verification.body.passwordSetupToken as string;
    expect(setupToken).toMatch(/^[a-f0-9]{64}$/);
    expect(verification.body.expiresIn).toBe(600);

    await request(app.getHttpServer())
      .post('/auth/set-password')
      .send({ token: '0'.repeat(64), password: TEST_PASSWORD })
      .expect(400);

    await request(app.getHttpServer())
      .post('/auth/set-password')
      .send({ token: setupToken, password: TEST_PASSWORD })
      .expect(200);

    const storedUser = repository.users[0];
    expect(storedUser.isActive).toBe(true);
    expect(storedUser.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(storedUser.passwordSetupTokenHash).toBeNull();
    expect(storedUser.passwordSetupExpiresAt).toBeNull();

    await request(app.getHttpServer())
      .post('/auth/set-password')
      .send({ token: setupToken, password: TEST_PASSWORD })
      .expect(400);

    await request(app.getHttpServer())
      .post('/otp/send')
      .send({ phone: TEST_PHONE })
      .expect(201)
      .expect({
        success: true,
        message: 'Agar raqam OTP olishga mos bo‘lsa, kod yuboriladi',
      });

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: TEST_PHONE, password: 'wrong-password' })
      .expect(401);

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: TEST_PHONE, password: TEST_PASSWORD })
      .expect(200);

    const accessToken = login.body.access_token as string;
    expect(accessToken).toBeTruthy();

    const jwtService = new JwtService({ secret: TEST_JWT_SECRET });
    await expect(jwtService.verifyAsync(accessToken)).resolves.toMatchObject({
      sub: storedUser.id,
      phone: TEST_PHONE,
    });

    await request(app.getHttpServer()).get('/auth/me').expect(401);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', 'Bearer malformed-token')
      .expect(401);

    const profile = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(profile.body).toEqual({
      id: storedUser.id,
      phone: TEST_PHONE,
      email: null,
      fullName: 'E2E Buyer',
      isActive: true,
      roles: ['buyer'],
    });
    expect(profile.body).not.toHaveProperty('passwordHash');
    expect(profile.body).not.toHaveProperty('passwordSetupTokenHash');

    await request(app.getHttpServer())
      .post(`/roles/users/${storedUser.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ roleKey: 'seller' })
      .expect(403);

    storedUser.roles.push({
      id: 'test-admin-role',
      key: 'admin',
      name: 'Administrator',
      description: null,
      createdAt: new Date(),
    } as Role);

    const assigned = await request(app.getHttpServer())
      .post(`/roles/users/${storedUser.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ roleKey: 'seller' })
      .expect(200);
    expect(assigned.body).toEqual({
      userId: storedUser.id,
      role: 'seller',
      assigned: true,
    });

    const updatedProfile = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(updatedProfile.body.roles).toEqual(['admin', 'buyer', 'seller']);

    await request(app.getHttpServer())
      .delete(`/roles/users/${storedUser.id}/seller`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200)
      .expect({ userId: storedUser.id, role: 'seller', removed: true });
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('rejects a previously issued token after the user becomes inactive', async () => {
    const registration = await request(app.getHttpServer())
      .post('/users/register')
      .send({ phone: TEST_PHONE, fullName: 'Inactive Buyer' })
      .expect(201);

    expect(registration.body.isActive).toBe(false);

    await request(app.getHttpServer())
      .post('/otp/send')
      .send({ phone: TEST_PHONE })
      .expect(201);

    const verification = await request(app.getHttpServer())
      .post('/otp/verify')
      .send({ phone: TEST_PHONE, code: String(TEST_OTP) })
      .expect(201);

    await request(app.getHttpServer())
      .post('/auth/set-password')
      .send({ token: verification.body.passwordSetupToken, password: TEST_PASSWORD })
      .expect(200);

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: TEST_PHONE, password: TEST_PASSWORD })
      .expect(200);

    repository.users[0].isActive = false;

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${login.body.access_token}`)
      .expect(401);
  });

  it('rejects invalid registration, duplicate phone, unregistered OTP, and malformed OTP', async () => {
    await request(app.getHttpServer())
      .post('/users/register')
      .send({ phone: 'not-a-phone' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/otp/send')
      .send({ phone: TEST_PHONE })
      .expect(201)
      .expect({
        success: true,
        message: 'Agar raqam OTP olishga mos bo‘lsa, kod yuboriladi',
      });

    await request(app.getHttpServer())
      .post('/users/register')
      .send({ phone: TEST_PHONE })
      .expect(201);

    await request(app.getHttpServer())
      .post('/users/register')
      .send({ phone: TEST_PHONE })
      .expect(409);

    await request(app.getHttpServer())
      .post('/otp/verify')
      .send({ phone: TEST_PHONE, code: '12' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/otp/verify')
      .send({ phone: TEST_PHONE, code: String(TEST_OTP) })
      .expect(400);
  });
});
