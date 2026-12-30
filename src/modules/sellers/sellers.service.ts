import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { User } from '../users/user.entity.js';
import { Warehouse } from '../inventory/warehouse.entity.js';
import { ApplySellerProfileDto } from './dto/apply-seller-profile.dto.js';
import { SellerProfileResponseDto } from './dto/seller-profile-response.dto.js';
import {
  SellerAccountStatus,
  SellerApprovalStatus,
  SellerProfile,
} from './seller-profile.entity.js';

const SELLER_USER_UNIQUE_CONSTRAINT = 'UQ_seller_profiles_user_id';

@Injectable()
export class SellersService {
  constructor(
    @InjectRepository(SellerProfile)
    private readonly sellerProfilesRepository: Repository<SellerProfile>,
    private readonly dataSource: DataSource,
  ) {}

  async applyForProfile(
    userId: string,
    dto: ApplySellerProfileDto,
  ): Promise<SellerProfileResponseDto> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        // Reapplication must serialize on SellerProfile before touching its
        // Warehouse, matching the global SellerProfile → Warehouse order.
        const locked = await manager.query(
          'SELECT "id" FROM "seller_profiles" WHERE "user_id"=$1 FOR UPDATE',
          [userId],
        ) as Array<{ id: string }>;
        const profileRepository = manager.getRepository(SellerProfile);

        if (locked[0]) {
          const existing = await profileRepository.findOneBy({ id: locked[0].id });
          if (!existing) throw new NotFoundException('Seller profili topilmadi');
          if (existing.approvalStatus !== SellerApprovalStatus.REJECTED) {
            throw new ConflictException('Seller profili allaqachon mavjud');
          }

          const inactivePrimaries = await manager.query(
            `SELECT "id" FROM "warehouses"
             WHERE "seller_id"=$1 AND "is_primary"=true AND "is_active"=false
             ORDER BY "id" FOR UPDATE`,
            [existing.id],
          ) as Array<{ id: string }>;
          if (inactivePrimaries.length !== 1) {
            throw new ConflictException(
              'Qayta ariza uchun yagona inactive primary Warehouse topilmadi',
            );
          }

          const result = await profileRepository.update(
            { id: existing.id, approvalStatus: SellerApprovalStatus.REJECTED },
            {
              businessName: dto.businessName,
              businessDescription: dto.businessDescription ?? null,
              contactPhone: dto.contactPhone ?? null,
              contactEmail: dto.contactEmail ?? null,
              approvalStatus: SellerApprovalStatus.PENDING,
              reviewedAt: null,
              reviewedByUserId: null,
              rejectionReason: null,
            },
          );
          if (result.affected !== 1) {
            throw new ConflictException(
              'Seller arizasi parallel o‘zgardi; qayta urinib ko‘ring',
            );
          }

          const warehouseRepository = manager.getRepository(Warehouse);
          await warehouseRepository.update(inactivePrimaries[0].id, {
            name: dto.warehouse.name.trim(),
            address: dto.warehouse.address.trim(),
            latitude: String(dto.warehouse.latitude),
            longitude: String(dto.warehouse.longitude),
          });
          const resubmitted = await profileRepository.findOneBy({ id: existing.id });
          if (!resubmitted) throw new NotFoundException('Seller profili topilmadi');
          return SellerProfileResponseDto.from(resubmitted);
        }

        const profile = profileRepository.create({
          user: { id: userId } as User,
          businessName: dto.businessName,
          businessDescription: dto.businessDescription ?? null,
          contactPhone: dto.contactPhone ?? null,
          contactEmail: dto.contactEmail ?? null,
          approvalStatus: SellerApprovalStatus.PENDING,
          reviewedAt: null,
          reviewedByUserId: null,
          rejectionReason: null,
          sellerStatus: SellerAccountStatus.ACTIVE,
          blockedAt: null,
          blockedByUserId: null,
          blockReason: null,
          productLimit: 0,
          productLimitUnlimited: false,
          variantLimit: 0,
          variantLimitUnlimited: false,
          archivedAt: null,
          inventoryCutoverCompleted: false,
        });
        const saved = await profileRepository.save(profile);
        const warehouseRepository = manager.getRepository(Warehouse);
        await warehouseRepository.save(warehouseRepository.create({
          seller: saved,
          name: dto.warehouse.name.trim(),
          address: dto.warehouse.address.trim(),
          latitude: String(dto.warehouse.latitude),
          longitude: String(dto.warehouse.longitude),
          isPrimary: true,
          isActive: false,
        }));
        return SellerProfileResponseDto.from(saved);
      });
    } catch (error) {
      if (this.isSellerUserUniqueViolation(error)) {
        throw new ConflictException('Seller profili allaqachon mavjud');
      }
      throw error;
    }
  }

  async getMyProfile(userId: string): Promise<SellerProfileResponseDto> {
    const profile = await this.sellerProfilesRepository.findOne({
      where: { user: { id: userId } },
    });
    if (!profile) {
      throw new NotFoundException('Seller profili topilmadi');
    }
    return SellerProfileResponseDto.from(profile);
  }

  async hasApprovedActiveProfile(userId: string): Promise<boolean> {
    const profile = await this.sellerProfilesRepository.findOne({
      where: { user: { id: userId } },
    });
    return (
      profile?.approvalStatus === SellerApprovalStatus.APPROVED &&
      profile.sellerStatus === SellerAccountStatus.ACTIVE &&
      profile.archivedAt === null
    );
  }

  private isSellerUserUniqueViolation(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) return false;

    const driverError = error.driverError as {
      code?: string;
      constraint?: string;
    };
    return (
      driverError.code === '23505' &&
      driverError.constraint === SELLER_USER_UNIQUE_CONSTRAINT
    );
  }
}
