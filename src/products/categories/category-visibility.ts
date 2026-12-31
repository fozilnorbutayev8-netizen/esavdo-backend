// The product query builder joins the product's category as `category`.
export const ACTIVE_CATEGORY_ANCESTORS = `NOT EXISTS (
  WITH RECURSIVE visibility_chain(id, parent_id, is_active) AS (
    SELECT c.id, c.parent_id, c.is_active FROM categories c WHERE c.id = category.id
    UNION
    SELECT parent.id, parent.parent_id, parent.is_active
    FROM categories parent JOIN visibility_chain child ON child.parent_id = parent.id
  )
  SELECT 1 FROM visibility_chain WHERE is_active = false
)`;
