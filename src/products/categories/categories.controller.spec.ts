import { describe, expect, it, vi } from 'vitest';
import { CategoriesController } from './categories.controller.js';

describe('CategoriesController', () => {
  it('uses the default tree listing and delegates category creation', async () => {
    const service = {
      listTree: vi.fn().mockResolvedValue([]),
      createCategory: vi.fn().mockResolvedValue({ id: 'category-id' }),
    };
    const controller = new CategoriesController(service as never);

    await expect(controller.list({})).resolves.toEqual([]);
    await expect(controller.create({
      translations: {
        'uz-Latn': { name: 'A' },
        'uz-Cyrl': { name: 'Б' },
        ru: { name: 'A' },
        en: { name: 'A' },
      },
    })).resolves.toEqual({ id: 'category-id' });
    expect(service.listTree).toHaveBeenCalledWith(undefined);
  });
});
