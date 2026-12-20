import { qrMatrix } from '../../functions/lib/qr.js';

export default function QrCodeSvg({ value = 'FORTS-000000', size = 148 }) {
  const matrix = qrMatrix(value);
  const quiet = 4;
  const N = 21;
  const dim = N + quiet * 2;

  return (
    <div className="inline-flex flex-col items-center bg-white p-3.5 rounded-2xl border border-[#C2A06B] shadow-sm">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${dim} ${dim}`}
        shapeRendering="crispEdges"
        aria-label={`QR Gate Pass ${value}`}
      >
        <rect width={dim} height={dim} fill="#FFFFFF" />
        {Array.from(matrix, (dark, i) =>
          dark ? (
            <rect
              key={i}
              x={(i % N) + quiet}
              y={Math.floor(i / N) + quiet}
              width="1"
              height="1"
              fill="#102E46"
            />
          ) : null
        )}
      </svg>
      <span className="mt-2 font-mono text-xs font-semibold tracking-wider text-[#102E46]">
        {value}
      </span>
    </div>
  );
}
