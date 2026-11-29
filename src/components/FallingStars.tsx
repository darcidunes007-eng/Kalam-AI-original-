import React, { useEffect, useRef } from 'react';

export const FallingStars: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const updateSize = () => {
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    updateSize();
    window.addEventListener('resize', updateSize);

    const starCount = 42;
    const stars = Array.from({ length: starCount }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      size: Math.random() * 2.2 + 0.8,
      speedY: Math.random() * 0.3 + 0.12,
      speedX: (Math.random() - 0.5) * 0.15,
      opacity: Math.random() * 0.65 + 0.15,
      pulseSpeed: Math.random() * 0.025 + 0.008,
      pulseOffset: Math.random() * Math.PI * 2,
    }));

    let time = 0;

    const render = () => {
      time += 0.03;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      for (const star of stars) {
        star.y += star.speedY;
        star.x += star.speedX;

        if (star.y > window.innerHeight + 10) {
          star.y = -10;
          star.x = Math.random() * window.innerWidth;
        }
        if (star.x < -10) star.x = window.innerWidth + 10;
        if (star.x > window.innerWidth + 10) star.x = -10;

        const currentOpacity =
          star.opacity * (0.6 + 0.4 * Math.sin(time * star.pulseSpeed * 15 + star.pulseOffset));

        ctx.fillStyle = `rgba(212, 163, 115, ${currentOpacity})`; // Warm caramel highlight
        ctx.beginPath();
        ctx.arc(star.x, star.y, star.size, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.removeEventListener('resize', updateSize);
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 pointer-events-none z-0 w-full h-full opacity-65"
    />
  );
};
