// What the caretaker prepares for a booking: rooms to open and add-ons to set out (Part B). No money.
export default function PrepNotes({ prep, className = '' }) {
  if (!prep || (!prep.rooms.length && !prep.extraRooms.length && !prep.addons.length)) return null;
  return (
    <div className={`mt-2 p-3 rounded-xl bg-[#FAF8F5] border border-[#E6DBC8] text-xs space-y-1 ${className}`}>
      {prep.rooms.length > 0 && <p><span className="text-[#8A6D3B] font-bold">Rooms: </span>{prep.rooms.join(' + ')}</p>}
      {prep.extraRooms.length > 0 && <p><span className="text-[#8A6D3B] font-bold">Extra rooms: </span>{prep.extraRooms.join(', ')}</p>}
      {prep.addons.length > 0 && (
        <ul className="space-y-0.5">
          <li className="text-[#8A6D3B] font-bold">Prepare:</li>
          {prep.addons.map((a, i) => (
            <li key={i}><b className="text-[#0B3553]">{a.label} × {a.qty}</b>{a.prep ? ` — ${a.prep}` : ''}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
