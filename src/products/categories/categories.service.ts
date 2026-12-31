import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { CategoryTranslation } from './category-translation.entity.js';
import { Category } from './category.entity.js';
import { CATEGORY_LOCALES, CategoryLocale } from './category-locale.js';
import { lockCategoryAncestors } from './category-locking.js';
import { ACTIVE_CATEGORY_ANCESTORS } from './category-visibility.js';

export interface CategoryTranslationInput {
  name: string;
  description?: string | null;
}

export interface CreateCategoryInput {
  parentId?: string | null;
  sortOrder?: number;
  translations: Partial<Record<CategoryLocale, CategoryTranslationInput>>;
}

export interface CategoryQueryInput {
  active?: string;
}

@Injectable()
export class CategoriesService {
  constructor(private readonly dataSource: DataSource) {}

  async createCategory(input: CreateCategoryInput): Promise<Category> {
    const translations = this.validateTranslations(input.translations);

    return this.dataSource.transaction(async (manager) => {
      let parent: Category | null = null;
      if (input.parentId) {
        await lockCategoryAncestors(manager, [input.parentId]);
        parent = await manager
          .getRepository(Category)
          .findOneBy({ id: input.parentId });
        if (!parent) throw new NotFoundException('Ota kategoriya topilmadi');
      }

      const categoryRepository = manager.getRepository(Category);
      const category = categoryRepository.create({
        parent,
        sortOrder: input.sortOrder ?? 0,
        isActive: true,
      });
      const savedCategory = await categoryRepository.save(category);

      const translationRepository = manager.getRepository(CategoryTranslation);
      const translationEntities = CATEGORY_LOCALES.map((locale) =>
        translationRepository.create({
          category: savedCategory,
          locale,
          name: translations[locale].name,
          description: translations[locale].description,
        }),
      );
      await translationRepository.save(translationEntities);

      const result = await categoryRepository.findOne({
        where: { id: savedCategory.id },
        relations: { translations: true, parent: true },
      });
      if (!result) throw new NotFoundException('Yaratilgan kategoriya topilmadi');
      return result;
    });
  }

