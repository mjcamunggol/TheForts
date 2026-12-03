// Catalog row -> v2 camelCase shape. display_json (v2 labels) is spread last so it wins
// over the 24-hour DB columns for checkInTime / checkOutTime.

export const PACKAGE_DISPLAY_KEYS = [
  'bookingType',
  'subGroup',
  'shortName',
  'timeLabel',
  'duration',
  'checkInTime',
  'checkOutTime',
  'paxLabel',
  'badge',
  'includedRooms',
  'description',
  'gasIncluded',
];

export function serializePackage(row) {
  return {
    id: row.id,
    category: row.category,
    bookingType: row.category,
    timeSlot: row.time_slot,
    name: row.name,
    checkInTime: row.check_in_time,
    checkOutTime: row.check_out_time,
    isOvernightMultiDay: row.time_slot === 'overnight',
    isEvent: row.time_slot === 'event',
    defaultRoomTier: row.default_room_tier,
    allowRoomUpgrade: !!row.allow_room_upgrade,
    minPax: row.min_pax,
    maxPax: row.max_pax,
    weekdayRate: row.weekday_rate,
    weekendRate: row.weekend_rate,
    excessFeePerHead: row.excess_fee_per_head,
    allowExtraMattress: !!row.allow_extra_mattress,
    gasFeeOption: row.gas_fee,
    maxExtendedHours: row.max_extended_hours,
    extendedHourRate: row.extended_hour_rate,
    isActive: !!row.is_active,
    sortOrder: row.sort_order,
    ...JSON.parse(row.display_json || '{}'),
  };
}
