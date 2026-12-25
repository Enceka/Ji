import React, { useEffect, useRef, useState } from 'react';

const symbols = [
  'M8 3h8q4 0 4 4v10q0 4-4 4H8q-4 0-4-4V7q0-4 4-4ZM8 9h8M8 14h5',
  'M7 5h10q4 0 4 4v8q0 4-4 4H7q-4 0-4-4V9q0-4 4-4ZM4 10h16M8 3v4m8-4v4M8 15h2',
  'M5 19v-7m7 7V4m7 15V8',
  'M3 8h3m6 0h9M3 16h10m6 0h2M6 8a3 3 0 1 0 6 0 3 3 0 1 0-6 0M13 16a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
];

// Encode the inward normal of a rounded bevel. Mid-gray leaves the center undistorted.
function displacementMap(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const map = ctx.createImageData(width, height);
  const radius = height / 2;
  const bevel = Math.min(18, radius * 0.68);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - Math.max(radius, Math.min(width - radius, x + 0.5));
      const dy = y + 0.5 - radius;
      const distance = Math.hypot(dx, dy);
      const t = Math.max(0, Math.min(1, 1 - (radius - distance) / bevel));
      const slope = t ** 2.6 / Math.hypot((1 - t ** 3.6) ** 0.72, t ** 2.6);
      const gain = 127 * slope / Math.max(distance, 0.001);
      const i = 4 * (y * width + x);
      map.data[i] = 128 - dx * gain;
      map.data[i + 1] = 128 - dy * gain;
      map.data[i + 3] = 255;
    }
  }
  ctx.putImageData(map, 0, 0);
  return canvas.toDataURL();
}

type DockProps = {
  labels: string[];
  current: number;
  select: (index: number) => void;
};

export function GlassDock({ labels, current, select }: DockProps) {
  const dock = useRef<HTMLElement>(null);
  const gesture = useRef<{ id: number; start: number; position?: number } | null>(null);
  const [drag, setDrag] = useState<number>();
  const [map, setMap] = useState<string>();

  useEffect(() => {
    const node = dock.current;
    if (!node || !window.ResizeObserver || !CSS.supports('backdrop-filter', 'url(#dock-lens)')) return;
    const transparency = matchMedia('(prefers-reduced-transparency: reduce)');
    const update = () => {
      const { offsetWidth, offsetHeight } = node;
      setMap(offsetWidth && offsetHeight && !transparency.matches
        ? displacementMap(offsetWidth, offsetHeight) : undefined);
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    transparency.addEventListener('change', update);
    return () => {
      observer.disconnect();
      transparency.removeEventListener('change', update);
    };
  }, []);

  function move(event: React.PointerEvent<HTMLElement>) {
    const pointer = gesture.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    if (pointer.position === undefined && Math.abs(event.clientX - pointer.start) < 6) return;
    const nav = event.currentTarget;
    if (pointer.position === undefined) nav.setPointerCapture(pointer.id);
    const { left, width } = nav.getBoundingClientRect();
    const index = (event.clientX - left - 6) * labels.length / (width - 12) - 0.5;
    pointer.position = Math.max(0, Math.min(labels.length - 1, index));
    setDrag(pointer.position);
  }

  function finish(event: React.PointerEvent<HTMLElement>) {
    const pointer = gesture.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    gesture.current = null;
    setDrag(undefined);
    if (event.type === 'pointerup' && pointer.position !== undefined) {
      select(Math.round(pointer.position));
    }
  }

  const position = drag ?? current;
  return (
    <>
      {map && (
        <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
          <filter id="dock-lens" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage href={map} width="100%" height="100%" preserveAspectRatio="none" result="map" />
            <feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" scale="26" result="dispR" />
            <feColorMatrix in="dispR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="rChan" />
            <feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" scale="20" result="dispGB" />
            <feColorMatrix in="dispGB" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" result="gbChan" />
            <feBlend in="rChan" in2="gbChan" mode="screen" />
          </filter>
        </svg>
      )}
      <nav
        className="bottom-nav glass-dock"
        ref={dock}
        data-dragging={drag !== undefined}
        data-lens={map ? 'true' : undefined}
        style={{ '--position': position, '--lens': map ? 'url(#dock-lens)' : 'blur(0)' } as React.CSSProperties}
        onPointerDown={(event) => {
          if (event.isPrimary && event.button === 0) {
            const target = (event.target as Element).closest('button') ?? event.currentTarget;
            target.setPointerCapture(event.pointerId);
            gesture.current = { id: event.pointerId, start: event.clientX };
          }
        }}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget) finish(event);
        }}
      >
        {labels.map((label, index) => (
          <button
            key={label}
            aria-current={index === current ? 'page' : undefined}
            className={index === Math.round(position) ? 'tab-btn active' : 'tab-btn'}
            onClick={() => select(index)}
          >
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d={symbols[index]} />
            </svg>
            {label}
          </button>
        ))}
      </nav>
    </>
  );
}
