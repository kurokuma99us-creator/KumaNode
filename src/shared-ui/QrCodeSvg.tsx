/**
 * @file Pure React SVG QR code component powered by `uqr` `encode()` (no `dangerouslySetInnerHTML`).
 */
import { useMemo } from 'react';
import { encode } from 'uqr';

export function QrCodeSvg({ value }: { value: string }) {
  const { size, cells } = useMemo(() => {
    const result = encode(value, { border: 2 });
    const rects: { x: number; y: number }[] = [];
    for (let y = 0; y < result.data.length; y++) {
      const row = result.data[y];
      if (!row) continue;
      for (let x = 0; x < row.length; x++) {
        if (row[x]) rects.push({ x, y });
      }
    }
    return { size: result.size, cells: rects };
  }, [value]);

  return (
    <div className="qr-box">
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="裝置配對 QR Code">
        <rect width={size} height={size} fill="#ffffff" />
        {cells.map(cell => (
          <rect key={`${cell.x}-${cell.y}`} x={cell.x} y={cell.y} width={1} height={1} fill="#111827" />
        ))}
      </svg>
    </div>
  );
}
