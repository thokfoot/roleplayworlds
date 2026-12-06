// Builds the POST /api/rooms body from the Master Studio form state.
// Discussion rooms are defined by their topic; Roleplay rooms by their theme.
export function buildRoomCreatePayload({
  primaryGenre,
  topic,
  themeId,
  masterCharacterName,
  title,
  duration,
  castPrice,
  spectatorPrice,
  spectatorAccess,
  roomType,
  capacity,
  scheduledStartAt,
  languageCode
}) {
  const isDiscussion = primaryGenre === 'discussion';
  return {
    primary_genre: primaryGenre || 'roleplay',
    topic: isDiscussion ? String(topic || '').trim() || undefined : undefined,
    theme_id: isDiscussion ? undefined : Number(themeId),
    master_character_name: String(masterCharacterName || '').trim() || undefined,
    title: title || undefined,
    duration_minutes: Number(duration),
    cast_price_inr: Number(castPrice),
    spectator_price_inr: Number(spectatorPrice),
    spectator_access: spectatorAccess,
    room_type: roomType,
    capacity: Number(capacity),
    scheduled_start_at: scheduledStartAt,
    language_code: languageCode || undefined
  };
}
