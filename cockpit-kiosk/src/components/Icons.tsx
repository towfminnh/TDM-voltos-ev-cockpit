import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

/**
 * Geometric TDM industrial monogram mark.
 * Uses pure flat geometry with restrained Vermilion accent bar.
 */
export const TdmMark: React.FC<{ height?: number }> = ({ height = 16 }) => (
  <svg
    height={height}
    viewBox="0 0 28 18"
    fill="none"
    aria-hidden="true"
    style={{ display: 'block', flexShrink: 0 }}
  >
    {/* Top horizontal crossbar (T) */}
    <rect x="0" y="0" width="12" height="3.2" fill="currentColor" />
    {/* Vertical stem (T) */}
    <rect x="4.4" y="0" width="3.2" height="18" fill="currentColor" />
    {/* Angled precision bar (TDM Vermilion signature) */}
    <polygon points="15.5,0 20,0 13.5,18 9,18" fill="var(--brand-vermilion)" />
    {/* Vertical bar (D/M structural edge) */}
    <rect x="21.5" y="0" width="3.2" height="18" fill="currentColor" />
    <rect x="24.7" y="14.8" width="3.3" height="3.2" fill="currentColor" />
  </svg>
);

export const SunIcon: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="4" />
    <line x1="12" y1="2.5" x2="12" y2="5.5" />
    <line x1="12" y1="18.5" x2="12" y2="21.5" />
    <line x1="2.5" y1="12" x2="5.5" y2="12" />
    <line x1="18.5" y1="12" x2="21.5" y2="12" />
    <line x1="5.3" y1="5.3" x2="7.4" y2="7.4" />
    <line x1="16.6" y1="16.6" x2="18.7" y2="18.7" />
    <line x1="18.7" y1="5.3" x2="16.6" y2="7.4" />
    <line x1="7.4" y1="16.6" x2="5.3" y2="18.7" />
  </svg>
);

export const MoonIcon: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" />
  </svg>
);

export const LockIcon: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <rect x="4" y="10.5" width="16" height="10.5" rx="1" />
    <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
    <line x1="12" y1="14.5" x2="12" y2="17" />
  </svg>
);

export const SettingsGearIcon: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2.5v2.75M12 18.75v2.75M2.5 12h2.75M18.75 12h2.75M5.3 5.3l1.95 1.95M16.75 16.75l1.95 1.95M18.7 5.3l-1.95 1.95M7.25 16.75L5.3 18.7" />
    <circle cx="12" cy="12" r="6.8" />
  </svg>
);

export const SlidersIcon: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <line x1="4" y1="6" x2="20" y2="6" />
    <line x1="4" y1="12" x2="20" y2="12" />
    <line x1="4" y1="18" x2="20" y2="18" />
    <rect x="7" y="4" width="3.5" height="4" fill="var(--bg-surface)" />
    <rect x="14" y="10" width="3.5" height="4" fill="var(--bg-surface)" />
    <rect x="9" y="16" width="3.5" height="4" fill="var(--bg-surface)" />
  </svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ size = 13, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <polyline points="15 5 8 12 15 19" />
  </svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size = 13, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <polyline points="9 5 16 12 9 19" />
  </svg>
);

export const ShieldCheckIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <path d="M12 3l7.5 3v6c0 5-3.2 8.2-7.5 9.5C7.7 20.2 4.5 17 4.5 12V6L12 3z" />
    <polyline points="8.5 12 11 14.5 15.8 9.5" />
  </svg>
);

export const ZapIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <polygon points="13 2 4 13.5 11.5 13.5 10.5 22 20 10.5 12.5 10.5 13 2" />
  </svg>
);

export const CompassIcon: React.FC<IconProps> = ({ size = 28, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <polygon points="12 2.5 20.5 21 12 16.5 3.5 21 12 2.5" />
  </svg>
);

export const AlertTriangleIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    aria-hidden="true"
  >
    <path d="M12 3L2 20.5h20L12 3z" />
    <line x1="12" y1="9.5" x2="12" y2="14" />
    <line x1="12" y1="17" x2="12" y2="17.2" />
  </svg>
);
