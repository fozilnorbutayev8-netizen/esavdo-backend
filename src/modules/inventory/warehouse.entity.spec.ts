import { getMetadataArgsStorage } from 'typeorm';
import { Warehouse } from './warehouse.entity.js';

describe('Warehouse entity mapping', () => {
  it('maps primary state with a false default and a partial unique active-primary seller index', () => {
    const metadata = getMetadataArgsStorage();
    const primaryColumn = metadata.columns.find(
      (column) => column.target === Warehouse && column.propertyName === 'isPrimary',
    );
    const primaryIndex = metadata.indices.find(
      (index) => index.target === Warehouse && index.name === 'UQ_warehouses_active_primary_per_seller',
    );

    expect(primaryColumn?.options).toMatchObject({ name: 'is_primary', type: 'boolean', default: false });
    expect(primaryIndex).toMatchObject({
      columns: ['seller'],
      unique: true,
      where: '"is_active" = true AND "is_primary" = true',
    });
  });
});
