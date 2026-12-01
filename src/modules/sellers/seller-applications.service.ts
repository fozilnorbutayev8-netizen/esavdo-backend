import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Role } from '../roles/role.entity.js';
import {
  AdminSellerApplicationDto,
  ListSellerApplicationsQueryDto,
  PaginatedSellerApplicationsDto,
} from './dto/admin-seller-applications.dto.js';
import {
  SellerAccountStatus,
  SellerApprovalStatus,
  SellerProfile,
} from './seller-profile.entity.js';

@Injectable()
export class SellerApplicationsService {
  constructor(private readonly dataSource: DataSource) {}

  async list(
    query: ListSellerApplicationsQueryDto,
  ): Promise<PaginatedSellerApplicationsDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const builder = this.dataSource
      .getRepository(SellerProfile)
      .createQueryBuilder('profile')
      .leftJoinAndSelect('profile.user', 'user');

    if (query.status) {
      builder.andWhere('profile.approvalStatus = :status', {
        status: query.status,
      });
    }

    const [profiles, total] = await builder
      .orderBy('profile.createdAt', 'DESC')
      .addOrderBy('profile.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      data: profiles.map((profile) => AdminSellerApplicationDto.from(profile)),
      page,
      limit,
      total,
    };
  }

  async getById(id: string): Promise<AdminSellerApplicationDto> {
    const profile = await this.dataSource
      .getRepository(SellerProfile)
      .createQueryBuilder('profile')
      .leftJoinAndSelect('profile.user', 'user')
      .where('profile.id = :id', { id })
      .getOne();

    if (!profile) throw new NotFoundException('Seller arizasi topilmadi');
    return AdminSellerApplicationDto.from(profile);
  }

  async approve(
    id: string,
    adminUserId: string,
  ): Promise<AdminSellerApplicationDto> {
    return this.dataSource.transaction(async (manager) => {
      const profile = await manager
        .getRepository(SellerProfile)
        .createQueryBuilder('profile')
        .leftJoinAndSelect('profile.user', 'user')
        .setLock('pessimistic_write', undefined, ['profile'])
        .where('profile.id = :id', { id })
        .getOne();

      if (!profile) throw new NotFoundException('Seller arizasi topilmadi');
      this.assertPending(profile);
      if (
        profile.sellerStatus !== SellerAccountStatus.ACTIVE ||
        profile.archivedAt !== null
      ) {
        throw new ConflictException(
          'Bloklangan yoki arxivlangan profil tasdiqlanmaydi',
        );
      }

      const sellerRole = await manager
        .getRepository(Role)
        .findOne({ where: { key: 'seller' } });
      if (!sellerRole) throw new NotFoundException('Seller roli topilmadi');

      profile.approvalStatus = SellerApprovalStatus.APPROVED;
      profile.reviewedAt = new Date();
      profile.reviewedByUserId = adminUserId;
      profile.rejectionReason = null;
      const saved = await manager.getRepository(SellerProfile).save(profile);

      await manager.query(
        `INSERT INTO "user_roles" ("user_id", "role_id")
         VALUES ($1, $2)
         ON CONFLICT ("user_id", "role_id") DO NOTHING`,
        [profile.user.id, sellerRole.id],
      );

      return AdminSellerApplicationDto.from(saved);
    });
  }

  async reject(
    id: string,
    adminUserId: string,
    reason: string,
  ): Promise<AdminSellerApplicationDto> {
    return this.dataSource.transaction(async (manager) => {
      const profile = await manager
        .getRepository(SellerProfile)
        .createQueryBuilder('profile')
        .leftJoinAndSelect('profile.user', 'user')
        .setLock('pessimistic_write', undefined, ['profile'])
        .where('profile.id = :id', { id })
        .getOne();

      if (!profile) throw new NotFoundException('Seller arizasi topilmadi');
      this.assertPending(profile);

      profile.approvalStatus = SellerApprovalStatus.REJECTED;
      profile.reviewedAt = new Date();
      profile.reviewedByUserId = adminUserId;
      profile.rejectionReason = reason;
      const saved = await manager.getRepository(SellerProfile).save(profile);
      return AdminSellerApplicationDto.from(saved);
    });
  }

  private assertPending(profile: SellerProfile): void {
    if (profile.approvalStatus !== SellerApprovalStatus.PENDING) {
      throw new ConflictException('Faqat pending arizani ko‘rib chiqish mumkin');
    }
  }
}
