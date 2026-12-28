import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function pixelProps(size: number, props: SVGProps<SVGSVGElement>) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'currentColor',
    shapeRendering: 'crispEdges' as const,
    'aria-hidden': true,
    ...props,
  };
}

export function CoinIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      <rect x="5" y="2" width="6" height="2" />
      <rect x="3" y="4" width="2" height="8" />
      <rect x="11" y="4" width="2" height="8" />
      <rect x="5" y="12" width="6" height="2" />
      <rect x="7" y="5" width="2" height="6" />
      <rect x="6" y="6" width="1" height="1" />
      <rect x="6" y="9" width="1" height="1" />
    </svg>
  );
}

export function StarIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      <rect x="7" y="1" width="2" height="3" />
      <rect x="6" y="4" width="4" height="2" />
      <rect x="2" y="6" width="12" height="2" />
      <rect x="4" y="8" width="8" height="2" />
      <rect x="5" y="10" width="6" height="2" />
      <rect x="3" y="12" width="3" height="2" />
      <rect x="10" y="12" width="3" height="2" />
    </svg>
  );
}

export function BuildIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      {/* Crisp pixel hammer */}
      <rect x="7" y="2" width="5" height="2" />
      <rect x="6" y="4" width="8" height="2" />
      <rect x="9" y="6" width="4" height="2" />
      <rect x="7" y="7" width="2" height="2" />
      <rect x="5" y="9" width="2" height="2" />
      <rect x="3" y="11" width="2" height="2" />
      <rect x="2" y="12" width="2" height="2" />
    </svg>
  );
}

export function StaffIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      {/* Captain / crew pixel silhouette */}
      <rect x="4" y="2" width="5" height="2" />
      <rect x="5" y="4" width="3" height="3" />
      <rect x="3" y="8" width="7" height="2" />
      <rect x="2" y="10" width="9" height="4" />
      <rect x="11" y="5" width="3" height="3" />
      <rect x="11" y="9" width="4" height="4" />
    </svg>
  );
}

export function EconomyIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      {/* Rising pixel bar chart / ledger */}
      <rect x="2" y="12" width="12" height="2" />
      <rect x="3" y="9" width="2" height="3" />
      <rect x="7" y="6" width="2" height="6" />
      <rect x="11" y="3" width="2" height="9" />
      <rect x="10" y="2" width="4" height="1" />
    </svg>
  );
}

export function LogisticsIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      {/* Crisp pixel maritime boat */}
      <rect x="7" y="2" width="2" height="4" />
      <rect x="5" y="5" width="6" height="3" />
      <rect x="2" y="8" width="12" height="2" />
      <rect x="3" y="10" width="10" height="2" />
      <rect x="2" y="13" width="3" height="1" />
      <rect x="6" y="13" width="4" height="1" />
      <rect x="11" y="13" width="3" height="1" />
    </svg>
  );
}

export function TrophyIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      {/* Pixel trophy / goal cup */}
      <rect x="4" y="2" width="8" height="2" />
      <rect x="2" y="3" width="2" height="4" />
      <rect x="12" y="3" width="2" height="4" />
      <rect x="4" y="4" width="8" height="4" />
      <rect x="5" y="8" width="6" height="2" />
      <rect x="7" y="10" width="2" height="2" />
      <rect x="4" y="12" width="8" height="2" />
    </svg>
  );
}

export function SettingsIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      {/* Crisp pixel gear */}
      <rect x="7" y="1" width="2" height="3" />
      <rect x="7" y="12" width="2" height="3" />
      <rect x="1" y="7" width="3" height="2" />
      <rect x="12" y="7" width="3" height="2" />
      <rect x="3" y="3" width="2" height="2" />
      <rect x="11" y="3" width="2" height="2" />
      <rect x="3" y="11" width="2" height="2" />
      <rect x="11" y="11" width="2" height="2" />
      <rect x="5" y="4" width="6" height="2" />
      <rect x="5" y="10" width="6" height="2" />
      <rect x="4" y="5" width="2" height="6" />
      <rect x="10" y="5" width="2" height="6" />
    </svg>
  );
}

export function CloseIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      <rect x="3" y="3" width="2" height="2" />
      <rect x="5" y="5" width="2" height="2" />
      <rect x="7" y="7" width="2" height="2" />
      <rect x="9" y="9" width="2" height="2" />
      <rect x="11" y="11" width="2" height="2" />
      <rect x="11" y="3" width="2" height="2" />
      <rect x="9" y="5" width="2" height="2" />
      <rect x="5" y="9" width="2" height="2" />
      <rect x="3" y="11" width="2" height="2" />
    </svg>
  );
}

export function FocusIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      <rect x="7" y="1" width="2" height="3" />
      <rect x="7" y="12" width="2" height="3" />
      <rect x="1" y="7" width="3" height="2" />
      <rect x="12" y="7" width="3" height="2" />
      <rect x="5" y="4" width="6" height="1" />
      <rect x="5" y="11" width="6" height="1" />
      <rect x="4" y="5" width="1" height="6" />
      <rect x="11" y="5" width="1" height="6" />
      <rect x="7" y="7" width="2" height="2" />
    </svg>
  );
}

export function BoltIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...pixelProps(size, props)}>
      <rect x="8" y="1" width="3" height="2" />
      <rect x="6" y="3" width="4" height="2" />
      <rect x="4" y="5" width="5" height="2" />
      <rect x="3" y="7" width="10" height="2" />
      <rect x="7" y="9" width="5" height="2" />
      <rect x="6" y="11" width="4" height="2" />
      <rect x="5" y="13" width="3" height="2" />
    </svg>
  );
}
