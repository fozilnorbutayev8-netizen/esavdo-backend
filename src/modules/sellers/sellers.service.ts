import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { User } from '../users/user.entity.js';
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
  ) {}

  async applyForProfile(
    userId: string,
    dto: ApplySellerProfileDto,
  ): Promise<SellerProfileResponseDto> {
    const existing = await this.sellerProfilesRepository.findOne({
      where: { user: { id: userId } },
    });

    if (existing && existing.approvalStatus !== SellerApprovalStatus.REJECTED) {
      throw new ConflictException('Seller profili allaqachon mavjud');
    }

    if (existing) {
      const result = await this.sellerProfilesRepository.update(
        {
          id: existing.id,
          approvalStatus: SellerApprovalStatus.REJECTED,
        },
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

      const resubmitted = await this.sellerProfilesRepository.findOne({
        where: { user: { id: userId } },
      });
      if (!resubmitted) throw new NotFoundException('Seller profili topilmadi');
      return SellerProfileResponseDto.from(resubmitted);
    }

    const profile = this.sellerProfilesRepository.create({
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
    });

    try {
      const saved = await this.sellerProfilesRepository.save(profile);
      return SellerProfileResponseDto.from(saved);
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
