import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { User } from '../../users/user.entity.js';
import {
  SellerAccountStatus,
  SellerProfile,
  SellerApprovalStatus,
} from '../seller-profile.entity.js';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class ListSellerApplicationsQueryDto {
  @IsOptional()
  @IsEnum(SellerApprovalStatus)
  status?: SellerApprovalStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class RejectSellerApplicationDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason: string;
}

export class SellerApplicationApplicantDto {
  id: string;
  phone: string;
  email: string | null;
  fullName: string | null;

  static from(user: User): SellerApplicationApplicantDto {
    return Object.assign(new SellerApplicationApplicantDto(), {
      id: user.id,
      phone: user.phone,
      email: user.email,
      fullName: user.fullName,
    });
  }
}

export class AdminSellerApplicationDto {
  id: string;
  applicant: SellerApplicationApplicantDto;
  businessName: string;
  businessDescription: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  approvalStatus: SellerApprovalStatus;
  sellerStatus: SellerAccountStatus;
  reviewedAt: Date | null;
  reviewedByUserId: string | null;
  rejectionReason: string | null;
  createdAt: Date;
  updatedAt: Date;

  static from(profile: SellerProfile): AdminSellerApplicationDto {
    return Object.assign(new AdminSellerApplicationDto(), {
      id: profile.id,
      applicant: SellerApplicationApplicantDto.from(profile.user),
      businessName: profile.businessName,
      businessDescription: profile.businessDescription,
      contactPhone: profile.contactPhone,
      contactEmail: profile.contactEmail,
      approvalStatus: profile.approvalStatus,
      sellerStatus: profile.sellerStatus,
      reviewedAt: profile.reviewedAt,
      reviewedByUserId: profile.reviewedByUserId,
      rejectionReason: profile.rejectionReason,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
    });
  }
}

export interface PaginatedSellerApplicationsDto {
  data: AdminSellerApplicationDto[];
  page: number;
  limit: number;
  total: number;
}
