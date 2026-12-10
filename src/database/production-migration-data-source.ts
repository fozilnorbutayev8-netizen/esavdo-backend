import { DataSource } from 'typeorm';
import { createProductionMigrationDataSourceOptions } from './production-migration.config.js';

export default new DataSource(createProductionMigrationDataSourceOptions());
