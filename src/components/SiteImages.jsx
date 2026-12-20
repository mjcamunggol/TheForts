import { useState } from 'react';

export function SmartResortImage({ uploadedSrc, localSrc, fallbackSrc, alt, className }) {
  const chain = [uploadedSrc, localSrc, fallbackSrc].filter(Boolean);
  const [state, setState] = useState({ key: uploadedSrc, step: 0 });
  const step = state.key === uploadedSrc ? state.step : 0;

  return (
    <img
      src={chain[Math.min(step, chain.length - 1)]}
      alt={alt}
      onError={() => {
        if (step < chain.length - 1) setState({ key: uploadedSrc, step: step + 1 });
      }}
      className={className}
    />
  );
}
