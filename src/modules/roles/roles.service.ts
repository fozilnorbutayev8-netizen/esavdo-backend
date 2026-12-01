import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Permission } from './permission.entity.js';
import { Role } from './role.entity.js';
import { User } from '../users/user.entity.js';

@Injectable()
export class RolesService {
  constructor(
    @InjectRepository(Role)
    private readonly rolesRepository: Repository<Role>,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(Permission)
    private readonly permissionsRepository: Repository<Permission>,
  ) {}

  async findRoleByKey(key: string): Promise<Role> {
    const role = await this.rolesRepository.findOne({ where: { key } });
    if (!role) throw new NotFoundException('Rol topilmadi');
    return role;
  }

  async getRoleKeysForUser(userId: string): Promise<string[]> {
    const user = await this.usersRepository.findOne({
      where: { id: userId },
      relations: { roles: true },
    });
    return user?.roles?.map((role) => role.key).sort() ?? [];
  }

  async getPermissionKeysForUser(userId: string): Promise<string[]> {
    const user = await this.usersRepository.findOne({
      where: { id: userId },
      relations: { roles: { permissions: true } },
    });
    return [
      ...new Set(
        user?.roles?.flatMap((role) =>
          role.permissions?.map((permission) => permission.key) ?? [],
        ) ?? [],
      ),
    ];
  }

  async assignRole(userId: string, roleKey: string) {
    const user = await this.usersRepository.findOne({
      where: { id: userId },
      relations: { roles: true },
    });
    if (!user) throw new NotFoundException('Foydalanuvchi topilmadi');

    const role = await this.findRoleByKey(roleKey);
    if (role.key === 'seller') {
      throw new ConflictException(
        'Seller roli faqat ariza tasdiqlash jarayonida beriladi',
      );
    }
    user.roles ??= [];
    if (user.roles.some((currentRole) => currentRole.id === role.id)) {
      return { userId, role: role.key, assigned: false };
    }

    user.roles.push(role);
    await this.usersRepository.save(user);
    return { userId, role: role.key, assigned: true };
  }

  async removeRole(userId: string, roleKey: string) {
    const user = await this.usersRepository.findOne({
      where: { id: userId },
      relations: { roles: true },
    });
    if (!user) throw new NotFoundException('Foydalanuvchi topilmadi');

    const role = await this.findRoleByKey(roleKey);
    const existingRole = user.roles?.find(
      (currentRole) => currentRole.id === role.id,
    );
    if (!existingRole) return { userId, role: role.key, removed: false };

    if (role.key === 'admin') {
      const adminCount = await this.usersRepository
        .createQueryBuilder('user')
        .innerJoin('user.roles', 'role', 'role.key = :roleKey', {
          roleKey: 'admin',
        })
        .getCount();
      if (adminCount <= 1) {
        throw new ConflictException(
          'Oxirgi administrator rolini olib tashlab bo‘lmaydi',
        );
      }
    }

    user.roles = user.roles.filter(
      (currentRole) => currentRole.id !== role.id,
    );
    await this.usersRepository.save(user);
    return { userId, role: role.key, removed: true };
  }

  async userHasAnyRole(
    userId: string,
    requiredRoles: string[],
  ): Promise<boolean> {
    const roles = await this.getRoleKeysForUser(userId);
    return requiredRoles.some((role) => roles.includes(role));
  }

  async userHasPermissions(
    userId: string,
    requiredPermissions: string[],
  ): Promise<boolean> {
    const permissions = await this.getPermissionKeysForUser(userId);
    return requiredPermissions.every((permission) =>
      permissions.includes(permission),
    );
  }

  async findPermissionByKey(key: string): Promise<Permission> {
    const permission = await this.permissionsRepository.findOne({
      where: { key },
    });
    if (!permission) throw new NotFoundException('Ruxsat topilmadi');
    return permission;
  }
}
