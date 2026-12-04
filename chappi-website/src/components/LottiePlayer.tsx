import { asset } from '../lib/asset';
import { useEffect, useRef } from 'react';

// Plays a Chappi Lottie file once when it scrolls into view. lottie-web loads lazily,
// so it costs nothing until a player is on screen.
export function LottiePlayer({ src, className = '', label }: { src: string; className?: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let anim: { destroy: () => void; goToAndStop: (f: number, isFrame: boolean) => void; totalFrames: number } | null = null;
    let cancelled = false;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const io = new IntersectionObserver(
      async ([entry]) => {
        if (!entry.isIntersecting) return;
        io.disconnect();
        const [{ default: lottie }, data] = await Promise.all([
          import('lottie-web/build/player/lottie_svg'),
          fetch(asset(src)).then((r) => r.json()),
          document.fonts.ready,
        ]);
        if (cancelled) return;
        anim = lottie.loadAnimation({ container: el, renderer: 'svg', loop: false, autoplay: !reduce, animationData: data });
        if (reduce && anim) anim.goToAndStop(anim.totalFrames - 1, true);
      },
      { threshold: 0.4 }
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
      anim?.destroy();
    };
  }, [src]);
  return <div ref={box} className={className} role="img" aria-label={label} />;
}
