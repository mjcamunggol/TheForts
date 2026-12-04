export const inventoryOut = (r) => ({
  itemKey: r.item_key, itemName: r.item_name, unitLabel: r.unit_label, stockCount: r.stock_count,
  lowStockThreshold: r.low_stock_threshold, low: r.stock_count <= r.low_stock_threshold, updatedAt: r.updated_at,
});
