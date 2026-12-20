export default function PrepNotes({ prep, className = '' }) {
  if (!prep || (!prep.rooms.length && !prep.extraRooms.length && !prep.addons.length)) return null;
  return (
    <div
      className={`mt-2 p-3 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0] text-xs space-y-1 text-[#102E46] ${className}`}
    >
      {prep.rooms.length > 0 && (
        <p>
          <span className="text-[#9E7D4E] font-semibold">Rooms: </span>
          {prep.rooms.join(' + ')}
        </p>
      )}
      {prep.extraRooms.length > 0 && (
        <p>
          <span className="text-[#9E7D4E] font-semibold">Extra rooms: </span>
          {prep.extraRooms.join(', ')}
        </p>
      )}
      {prep.addons.length > 0 && (
        <ul className="space-y-0.5">
          <li className="text-[#9E7D4E] font-semibold">Prepare:</li>
          {prep.addons.map((a, i) => (
            <li key={i}>
              <b className="font-semibold text-[#102E46]">
                {a.label} × {a.qty}
              </b>
              {a.prep ? ` — ${a.prep}` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
