import { qrMatrix } from '../../functions/lib/qr.js';

export default function QrCodeSvg({ value = 'FORTS-000000', size = 148 }) {
  const matrix = qrMatrix(value);
  const quiet = 4;
  const dim = matrix.length + quiet * 2;

  return (
    <div className="inline-flex flex-col items-center bg-white p-3 rounded-2xl border-2 border-[#C8AD7F] shadow-xs">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${dim} ${dim}`}
        shapeRendering="crispEdges"
        aria-label={`QR Gate Pass ${value}`}
      >
        <rect width={dim} height={dim} fill="#FFFFFF" />
        {matrix.flatMap((row, r) =>
          row.map((dark, c) =>
            dark ? (
              <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width="1" height="1" fill="#0B3553" />
            ) : null
          )
        )}
      </svg>
      <span className="mt-2 font-mono text-xs font-extrabold tracking-widest text-[#0B3553]">
        {value}
      </span>
    </div>
  );
}
