/**
 * The gallery's structure catalog, grouped by the category each structure belongs to
 * (`#lib/categories`). The sidebar lists these; selecting one picks the example session the
 * main pane previews.
 */
import { STRUCTURES } from '@libcon/structures';

import { CATEGORIES, categoryOf, type Category } from '#lib/categories';

export interface GalleryStructure {
  readonly id: string;
  readonly title: string;
  readonly category: Category;
}

export interface GalleryCategoryGroup {
  readonly category: Category;
  readonly structures: readonly GalleryStructure[];
}

/** Every shipped structure, grouped in category order; the catalogue order is kept inside a group. */
export function galleryCatalog(): readonly GalleryCategoryGroup[] {
  const byCategory = new Map<string, GalleryStructure[]>();
  for (const structure of STRUCTURES) {
    const category = categoryOf(structure.id);
    const list = byCategory.get(category.id) ?? [];
    list.push({ id: structure.id, title: structure.title, category });
    byCategory.set(category.id, list);
  }
  return CATEGORIES.flatMap((category) => {
    const structures = byCategory.get(category.id) ?? [];
    return structures.length === 0 ? [] : [{ category, structures }];
  });
}

/** The structure definition's step title for a 0-based step index. */
export function stepTitleOf(structureId: string, stepIndex: number): string {
  const structure = STRUCTURES.find((candidate) => candidate.id === structureId);
  return structure?.steps[stepIndex]?.title ?? '';
}
