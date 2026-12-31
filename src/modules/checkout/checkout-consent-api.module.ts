import { Module } from '@nestjs/common';
import { SecurityModule } from '../auth/security.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { CheckoutConsentController } from './checkout-consent.controller.js';
import { CheckoutConsentService } from './checkout-consent.service.js';

@Module({
  imports: [SecurityModule, RolesModule],
  controllers: [CheckoutConsentController],
  providers: [CheckoutConsentService],
})
export class CheckoutConsentApiModule {}
