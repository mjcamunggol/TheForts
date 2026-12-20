import { useState } from 'react';

// A typeable guest count. Typing is kept as-is (so "7" on the way to "78" is not pushed up to the
// minimum); the value is clamped to [min, max] on blur or Enter. Arrow keys still step by one.
export default function GuestNumberField({ value, min, max, onChange, label, className = '' }) {
  const [draft, setDraft] = useState(null);

  const commit = () => {
    if (draft === null) return;
    const n = Number.parseInt(draft, 10);
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
    setDraft(null);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      aria-label={label}
      title={`${min}–${max} guests`}
      value={draft ?? String(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 3))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          setDraft(null);
          onChange(Math.min(max, Math.max(min, value + (e.key === 'ArrowUp' ? 1 : -1))));
        }
      }}
      className={`text-center tabular-nums font-semibold text-[#102E46] bg-transparent rounded-lg border border-transparent hover:border-[#E3DFD7] focus:border-[#102E46] focus:outline-none ${className}`}
    />
  );
}
