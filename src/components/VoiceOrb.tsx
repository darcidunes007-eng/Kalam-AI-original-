import React, { useEffect, useRef } from 'react';
import type { OrbState } from '../hooks/useVoiceAssistant';

interface VoiceOrbProps {
  state: OrbState;
  inputLevelRef: React.MutableRefObject<number>;
  outputLevelRef: React.MutableRefObject<number>;
  outputFreqBinsRef: React.MutableRefObject<Uint8Array>;
  onToggle: () => void;
  disabled?: boolean;
}

const STATE_ARIA_LABEL: Record<OrbState, string> = {
  idle: 'Start voice conversation with KALAM AI',
  listening: 'KALAM AI is listening. Tap to stop.',
  processing: 'KALAM AI is thinking. Tap to cancel.',
  speaking: 'KALAM AI is speaking. Tap to interrupt.',
};

export const VoiceOrb: React.FC<VoiceOrbProps> = ({
  state,
  inputLevelRef,
  outputLevelRef,
  outputFreqBinsRef,
  onToggle,
  disabled = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<OrbState>(state);
  stateRef.current = state;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let smoothInput = 0;
    let smoothOutput = 0;
    let phase = 0;

    const size = 320;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;
    const baseRadius = 86;

    const draw = () => {
      const currentState = stateRef.current;
      phase += prefersReducedMotion ? 0.008 : 0.028;

      const targetIn = currentState === 'listening' ? inputLevelRef.current : 0;
      const targetOut = currentState === 'speaking' ? outputLevelRef.current : 0;
      smoothInput += (targetIn - smoothInput) * 0.22;
      smoothOutput += (targetOut - smoothOutput) * 0.25;

      ctx.clearRect(0, 0, size, size);

      // Soft radiant outer halo reacting to real audio state on pure white canvas
      const haloRadius =
        baseRadius +
        24 +
        (currentState === 'listening'
          ? smoothInput * 30
          : currentState === 'speaking'
            ? smoothOutput * 34
            : Math.sin(phase * 0.7) * 4);

      const haloGrad = ctx.createRadialGradient(cx, cy, baseRadius * 0.65, cx, cy, haloRadius + 24);
      if (currentState === 'speaking') {
        haloGrad.addColorStop(0, 'rgba(19, 136, 8, 0.24)');
        haloGrad.addColorStop(0.55, 'rgba(255, 153, 51, 0.14)');
        haloGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      } else if (currentState === 'listening') {
        haloGrad.addColorStop(0, 'rgba(255, 153, 51, 0.28)');
        haloGrad.addColorStop(0.6, 'rgba(0, 0, 128, 0.12)');
        haloGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      } else if (currentState === 'processing') {
        haloGrad.addColorStop(0, 'rgba(255, 153, 51, 0.24)');
        haloGrad.addColorStop(0.65, 'rgba(0, 0, 128, 0.10)');
        haloGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      } else {
        haloGrad.addColorStop(0, 'rgba(255, 153, 51, 0.22)');
        haloGrad.addColorStop(0.65, 'rgba(0, 0, 128, 0.08)');
        haloGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      }

      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloRadius + 24, 0, Math.PI * 2);
      ctx.fill();

      // State-specific outer kinetic rings
      if (currentState === 'listening') {
        const ringCount = 2;
        for (let r = 0; r < ringCount; r++) {
          const ringRadius = baseRadius + 14 + r * 14 + smoothInput * (18 + r * 10);
          ctx.beginPath();
          ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
          ctx.strokeStyle =
            r === 0
              ? `rgba(255, 153, 51, ${0.42 + smoothInput * 0.45})`
              : `rgba(0, 0, 128, ${0.24 + smoothInput * 0.35})`;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      } else if (currentState === 'processing') {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(phase * 1.4);
        ctx.beginPath();
        ctx.arc(0, 0, baseRadius + 16, 0, Math.PI * 0.85);
        ctx.strokeStyle = 'rgba(255, 153, 51, 0.9)';
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 0, baseRadius + 16, Math.PI, Math.PI * 1.65);
        ctx.strokeStyle = 'rgba(19, 136, 8, 0.78)';
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      } else if (currentState === 'speaking') {
        const bins = outputFreqBinsRef.current;
        const points = 48;
        ctx.beginPath();
        for (let i = 0; i <= points; i++) {
          const idx = i % points;
          const angle = (idx / points) * Math.PI * 2 - Math.PI / 2;
          const binVal = bins[idx % bins.length] / 255;
          const displacement = binVal * 20 + smoothOutput * 8;
          const r = baseRadius + 8 + displacement;
          const x = cx + Math.cos(angle) * r;
          const y = cy + Math.sin(angle) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = 'rgba(19, 136, 8, 0.72)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Main circular core
      const breath = currentState === 'idle' ? Math.sin(phase * 0.65) * 2.5 : 0;
      const audioScale =
        currentState === 'listening'
          ? smoothInput * 10
          : currentState === 'speaking'
            ? smoothOutput * 12
            : 0;
      const coreRadius = baseRadius + breath + audioScale;

      const coreGrad = ctx.createRadialGradient(
        cx - coreRadius * 0.28,
        cy - coreRadius * 0.3,
        coreRadius * 0.12,
        cx,
        cy,
        coreRadius
      );

      if (currentState === 'speaking') {
        coreGrad.addColorStop(0, '#1D4ED8');
        coreGrad.addColorStop(0.55, '#000080');
        coreGrad.addColorStop(1, '#00005C');
      } else if (currentState === 'listening') {
        coreGrad.addColorStop(0, '#FFB357');
        coreGrad.addColorStop(0.32, '#1E3A8A');
        coreGrad.addColorStop(1, '#000080');
      } else if (currentState === 'processing') {
        coreGrad.addColorStop(0, '#2563EB');
        coreGrad.addColorStop(0.55, '#000080');
        coreGrad.addColorStop(1, '#0F172A');
      } else {
        coreGrad.addColorStop(0, '#1E40AF');
        coreGrad.addColorStop(0.6, '#000080');
        coreGrad.addColorStop(1, '#00005C');
      }

      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.fillStyle = coreGrad;
      ctx.fill();

      // Subtle tricolor-inspired rim highlight
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.strokeStyle =
        currentState === 'speaking'
          ? 'rgba(19, 136, 8, 0.65)'
          : currentState === 'listening'
            ? 'rgba(255, 153, 51, 0.85)'
            : 'rgba(0, 0, 128, 0.28)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Inner crisp waveform bars or quiet microphone-ready pulse lines
      if (currentState === 'listening' || currentState === 'speaking') {
        const barCount = 5;
        const barSpacing = 11;
        const startX = cx - ((barCount - 1) * barSpacing) / 2;
        const energy = currentState === 'listening' ? smoothInput : smoothOutput;
        const bins = outputFreqBinsRef.current;

        for (let b = 0; b < barCount; b++) {
          const binEnergy =
            currentState === 'speaking'
              ? Math.max(energy, bins[(b * 5) % bins.length] / 255)
              : energy;
          const centerWeight = 1 - Math.abs(b - 2) * 0.22;
          const barHeight = Math.max(8, 10 + binEnergy * 42 * centerWeight);
          const bx = startX + b * barSpacing;
          const by = cy - barHeight / 2;

          ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
          ctx.beginPath();
          ctx.roundRect(bx - 2.5, by, 5, barHeight, 2.5);
          ctx.fill();
        }
      } else {
        // Subtle idle emblem lines inside the orb
        const barHeights = [14, 24, 34, 24, 14];
        const barSpacing = 11;
        const startX = cx - ((barHeights.length - 1) * barSpacing) / 2;
        for (let b = 0; b < barHeights.length; b++) {
          const h = barHeights[b] + Math.sin(phase * 1.1 + b * 0.6) * 2;
          const bx = startX + b * barSpacing;
          const by = cy - h / 2;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
          ctx.beginPath();
          ctx.roundRect(bx - 2.25, by, 4.5, h, 2.25);
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [inputLevelRef, outputFreqBinsRef, outputLevelRef]);

  return (
    <div className={`relative flex items-center justify-center ${state === 'idle' ? 'orb-idle-float' : ''}`}>
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-label={STATE_ARIA_LABEL[state]}
        data-testid="voice-orb-button"
        data-orb-state={state}
        className="group relative flex items-center justify-center w-44 h-44 sm:w-52 sm:h-52 lg:w-56 lg:h-56 rounded-full focus:outline-none focus-visible:ring-4 focus-visible:ring-[#FF9933]/70 transition-transform duration-200 active:scale-[0.98] disabled:opacity-60 cursor-pointer"
      >
        <canvas
          ref={canvasRef}
          className="w-full h-full pointer-events-none"
          aria-hidden="true"
        />
      </button>
    </div>
  );
};
