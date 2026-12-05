// Photo slots for the Website Builder; imported by both the browser and the server.
export const ROOM_IDS = ['room-cozy-den', 'room-vista', 'room-hideout', 'room-river-loft'];
export const AMENITY_IDS = ['amenity-pool', 'amenity-balcony', 'amenity-function', 'amenity-kitchen', 'amenity-recreation', 'amenity-garden'];
export const PHOTO_SLOTS = ['cover', ...ROOM_IDS, ...AMENITY_IDS];
export const MAX_PHOTO_BYTES = 1_500_000;

export const photoUrl = (sitePhotos, slot) => (sitePhotos?.[slot] ? `/api/public/photos/${sitePhotos[slot]}` : null);
