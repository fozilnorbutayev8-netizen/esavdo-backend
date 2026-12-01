import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import { Permission } from './permission.entity.js';
import { Role } from './role.entity.js';
import { RolesService } from './roles.service.js';
import { User } from '../users/user.entity.js';

describe('RolesService', () => {
  let users: User[];
  let roles: Role[];
  let permissions: Permission[];
  let usersRepository: {
    findOne: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    createQueryBuilder: ReturnType<typeof vi.fn>;
  };
  let rolesRepository: { findOne: ReturnType<typeof vi.fn> };
  let permissionsRepository: { findOne: ReturnType<typeof vi.fn> };
  let service: RolesService;

  beforeEach(() => {
    const buyer = { id: 'role-buyer', key: 'buyer' } as Role;
    const admin = { id: 'role-admin', key: 'admin' } as Role;
    const seller = { id: 'role-seller', key: 'seller' } as Role;
    const manage = {
      id: 'permission-manage',
      key: 'users.roles.manage',
    } as Permission;
    buyer.permissions = [];
    seller.permissions = [];
    admin.permissions = [manage];
    roles = [buyer, admin, seller];
    permissions = [manage];
    users = [
      { id: 'user-1', roles: [buyer] } as User,
      { id: 'admin-1', roles: [admin] } as User,
      { id: 'admin-2', roles: [admin] } as User,
    ];

    usersRepository = {
      findOne: vi.fn(async ({ where }: { where: { id: string } }) =>
        users.find((user) => user.id === where.id) ?? null,
      ),
      save: vi.fn(async (user: User) => user),
      createQueryBuilder: vi.fn(() => ({
        innerJoin: vi.fn().mockReturnThis(),
        getCount: vi.fn(async () =>
          users.filter((user) => user.roles?.some((role) => role.key === 'admin')).length,
        ),
      })),
    };
    rolesRepository = {
      findOne: vi.fn(async ({ where }: { where: { key: string } }) =>
        roles.find((role) => role.key === where.key) ?? null,
      ),
    };
    permissionsRepository = {
      findOne: vi.fn(async ({ where }: { where: { key: string } }) =>
        permissions.find((permission) => permission.key === where.key) ?? null,
      ),
    };
    service = new RolesService(
      rolesRepository as unknown as Repository<Role>,
      usersRepository as unknown as Repository<User>,
      permissionsRepository as unknown as Repository<Permission>,
    );
  });

  it('assigns an existing non-seller role and makes repeated assignment idempotent', async () => {
    await expect(service.assignRole('user-1', 'buyer')).resolves.toEqual({
      userId: 'user-1',
      role: 'buyer',
      assigned: false,
    });
    expect(usersRepository.save).not.toHaveBeenCalled();
  });

  it('does not grant seller role through the generic role endpoint', async () => {
    await expect(service.assignRole('user-1', 'seller')).rejects.toThrow(
      ConflictException,
    );
    expect(usersRepository.save).not.toHaveBeenCalled();
  });

  it('rejects assignment when the user or role does not exist', async () => {
    await expect(service.assignRole('missing', 'seller')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.assignRole('user-1', 'unknown')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('removes a role while preserving other roles', async () => {
    users[0].roles?.push(roles.find((role) => role.key === 'seller')!);

    await expect(service.removeRole('user-1', 'seller')).resolves.toEqual({
      userId: 'user-1',
      role: 'seller',
      removed: true,
    });
    expect(users[0].roles?.map((role) => role.key)).toEqual(['buyer']);
  });

  it('prevents removal of the last administrator', async () => {
    users.splice(2, 1);

    await expect(service.removeRole('admin-1', 'admin')).rejects.toThrow(
      ConflictException,
    );
    expect(usersRepository.save).not.toHaveBeenCalled();
  });

  it('reads current roles and permissions from the user relation', async () => {
    await expect(service.getRoleKeysForUser('admin-1')).resolves.toEqual([
      'admin',
    ]);
    await expect(
      service.userHasPermissions('admin-1', ['users.roles.manage']),
    ).resolves.toBe(true);
    await expect(
      service.userHasPermissions('user-1', ['users.roles.manage']),
    ).resolves.toBe(false);
  });
});
