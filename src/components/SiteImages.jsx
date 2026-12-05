import { useState } from 'react';
import { SITE_IMAGES } from '../data/bookingData.js';

export function FortsBrandLogo({ className = 'w-12 h-12' }) {
  const [imgError, setImgError] = useState(false);

  if (!SITE_IMAGES.logo || imgError) {
    return null;
  }

  return (
    <img
      src={SITE_IMAGES.logo}
      alt="The Forts Riverside Private Resort Logo"
      onError={() => setImgError(true)}
      className={`${className} rounded-full object-contain shadow-xs shrink-0`}
    />
  );
}

export function SmartResortImage({ uploadedSrc, localSrc, fallbackSrc, alt, className }) {
  const chain = [uploadedSrc, localSrc, fallbackSrc].filter(Boolean);
  const [state, setState] = useState({ key: uploadedSrc, step: 0 });
  // A changed uploadedSrc starts the chain again.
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
