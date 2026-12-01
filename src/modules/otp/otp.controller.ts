




import {
  Controller,
  Post,
  Body,
  BadRequestException,
} from '@nestjs/common';

import { OtpService } from './otp.service.js';
import { UsersService } from '../users/users.service.js';
import { SendOtpDto } from './dto/send-otp.dto.js';
import { VerifyOtpDto } from './dto/verify-otp.dto.js';

@Controller('otp')
export class OtpController {
  constructor(
    private readonly otpService: OtpService,
    private readonly usersService: UsersService,
  ) {}

  // Telefon raqamiga OTP yuborish
  @Post('send')
  async sendOtp(@Body() body: SendOtpDto) {
    const user = await this.usersService.findByPhone(
      body.phone,
    );

    if (user && !user.isActive) {
      try {
        await this.otpService.generateOtp(body.phone);
      } catch (error) {
        // Cooldown state is account-specific; keep the public response uniform.
        if (!(error instanceof BadRequestException)) throw error;
      }
    }

    return {
      success: true,
      message:
        'Agar raqam OTP olishga mos bo‘lsa, kod yuboriladi',
    };
  }

  // OTP kodini tekshirish
  @Post('verify')
  async verifyOtp(@Body() body: VerifyOtpDto) {
    await this.otpService.verifyOtp(
      body.phone,
      body.code,
    );

    const passwordSetupToken =
      await this.usersService.issuePasswordSetupToken(
        body.phone,
      );

    return {
      success: true,
      message:
        'Telefon raqami tasdiqlandi. Endi parol o‘rnating.',
      passwordSetupToken,
      expiresIn: 600,
    };
  }
}
