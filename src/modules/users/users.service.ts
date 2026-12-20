





import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes, createHash } from 'crypto';
import * as bcrypt from 'bcrypt';

import { User } from './user.entity.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { RolesService } from '../roles/roles.service.js';

const USER_PHONE_UNIQUE_INDEX = 'IDX_a000cca60bcf04454e72769949';

function isPhoneUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('driverError' in error)) return false;
  const driverError = error.driverError;
  if (!driverError || typeof driverError !== 'object') return false;
  return 'code' in driverError && driverError.code === '23505' &&
    'constraint' in driverError && driverError.constraint === USER_PHONE_UNIQUE_INDEX;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly rolesService: RolesService,
  ) {}

  async findById(id: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { id } });
  }

  async findByPhone(phone: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { phone } });
  }

  async findByPhoneWithPassword(phone: string): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.phone = :phone', { phone })
      .getOne();
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email })
      .getOne();
  }

  async findAll(): Promise<User[]> {
    return this.usersRepository.find();
  }

  async create(createUserDto: CreateUserDto): Promise<User> {
    const existingUser = await this.findByPhone(createUserDto.phone);

    if (existingUser) {
      throw new ConflictException(
        'Bu telefon raqami allaqachon ro‘yxatdan o‘tgan',
      );
    }

    const buyerRole = await this.rolesService.findRoleByKey('buyer');
    const user = this.usersRepository.create({
      phone: createUserDto.phone,
      email: createUserDto.email ?? null,
      fullName: createUserDto.fullName ?? null,
      isActive: false,
      roles: [buyerRole],
    });

    try {
      return await this.usersRepository.save(user);
    } catch (error) {
      if (isPhoneUniqueViolation(error)) {
        throw new ConflictException(
          'Bu telefon raqami allaqachon ro‘yxatdan o‘tgan',
        );
      }
      throw error;
    }
  }

  async issuePasswordSetupToken(phone: string): Promise<string> {
    const user = await this.findByPhone(phone);

    if (!user) {
      throw new NotFoundException(
        'Bu telefon raqami bilan foydalanuvchi topilmadi',
      );
    }

    if (user.isActive) {
      throw new ConflictException(
        'Bu akkaunt allaqachon faollashtirilgan',
      );
    }

    const token = randomBytes(32).toString('hex');

    const tokenHash = createHash('sha256')
      .update(token)
      .digest('hex');

    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await this.usersRepository.update(user.id, {
      passwordSetupTokenHash: tokenHash,
      passwordSetupExpiresAt: expiresAt,
    });

    return token;
  }

  async setPassword(token: string, password: string): Promise<void> {
    const tokenHash = createHash('sha256')
      .update(token)
      .digest('hex');

    const user = await this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordSetupTokenHash')
      .addSelect('user.passwordSetupExpiresAt')
      .where('user.passwordSetupTokenHash = :tokenHash', {
        tokenHash,
      })
      .getOne();

    if (!user) {
      throw new BadRequestException(
        'Token noto‘g‘ri yoki allaqachon ishlatilgan',
      );
    }

    if (
      !user.passwordSetupExpiresAt ||
      user.passwordSetupExpiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException(
        'Token muddati tugagan. OTP kodni qayta tasdiqlang',
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);

    // Tokenni faqat bir marta ishlatish uchun atomik yangilash
    const result = await this.usersRepository
      .createQueryBuilder()
      .update(User)
      .set({
        passwordHash,
        isActive: true,
        passwordSetupTokenHash: null,
        passwordSetupExpiresAt: null,
      })
      .where('id = :id', { id: user.id })
      .andWhere('passwordSetupTokenHash = :tokenHash', {
        tokenHash,
      })
      .andWhere('passwordSetupExpiresAt > :now', {
        now: new Date(),
      })
      .execute();

    if (result.affected !== 1) {
      throw new BadRequestException(
        'Token yaroqsiz yoki allaqachon ishlatilgan',
      );
    }
  }
}
