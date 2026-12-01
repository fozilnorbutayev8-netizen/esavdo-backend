
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';

import { OtpController } from './otp.controller.js';
import { OtpService } from './otp.service.js';
import { UsersService } from '../users/users.service.js';

describe('OtpController', () => {
  let controller: OtpController;

  const mockOtpService = {
    generateOtp: vi.fn(),
    verifyOtp: vi.fn(),
  };

  const mockUsersService = {
    findByPhone: vi.fn(),
    issuePasswordSetupToken: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OtpController],
      providers: [
        {
          provide: OtpService,
          useValue: mockOtpService,
        },
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
      ],
    }).compile();

    controller = module.get<OtpController>(OtpController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('returns a generic response for an unregistered phone', async () => {
    mockUsersService.findByPhone.mockResolvedValue(null);

    await expect(
      controller.sendOtp({ phone: '+998901234567' }),
    ).resolves.toEqual({
      success: true,
      message: 'Agar raqam OTP olishga mos bo‘lsa, kod yuboriladi',
    });

    expect(mockOtpService.generateOtp).not.toHaveBeenCalled();
  });

  it('returns the same generic response for an active account', async () => {
    mockUsersService.findByPhone.mockResolvedValue({
      isActive: true,
    });

    await expect(
      controller.sendOtp({ phone: '+998901234567' }),
    ).resolves.toEqual({
      success: true,
      message: 'Agar raqam OTP olishga mos bo‘lsa, kod yuboriladi',
    });

    expect(mockOtpService.generateOtp).not.toHaveBeenCalled();
  });

  it('should send OTP for an inactive registered user', async () => {
    mockUsersService.findByPhone.mockResolvedValue({
      isActive: false,
    });

    mockOtpService.generateOtp.mockResolvedValue(undefined);

    const result = await controller.sendOtp({
      phone: '+998901234567',
    });

    expect(mockOtpService.generateOtp).toHaveBeenCalledWith(
      '+998901234567',
    );

    expect(result.success).toBe(true);
    expect(result.message).toBe(
      'Agar raqam OTP olishga mos bo‘lsa, kod yuboriladi',
    );
  });

  it('returns the same generic response when the resend cooldown is active', async () => {
    mockUsersService.findByPhone.mockResolvedValue({ isActive: false });
    mockOtpService.generateOtp.mockRejectedValue(
      new BadRequestException(
        'Yangi OTP kodini 60 soniyadan keyin so‘rashingiz mumkin',
      ),
    );

    await expect(
      controller.sendOtp({ phone: '+998901234567' }),
    ).resolves.toEqual({
      success: true,
      message: 'Agar raqam OTP olishga mos bo‘lsa, kod yuboriladi',
    });
  });

  it('should verify OTP and issue password setup token', async () => {
    mockOtpService.verifyOtp.mockResolvedValue(true);

    mockUsersService.issuePasswordSetupToken.mockResolvedValue(
      'test-password-setup-token',
    );

    const result = await controller.verifyOtp({
      phone: '+998901234567',
      code: '123456',
    });

    expect(mockOtpService.verifyOtp).toHaveBeenCalledWith(
      '+998901234567',
      '123456',
    );

    expect(
      mockUsersService.issuePasswordSetupToken,
    ).toHaveBeenCalledWith('+998901234567');

    expect(result.passwordSetupToken).toBe(
      'test-password-setup-token',
    );
    expect(result.expiresIn).toBe(600);
  });

  it('should not issue token when OTP verification fails', async () => {
    mockOtpService.verifyOtp.mockRejectedValue(
      new Error('OTP kodi noto‘g‘ri'),
    );

    await expect(
      controller.verifyOtp({
        phone: '+998901234567',
        code: '000000',
      }),
    ).rejects.toThrow('OTP kodi noto‘g‘ri');

    expect(
      mockUsersService.issuePasswordSetupToken,
    ).not.toHaveBeenCalled();
  });
});
