import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { ApplySellerProfileDto } from './dto/apply-seller-profile.dto.js';
import { SellerProfileResponseDto } from './dto/seller-profile-response.dto.js';
import { SellersService } from './sellers.service.js';

@Controller('sellers/profile')
@UseGuards(JwtAuthGuard)
export class SellersController {
  constructor(private readonly sellersService: SellersService) {}

  @Post('apply')
  @HttpCode(HttpStatus.CREATED)
  apply(
    @Req() request: AuthenticatedRequest,
    @Body() dto: ApplySellerProfileDto,
  ): Promise<SellerProfileResponseDto> {
    return this.sellersService.applyForProfile(request.user.sub, dto);
  }

  @Get('me')
  getMyProfile(
    @Req() request: AuthenticatedRequest,
  ): Promise<SellerProfileResponseDto> {
    return this.sellersService.getMyProfile(request.user.sub);
  }
}
