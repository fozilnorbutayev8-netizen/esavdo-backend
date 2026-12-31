


import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createApplicationPostgresSslOptions } from './database/postgres-ssl.config.js';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

import { UsersModule } from './modules/users/users.module.js';
import { OtpModule } from './modules/otp/otp.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ProductsModule } from './products/products.module.js';
import { SellersModule } from './modules/sellers/sellers.module.js';
import { StorageModule } from './modules/storage/storage.module.js';
import { CartModule } from './modules/cart/cart.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { CheckoutOrchestrationModule } from './modules/checkout/checkout-orchestration.module.js';
import { CheckoutConsentApiModule } from './modules/checkout/checkout-consent-api.module.js';
import { CheckoutQuoteApiModule } from './modules/checkout/checkout-quote-api.module.js';
import { CheckoutQuoteEvidenceModule } from './modules/checkout/checkout-quote-evidence.module.js';
import { PaymentWorkerModule } from './modules/payments/payment-worker.module.js';
import { PaymentLifecycleModule } from './modules/orders/payment-lifecycle.module.js';
import { SellerOrdersApiModule } from './modules/orders/seller-orders-api.module.js';
import { PaymentFoundationModule } from './modules/payments/payment-foundation.module.js';
import { OutboxModule } from './modules/outbox/outbox.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { ReturnRequestsModule } from './modules/orders/return-requests.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),

    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('DB_HOST'),
        port: Number(configService.get<string>('DB_PORT', '5432')),
        username: configService.get<string>('DB_USERNAME'),
        password: configService.get<string>('DB_PASSWORD'),
        database: configService.get<string>('DB_DATABASE'),
        ssl: createApplicationPostgresSslOptions({
          DB_SSL: configService.get<string>('DB_SSL'),
          DB_SSL_CA: configService.get<string>('DB_SSL_CA'),
        }),
        autoLoadEntities: true,
        synchronize: false,
      }),
    }),

    UsersModule,
    OtpModule,
    AuthModule,
    SellersModule,
    ProductsModule,
    StorageModule,
    CartModule,
    InventoryModule,
    CheckoutQuoteEvidenceModule,
    CheckoutQuoteApiModule,
    CheckoutConsentApiModule,
    CheckoutOrchestrationModule,
    OrdersModule,
    ReturnRequestsModule,
    PaymentFoundationModule,
    PaymentWorkerModule,
    PaymentLifecycleModule,
    SellerOrdersApiModule,
    OutboxModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
