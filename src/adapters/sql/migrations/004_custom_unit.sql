-- Đơn vị do người dùng tự tạo (bó, vỉ, mớ...): thuộc về một phạm vi (cá nhân hoặc nhóm), quản trị viên không quản lý.
-- owner_scope_id NULL = đơn vị hệ thống. Đơn vị tự tạo luôn là đơn vị đếm, chỉ quy đổi về chính nó.
ALTER TABLE measurement_unit
  ADD COLUMN owner_scope_id UUID NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT chk_measurement_unit_custom_count
    CHECK (owner_scope_id IS NULL OR dimension_code LIKE 'COUNT\_%');

CREATE UNIQUE INDEX uq_measurement_unit_custom_name
  ON measurement_unit (owner_scope_id, LOWER(name))
  WHERE owner_scope_id IS NOT NULL;

-- Phạm vi dùng được đơn vị hệ thống, đơn vị của mình, và đơn vị đi theo danh sách được chia sẻ sang.
CREATE FUNCTION dctl_unit_in_scope(p_unit_id UUID, p_owner_scope_id UUID, p_scope_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT p_owner_scope_id IS NULL
    OR p_owner_scope_id = p_scope_id
    OR EXISTS (
      SELECT 1
      FROM shopping_list sl
      JOIN shopping_item si ON si.list_id = sl.list_id
      JOIN unit_conversion uc ON uc.conversion_id = si.conversion_id
      WHERE sl.scope_id = p_scope_id AND uc.from_unit_id = p_unit_id
    )
    OR EXISTS (
      SELECT 1
      FROM inventory_lot il
      JOIN unit_conversion uc ON uc.conversion_id = il.reporting_conversion_id
      WHERE il.scope_id = p_scope_id AND uc.from_unit_id = p_unit_id
    )
$$;
