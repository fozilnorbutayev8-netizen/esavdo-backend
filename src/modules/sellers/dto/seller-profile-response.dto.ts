import {
  SellerAccountStatus,
  SellerApprovalStatus,
  SellerProfile,
} from '../seller-profile.entity.js';

export class SellerProfileResponseDto {
  id: string;
  businessName: string;
  businessDescription: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  approvalStatus: SellerApprovalStatus;
  reviewedAt: Date | null;
  rejectionReason: string | null;
  sellerStatus: SellerAccountStatus;
  createdAt: Date;
  updatedAt: Date;

  static from(profile: SellerProfile): SellerProfileResponseDto {
    return Object.assign(new SellerProfileResponseDto(), {
      id: profile.id,
      businessName: profile.businessName,
      businessDescription: profile.businessDescription,
      contactPhone: profile.contactPhone,
      contactEmail: profile.contactEmail,
      approvalStatus: profile.approvalStatus,
      reviewedAt: profile.reviewedAt,
      rejectionReason: profile.rejectionReason,
      sellerStatus: profile.sellerStatus,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
    });
  }
}
