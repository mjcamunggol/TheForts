-- Owner 2026-12-07: pool floaters are gone from the resort. 0018 removed them from the add-on list and site copy;
-- this drops the last trace, the old stock row seeded by 0004.
DELETE FROM inventory_items WHERE item_key = 'pool-floater';