  async listTree(active?: string, locale?: CategoryLocale): Promise<Category[]> {
    const categories = await this.dataSource.getRepository(Category).find({
      where: active === undefined ? undefined : { isActive: active === 'true' },
      relations: { translations: true, parent: true },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const tree = this.buildTree(categories);
    return locale ? tree.map((category) => this.localizeCategory(category, locale)) : tree;
  }

  async listPublicTree(locale?: CategoryLocale): Promise<Category[]> {
    const categories = await this.dataSource.getRepository(Category).find({
      where: { isActive: true },
      relations: { translations: true, parent: true },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const tree = this.buildPublicTree(categories);
    return locale ? tree.map((category) => this.localizeCategory(category, locale)) : tree;
  }

  async getById(id: string, locale?: CategoryLocale): Promise<Category> {
    const category = await this.dataSource.getRepository(Category).findOne({
      where: { id },
      relations: { translations: true, parent: true },
    });
    if (!category) throw new NotFoundException('Kategoriya topilmadi');
    return locale ? this.localizeCategory(category, locale) : category;
  }

  async getPublicById(id: string, locale?: CategoryLocale): Promise<Category> {
    const visible = await this.dataSource.query(
      `SELECT category.id FROM categories category WHERE category.id=$1 AND ${ACTIVE_CATEGORY_ANCESTORS}`,
      [id],
    ) as Array<{ id: string }>;
    if (!visible.length) throw new NotFoundException('Kategoriya topilmadi');
    const category = await this.dataSource.getRepository(Category).findOne({
      where: { id, isActive: true },
      relations: { translations: true, parent: true },
    });
    if (!category) throw new NotFoundException('Kategoriya topilmadi');
    if (category.parent && !category.parent.isActive) category.parent = null;
    return locale ? this.localizeCategory(category, locale) : category;
  }

  async updateCategory(id: string, input: CreateCategoryInput): Promise<Category> {
    const translations = this.validateTranslations(input.translations);
    return this.dataSource.transaction(async (manager) => {
      const categoryRepository = manager.getRepository(Category);
      const translationRepository = manager.getRepository(CategoryTranslation);
      const initial = await manager.query(
        'SELECT id, parent_id FROM categories WHERE id=$1', [id],
      ) as Array<{ id: string; parent_id: string | null }>;
      if (!initial[0]) throw new NotFoundException('Kategoriya topilmadi');
      await lockCategoryAncestors(manager, [
        id,
        ...(initial[0].parent_id ? [initial[0].parent_id] : []),
        ...(input.parentId ? [input.parentId] : []),
      ]);
      const category = await categoryRepository.findOne({
        where: { id },
        relations: { translations: true, parent: true },
      });
      if (!category) throw new NotFoundException('Kategoriya topilmadi');

      let parent = category.parent;
      if (input.parentId !== undefined) {
        if (input.parentId === id) {
          throw new BadRequestException('Kategoriya o‘ziga parent bo‘la olmaydi');
        }
        parent = input.parentId
          ? await categoryRepository.findOneBy({ id: input.parentId })
          : null;
        if (input.parentId && !parent) {
          throw new NotFoundException('Ota kategoriya topilmadi');
        }
        if (parent) {
          let ancestor: Category | null = parent;
          const visited = new Set<string>();
          while (ancestor) {
            if (ancestor.id === id || visited.has(ancestor.id)) {
              throw new BadRequestException('Kategoriya parent siklini hosil qiladi');
            }
            visited.add(ancestor.id);
            if (!ancestor.parentId) break;
            ancestor = await categoryRepository.findOneBy({ id: ancestor.parentId });
          }
        }
      }

      category.parent = parent;
      if (input.sortOrder !== undefined) category.sortOrder = input.sortOrder;
      const savedCategory = await categoryRepository.save(category);
      await translationRepository.delete({ category: { id } });
      await translationRepository.save(
        CATEGORY_LOCALES.map((locale) =>
          translationRepository.create({
            category: savedCategory,
            locale,
            name: translations[locale].name,
            description: translations[locale].description,
          }),
        ),
      );
      return this.getByIdWithManager(manager, id);
    });
  }

  async archiveCategory(id: string): Promise<void> {
    await this.setActive(id, false);
  }

  async reactivateCategory(id: string): Promise<void> {
    await this.setActive(id, true);
  }

  private async setActive(id: string, isActive: boolean): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await lockCategoryAncestors(manager, [id]);
      const result = await manager.getRepository(Category).update({ id }, { isActive });
      if (!result.affected) throw new NotFoundException('Kategoriya topilmadi');
    });
  }

  private async getByIdWithManager(manager: EntityManager, id: string): Promise<Category> {
    const category = await manager.getRepository(Category).findOne({
      where: { id },
      relations: { translations: true, parent: true },
    });
    if (!category) throw new NotFoundException('Kategoriya topilmadi');
    return category;
  }

  private buildTree(categories: Category[]): Category[] {
    const byId = new Map(
      categories.map((category) => {
        category.children = [];
        return [category.id, category] as const;
      }),
    );
    const roots: Category[] = [];
    for (const category of byId.values()) {
      if (category.parentId && byId.has(category.parentId)) {
        byId.get(category.parentId)?.children.push(category);
      } else {
        roots.push(category);
      }
    }
    return roots;
  }

  private buildPublicTree(categories: Category[]): Category[] {
    const byId = new Map(
      categories.map((category) => {
        category.children = [];
        return [category.id, category] as const;
      }),
    );
    const roots: Category[] = [];
    for (const category of byId.values()) {
      if (!category.parentId) {
        roots.push(category);
        continue;
      }

      // If an active category's parent is absent from the active result set,
      // omit the whole branch instead of promoting it to a public root.
      byId.get(category.parentId)?.children.push(category);
    }
    return roots;
  }

  private validateTranslations(
    input: CreateCategoryInput['translations'],
  ): Record<CategoryLocale, CategoryTranslationInput> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('To‘rtta locale tarjimasi talab qilinadi');
    }

    const keys = Object.keys(input);
    const hasExactLocales =
      keys.length === CATEGORY_LOCALES.length &&
      CATEGORY_LOCALES.every((locale) => keys.includes(locale));
    if (!hasExactLocales) {
      throw new BadRequestException(
        'Tarjimalar uz-Latn, uz-Cyrl, ru va en locale’larining barchasini o‘z ichiga olishi kerak',
      );
    }

    const translations = {} as Record<CategoryLocale, CategoryTranslationInput>;
    for (const locale of CATEGORY_LOCALES) {
      const translation = input[locale];
      const name = translation?.name?.trim();
      if (!name) {
        throw new BadRequestException(
          `${locale} locale uchun kategoriya nomi majburiy`,
        );
      }
      translations[locale] = {
        name,
        description: translation?.description?.trim() || null,
      };
    }

    return translations;
  }

  private localizeCategory(category: Category, locale: CategoryLocale): Category {
    const translations = category.translations ?? [];
    const selected =
      translations.find((translation) => translation.locale === locale)
      ?? translations.find(
        (translation) => translation.locale === CategoryLocale.UZ_LATN,
      );

    const localized = Object.assign(
      Object.create(Object.getPrototypeOf(category) as object),
      category,
      { translations: selected ? [selected] : [] },
    ) as Category;

    if (category.parent) {
      localized.parent = this.localizeCategory(category.parent, locale);
    }

    if (category.children?.length) {
      localized.children = category.children.map((child) =>
        this.localizeCategory(child, locale),
      );
    }

    return localized;
  }
}
