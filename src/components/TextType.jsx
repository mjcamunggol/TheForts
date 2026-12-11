import { useLayoutEffect, useRef } from 'react';
import { gsap } from 'gsap';

// Simplified one-shot adaptation of React Bits TextType for a single intro word.
function TextType({ text, className = '', typingSpeed = 70, initialDelay = 120 }) {
  const typedTextRef = useRef(null);

  useLayoutEffect(() => {
    const node = typedTextRef.current;
    if (!node) return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      node.textContent = text;
      return;
    }

    const characters = Array.from(text);
    const progress = { value: 0 };
    node.textContent = '';

    const context = gsap.context(() => {
      gsap.to(progress, {
        value: characters.length,
        duration: (characters.length * typingSpeed) / 1000,
        delay: initialDelay / 1000,
        ease: 'none',
        snap: { value: 1 },
        onUpdate: () => {
          node.textContent = characters.slice(0, Math.round(progress.value)).join('');
        },
        onComplete: () => {
          node.textContent = text;
        }
      });
    }, node);

    return () => context.revert();
  }, [initialDelay, text, typingSpeed]);

  return (
    <span className={className}>
      <span ref={typedTextRef} aria-hidden="true" />
      <span className="sr-only">{text}</span>
    </span>
  );
}

export default TextType;
