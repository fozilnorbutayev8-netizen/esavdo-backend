import { ConflictException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { Role } from '../roles/role.entity.js';
import { RolesService } from '../roles/roles.service.js';
import { User } from './user.entity.js';
import { UsersService } from './users.service.js';

describe('UsersService role initialization', () => {
  let savedUsers: User[];
  let saveUser: ReturnType<typeof vi.fn>;
  let rolesService: { findRoleByKey: ReturnType<typeof vi.fn> };
  let service: UsersService;

  beforeEach(() => {
    savedUsers = [];
    saveUser = vi.fn(async (user: User) => {
      savedUsers.push(user);
      return user;
    });
    const repository = {
      findOne: vi.fn(async ({ where }: { where: { phone: string } }) =>
        savedUsers.find((user) => user.phone === where.phone) ?? null,
      ),
      create: vi.fn((values: Partial<User>) => values as User),
      save: saveUser,
    };
    rolesService = {
      findRoleByKey: vi.fn().mockResolvedValue({
        id: 'role-buyer',
        key: 'buyer',
      } as Role),
    };
    service = new UsersService(
      repository as unknown as Repository<User>,
      rolesService as unknown as RolesService,
    );
  });

  it('creates new accounts inactive with the buyer role', async () => {
    const user = await service.create({ phone: '+998901234567' });

    expect(user.isActive).toBe(false);
    expect(user.roles.map((role) => role.key)).toEqual(['buyer']);
    expect(rolesService.findRoleByKey).toHaveBeenCalledWith('buyer');
  });

  it('does not create or change an account with a duplicate phone', async () => {
    savedUsers.push({
      id: 'existing-user',
      phone: '+998901234567',
      isActive: true,
    } as User);

    await expect(
      service.create({ phone: '+998901234567' }),
    ).rejects.toThrow(ConflictException);
    expect(rolesService.findRoleByKey).not.toHaveBeenCalled();
    expect(savedUsers).toHaveLength(1);
  });

  it('maps a concurrent phone unique-index violation to the duplicate-phone conflict', async () => {
    saveUser.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), {
      driverError: { code: '23505', constraint: 'IDX_a000cca60bcf04454e72769949' },
    }));

    await expect(service.create({ phone: '+998901234567' })).rejects.toThrow(
      ConflictException,
    );
  });

  it('does not translate unrelated database unique violations', async () => {
    saveUser.mockRejectedValueOnce(Object.assign(new Error('unrelated unique key'), {
      driverError: { code: '23505', constraint: 'some_other_unique_index' },
    }));

    await expect(service.create({ phone: '+998901234567' })).rejects.toThrow(
      'unrelated unique key',
    );
  });
});
