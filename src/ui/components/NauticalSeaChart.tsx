import type { Locale, PortId } from '../../types/state';
import { translate } from '../../i18n';
import styles from '../styles/panels.module.css';

interface NauticalSeaChartProps {
  locale: Locale;
  activePortId: PortId;
  selectedPortId: PortId;
  onSelectPort: (portId: PortId) => void;
}

interface ChartNode {
  id: PortId;
  x: number;
  y: number;
  stage: number;
  unlocked: boolean;
}

const CHART_NODES: ChartNode[] = [
  { id: 'nordhafen', x: 150, y: 118, stage: 1, unlocked: true },
  { id: 'fjordvik', x: 192, y: 60, stage: 2, unlocked: false },
  { id: 'deltastadt', x: 74, y: 146, stage: 4, unlocked: false },
  { id: 'solviento', x: 248, y: 158, stage: 3, unlocked: false },
  { id: 'borealis', x: 282, y: 50, stage: 5, unlocked: false },
];

export function NauticalSeaChart({
  locale,
  activePortId,
  selectedPortId,
  onSelectPort,
}: NauticalSeaChartProps) {
  return (
    <div className={styles.seaChartFrame}>
      <svg
        className={styles.seaChartSvg}
        viewBox="0 0 360 210"
        role="img"
        aria-label={translate(locale, 'world.title')}
      >
        <defs>
          <radialGradient id="seaGlow" cx="42%" cy="56%" r="65%">
            <stop offset="0%" stopColor="#194466" />
            <stop offset="100%" stopColor="#0b1f33" />
          </radialGradient>
        </defs>

        <rect width="360" height="210" fill="url(#seaGlow)" />

        {/* Nautical Latitude / Longitude Grid */}
        <g stroke="rgba(182, 208, 232, 0.14)" strokeWidth="0.7">
          <line x1="0" y1="52" x2="360" y2="52" />
          <line x1="0" y1="105" x2="360" y2="105" />
          <line x1="0" y1="158" x2="360" y2="158" />
          <line x1="90" y1="0" x2="90" y2="210" />
          <line x1="180" y1="0" x2="180" y2="210" />
          <line x1="270" y1="0" x2="270" y2="210" />
        </g>

        {/* Stylized Coastline Silhouettes */}
        <path
          d="M0 118 Q44 102 88 134 T158 112 Q186 92 212 62 Q232 32 288 26 L360 22 L360 0 L0 0 Z"
          fill="#1b3549"
          stroke="rgba(233, 185, 73, 0.25)"
          strokeWidth="1"
        />
        <path
          d="M210 210 Q245 162 292 164 T360 144 L360 210 Z"
          fill="#183042"
          stroke="rgba(233, 185, 73, 0.2)"
          strokeWidth="1"
        />

        {/* Compass Rose Watermark */}
        <g transform="translate(42, 42)" stroke="rgba(233, 185, 73, 0.35)" fill="none">
          <circle r="18" strokeWidth="0.9" />
          <path d="M0 -22 L4 -4 L22 0 L4 4 L0 22 L-4 4 L-22 0 L-4 -4 Z" strokeWidth="0.9" />
          <text x="0" y="-25" textAnchor="middle" fill="rgba(233, 185, 73, 0.65)" fontSize="8" fontWeight="700">
            N
          </text>
        </g>

        {/* Shipping Lanes from Nordhafen */}
        <g stroke="rgba(233, 185, 73, 0.42)" strokeWidth="1.2" strokeDasharray="4 4" fill="none">
          <path d="M150 118 Q172 90 192 60" />
          <path d="M150 118 Q112 134 74 146" />
          <path d="M150 118 Q200 144 248 158" />
          <path d="M192 60 Q238 52 282 50" />
        </g>

        {/* Interactive Port Waypoints */}
        {CHART_NODES.map((node) => {
          const isActive = node.id === activePortId;
          const isSelected = node.id === selectedPortId;
          const label = translate(locale, `app.portName.${node.id}`);
          return (
            <g
              key={node.id}
              transform={`translate(${node.x}, ${node.y})`}
              onClick={() => onSelectPort(node.id)}
              className={styles.seaChartNode}
            >
              {isSelected && (
                <circle r="14" fill="none" stroke="#e9b949" strokeWidth="1.6" strokeDasharray="3 2" />
              )}
              <circle
                r={isActive ? 7.5 : 5.5}
                fill={isActive ? '#38c98f' : '#6c849c'}
                stroke={isSelected ? '#ffffff' : '#0b1f33'}
                strokeWidth="2"
              />
              <text
                x="0"
                y="21"
                textAnchor="middle"
                fill={isActive ? '#eef4fa' : '#9eb5cc'}
                fontSize="10"
                fontWeight={isActive || isSelected ? '700' : '600'}
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
