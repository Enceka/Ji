import React from 'react';

export function isImageIcon(icon?: string | null): boolean {
  return Boolean(icon && icon.startsWith('data:image/'));
}

export function TopicIcon({
  icon,
  size = 20,
}: {
  icon?: string | null;
  size?: number;
}) {
  const val = icon && icon.trim().length > 0 ? icon : '✦';
  if (isImageIcon(val)) {
    return (
      <img
        src={val}
        alt=""
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(4, Math.round(size * 0.28)),
          objectFit: 'cover',
          display: 'inline-block',
          verticalAlign: 'middle',
          flexShrink: 0,
        }}
      />
    );
  }
  return <span style={{ fontSize: Math.round(size * 0.85), lineHeight: 1 }}>{val}</span>;
}

export async function compressImageFileToDataUri(file: File, maxDim = 96): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('图片格式不受支持'));
    el.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = maxDim;
  canvas.height = maxDim;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  const side = Math.min(img.width, img.height);
  const sx = (img.width - side) / 2;
  const sy = (img.height - side) / 2;
  ctx.drawImage(img, sx, sy, side, side, 0, 0, maxDim, maxDim);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export function defaultSeverityLabels(scale: number): string[] {
  if (scale <= 1) return [];
  if (scale === 2) return ['轻度', '明显'];
  if (scale === 3) return ['轻微', '中度', '严重'];
  if (scale === 4) return ['轻微', '中度', '较重', '严重'];
  return ['轻微', '偏轻', '中度', '较重', '严重'];
}
