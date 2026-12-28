import styles from '../styles/panels.module.css';

interface SparklineSvgProps {
  netSeries: number[];
  opexSeries: number[];
  ariaLabel: string;
}

function toPolyline(values: number[], minVal: number, maxVal: number, width: number, height: number): string {
  if (values.length === 0) return '';
  const span = Math.max(1, maxVal - minVal);
  const padY = 6;
  const usableH = height - padY * 2;
  if (values.length === 1) {
    const y = height - padY - (((values[0] ?? 0) - minVal) / span) * usableH;
    return `0,${y.toFixed(1)} ${width},${y.toFixed(1)}`;
  }
  return values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * width;
      const y = height - padY - ((v - minVal) / span) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function SparklineSvg({ netSeries, opexSeries, ariaLabel }: SparklineSvgProps) {
  const width = 320;
  const height = 64;
  const all = [...netSeries, ...opexSeries, 0];
  const minVal = Math.min(...all);
  const maxVal = Math.max(...all, minVal + 10);
  const span = Math.max(1, maxVal - minVal);
  const zeroY = height - 6 - ((0 - minVal) / span) * (height - 12);

  const netPts = toPolyline(netSeries, minVal, maxVal, width, height);
  const opexPts = toPolyline(opexSeries, minVal, maxVal, width, height);

  return (
    <div className={styles.sparklineWrap}>
      <svg
        className={styles.sparklineSvg}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={ariaLabel}
      >
        <line
          x1={0}
          x2={width}
          y1={zeroY}
          y2={zeroY}
          stroke="var(--border-strong)"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        {opexPts && (
          <polyline
            fill="none"
            stroke="var(--status-bottleneck)"
            strokeWidth={1.8}
            strokeDasharray="4 3"
            points={opexPts}
          />
        )}
        {netPts && (
          <polyline
            fill="none"
            stroke="var(--status-optimal)"
            strokeWidth={2.2}
            points={netPts}
          />
        )}
      </svg>
    </div>
  );
}
