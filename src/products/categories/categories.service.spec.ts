import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CategoryLocale, CATEGORY_LOCALES } from './category-locale.js';
import { CategoryTranslation } from './category-translation.entity.js';
import { Category } from './category.entity.js';
import { CategoriesService } from './categories.service.js';

const validTranslations = Object.fromEntries(
  CATEGORY_LOCALES.map((locale) => [locale, { name: ` ${locale} ` }]),
) as Record<CategoryLocale, { name: string }>;

describe('CategoriesService', () => {
  it('creates a category and all four translations within one transaction', async () => {
    const category = { id: 'category-id' } as Category;
    const savedCategory = category;
    const translationRows: Partial<CategoryTranslation>[] = [];
    const categoryRepository = {
      create: vi.fn((value) => value),
      save: vi.fn().mockResolvedValue(savedCategory),
      findOne: vi.fn().mockResolvedValue(savedCategory),
    };
    const translationRepository = {
      create: vi.fn((value) => value),
      save: vi.fn((rows) => {
        translationRows.push(...rows);
        return Promise.resolve(rows);
      }),
    };
    const manager = {
      getRepository: vi.fn((entity) =>
        entity === Category ? categoryRepository : translationRepository,
      ),
    } as unknown as EntityManager;
    const transaction = vi.fn((callback) => callback(manager));
    const service = new CategoriesService({ transaction } as unknown as DataSource);

    await service.createCategory({ translations: validTranslations });

    expect(transaction).toHaveBeenCalledOnce();
    expect(translationRows).toHaveLength(4);
    expect(translationRows.map(({ locale }) => locale).filter(
      (locale): locale is CategoryLocale => locale !== undefined,
    ).sort((left, right) => left.localeCompare(right))).toEqual(
      [...CATEGORY_LOCALES].sort((left, right) => left.localeCompare(right)),
    );
    expect(translationRows.every(({ category: rowCategory }) => rowCategory === savedCategory)).toBe(true);
    expect(translationRows.every(({ name }) => name?.trim() === name)).toBe(true);
  });

  it('rejects incomplete translations before opening a transaction', async () => {
    const transaction = vi.fn();
    const service = new CategoriesService({ transaction } as unknown as DataSource);
    const translations = { ...validTranslations };
    delete (translations as Partial<typeof translations>)[CategoryLocale.EN];

    await expect(service.createCategory({ translations })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('archives and reactivates a category without deleting it', async () => {
    const update = vi.fn().mockResolvedValue({ affected: 1 });
    const manager = {
      query: vi.fn(async (sql: string) => sql.includes('WITH RECURSIVE category_chain')
        ? [{ id: 'category-id' }] : [{ id: 'category-id', parent_id: null, is_active: true }]),
      getRepository: vi.fn().mockReturnValue({ update }),
    };
    const dataSource = {
      transaction: vi.fn(async (callback) => callback(manager)),
    } as unknown as DataSource;
    const service = new CategoriesService(dataSource);

    await service.archiveCategory('category-id');
    await service.reactivateCategory('category-id');

    expect(update).toHaveBeenNthCalledWith(1, { id: 'category-id' }, { isActive: false });
    expect(update).toHaveBeenNthCalledWith(2, { id: 'category-id' }, { isActive: true });
  });

  it('returns the default category tree with children nested under their parent', async () => {
    const parent = { id: 'parent', parentId: null, sortOrder: 1 } as Category;
    const child = { id: 'child', parentId: 'parent', sortOrder: 1 } as Category;
    const find = vi.fn().mockResolvedValue([parent, child]);
    const service = new CategoriesService({
      getRepository: vi.fn().mockReturnValue({ find }),
    } as unknown as DataSource);

    const result = await service.listTree();

    expect(find).toHaveBeenCalledWith(expect.objectContaining({
      relations: { translations: true, parent: true },
    }));
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe('parent');
    expect(result[0]?.children).toEqual([child]);
  });

  it('returns only active categories in the public tree and omits branches below inactive parents', async () => {
    const activeRoot = {
      id: 'active-root', parentId: null, isActive: true, sortOrder: 1,
    } as Category;
    const activeChildOfInactiveParent = {
      id: 'active-child', parentId: 'inactive-parent', isActive: true, sortOrder: 1,
    } as Category;
    const activeGrandchild = {
      id: 'active-grandchild', parentId: 'active-child', isActive: true, sortOrder: 1,
    } as Category;
    const find = vi.fn().mockResolvedValue([
      activeRoot,
      activeChildOfInactiveParent,
      activeGrandchild,
    ]);
    const service = new CategoriesService({
      getRepository: vi.fn().mockReturnValue({ find }),
    } as unknown as DataSource);

    const result = await service.listPublicTree();

    expect(find).toHaveBeenCalledWith({
      where: { isActive: true },
      relations: { translations: true, parent: true },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    expect(result.map(({ id }) => id)).toEqual(['active-root']);
    expect(result[0]?.children).toEqual([]);
  });

  it('returns an active category through the public detail lookup', async () => {
    const category = {
      id: 'active-category',
      isActive: true,
      parent: { id: 'active-parent', isActive: true },
    } as Category;
    const findOne = vi.fn().mockResolvedValue(category);
    const service = new CategoriesService({
      query: vi.fn().mockResolvedValue([{ id: 'active-category' }]),
      getRepository: vi.fn().mockReturnValue({ findOne }),
    } as unknown as DataSource);

    await expect(service.getPublicById('active-category')).resolves.toBe(category);
    expect(findOne).toHaveBeenCalledWith({
      where: { id: 'active-category', isActive: true },
      relations: { translations: true, parent: true },
    });
    expect(category.parent?.id).toBe('active-parent');
  });

  it('hides an active category when its parent is inactive', async () => {
    const category = {
      id: 'active-child',
      isActive: true,
      parent: { id: 'inactive-parent', isActive: false },
    } as Category;
    const service = new CategoriesService({
      query: vi.fn().mockResolvedValue([]),
      getRepository: vi.fn().mockReturnValue({
        findOne: vi.fn().mockResolvedValue(category),
      }),
    } as unknown as DataSource);

    await expect(service.getPublicById('active-child')).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['inactive/archived', null],
    ['missing', null],
  ])('returns 404 for a %s public category detail', async (_label, category) => {
    const findOne = vi.fn().mockResolvedValue(category);
    const service = new CategoriesService({
      query: vi.fn().mockResolvedValue([]),
      getRepository: vi.fn().mockReturnValue({ findOne }),
    } as unknown as DataSource);

    await expect(service.getPublicById('hidden-category')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('requires all four translations when updating a category', async () => {
    const transaction = vi.fn();
    const service = new CategoriesService({ transaction } as unknown as DataSource);
    const translations = { ...validTranslations };
    delete (translations as Partial<typeof translations>)[CategoryLocale.RU];

    await expect(
      service.updateCategory('category-id', { translations }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('reports missing categories when changing active state', async () => {
    const repository = { update: vi.fn().mockResolvedValue({ affected: 0 }) };
    const manager = {
      query: vi.fn().mockResolvedValue([]),
      getRepository: vi.fn().mockReturnValue(repository),
    };
    const service = new CategoriesService({
      transaction: vi.fn(async (callback) => callback(manager)),
    } as unknown as DataSource);

    await expect(service.archiveCategory('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns only the selected locale and falls back to uz-Latn', async () => {
    const category = {
      id: 'category-id',
      translations: [
        { locale: CategoryLocale.UZ_LATN, name: 'Elektronika' },
        { locale: CategoryLocale.RU, name: 'Электроника' },
      ],
    } as Category;
    const findOne = vi.fn().mockResolvedValue(category);
    const service = new CategoriesService({
      getRepository: vi.fn().mockReturnValue({ findOne }),
    } as unknown as DataSource);

    const russian = await service.getById('category-id', CategoryLocale.RU);
    const english = await service.getById('category-id', CategoryLocale.EN);

    expect(russian.translations.map(({ locale }) => locale)).toEqual([CategoryLocale.RU]);
    expect(english.translations.map(({ locale }) => locale)).toEqual([CategoryLocale.UZ_LATN]);
  });
});
