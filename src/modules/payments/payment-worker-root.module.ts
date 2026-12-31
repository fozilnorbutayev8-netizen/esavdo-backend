import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createApplicationPostgresSslOptions } from '../../database/postgres-ssl.config.js';
import { PaymentWorkerModule } from './payment-worker.module.js';
import { PaymentLifecycleModule } from '../orders/payment-lifecycle.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule], inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const, host: config.get<string>('DB_HOST'),
        port: Number(config.get<string>('DB_PORT', '5432')), username: config.get<string>('DB_USERNAME'),
        password: config.get<string>('DB_PASSWORD'), database: config.get<string>('DB_DATABASE'),
        ssl: createApplicationPostgresSslOptions({
          DB_SSL: config.get<string>('DB_SSL'), DB_SSL_CA: config.get<string>('DB_SSL_CA'),
        }),
        autoLoadEntities: true, synchronize: false,
      }),
    }),
    PaymentWorkerModule,
    PaymentLifecycleModule,
  ],
})
export class PaymentWorkerRootModule {}
