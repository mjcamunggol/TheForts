export default function QrCodeSvg({ value = 'FORTS-000000', size = 148 }) {
  // Deterministic 15x15 visual matrix seeded from booking reference ID + finder patterns
  const grid = 15;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const isFinder = (r, c) => {
    const inTL = r < 5 && c < 5;
    const inTR = r < 5 && c >= grid - 5;
    const inBL = r >= grid - 5 && c < 5;
    if (!inTL && !inTR && !inBL) return null;

    const lr = r >= grid - 5 ? r - (grid - 5) : r;
    const lc = c >= grid - 5 ? c - (grid - 5) : c;
    const isBorder = lr === 0 || lr === 4 || lc === 0 || lc === 4;
    const isCenter = lr === 2 && lc === 2;
    return isBorder || isCenter;
  };

  const cells = [];
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const finder = isFinder(r, c);
      let filled;
      if (finder !== null) {
        filled = finder;
      } else {
        const bitSeed = Math.imul(hash ^ (r * 31 + c * 17), 2246822519);
        filled = (bitSeed & 3) === 0 || (bitSeed & 5) === 1;
      }
      if (filled) cells.push({ r, c });
    }
  }

  return (
    <div className="inline-flex flex-col items-center bg-white p-3 rounded-2xl border-2 border-[#C8AD7F] shadow-xs">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${grid} ${grid}`}
        shapeRendering="crispEdges"
        aria-label={`QR Gate Pass ${value}`}
      >
        <rect width={grid} height={grid} fill="#FFFFFF" />
        {cells.map(({ r, c }) => (
          <rect key={`${r}-${c}`} x={c} y={r} width="1" height="1" fill="#0B3553" />
        ))}
      </svg>
      <span className="mt-2 font-mono text-xs font-extrabold tracking-widest text-[#0B3553]">
        {value}
      </span>
    </div>
  );
}
