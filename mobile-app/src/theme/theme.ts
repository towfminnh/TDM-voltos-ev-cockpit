/**
 * TDM Precision Instrument Design System Tokens
 * Night Mode: Matte Anodized Graphite + Signal Vermilion (#E8501A) + Sage Teal (#18A97C)
 * ISO 2575 Mandatory Safety Tell-Tales: Red #DC2626 / Amber #D97706 / Green #16A34A / Blue #2563EB
 */

import { Platform, type TextStyle } from 'react-native';

export const TDM_COLORS = {
  // Core anodized graphite surfaces
  bg: '#0E1013',
  canvas: '#0E1013',
  surface: '#14171C',
  surfaceElevated: '#1B1F26',
  surfaceSoft: '#1E232B',

  // Structural 1px architectural hairlines
  border: '#262B34',
  borderStrong: '#343B47',
  borderActive: '#E8501A',

  // Optical typography
  textPrimary: '#F2F1EC',
  textSecondary: '#9CA3AF',
  textMuted: '#626975',

  // TDM Brand & Drive Mode accents (restrained industrial discipline)
  vermilion: '#E8501A',
  vermilionDark: '#26130C',
  vermilionBorder: '#7A2A10',

  sageTeal: '#18A97C',
  sageTealDark: '#0D211B',
  sageTealBorder: '#175946',

  slateOptical: '#E6E8EC',

  // ISO 2575 Mandatory Safety Tell-Tales (never altered)
  isoRed: '#DC2626',
  isoRedDark: '#240F10',
  isoRedBorder: '#7F1D1D',
  isoRedText: '#FCA5A5',

  isoAmber: '#D97706',
  isoAmberDark: '#24180A',
  isoAmberBorder: '#78350F',
  isoAmberText: '#FCD34D',

  isoGreen: '#16A34A',
  isoGreenDark: '#0E2014',
  isoGreenBorder: '#14532D',

  isoBlue: '#2563EB',
  isoBlueDark: '#101A30',
  isoBlueBorder: '#1E3A8A',

  white: '#F2F1EC',
} as const;

export const TDM_SPACING = {
  xs: 6,
  sm: 10,
  md: 16,
  lg: 20,
  xl: 28,
} as const;

export const TDM_RADIUS = {
  xs: 4,
  sm: 6,
  md: 8,
  lg: 10,
  pill: 4,
} as const;

export const TDM_MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  web: "'IBM Plex Mono', 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
  default: 'monospace',
});

export const TABULAR_NUMS: TextStyle = {
  fontVariant: ['tabular-nums'],
  fontFamily: TDM_MONO_FONT,
};

// Backward-compatible aliases kept for safe migration of existing imports
export const VOLTOS_COLORS = {
  ...TDM_COLORS,
  voltGreen: TDM_COLORS.sageTeal,
  voltGreenDark: TDM_COLORS.sageTealDark,
  voltGreenBorder: TDM_COLORS.sageTealBorder,
  evCyan: TDM_COLORS.slateOptical,
  evCyanDark: TDM_COLORS.surfaceElevated,
  amber: TDM_COLORS.isoAmber,
  amberDark: TDM_COLORS.isoAmberDark,
  danger: TDM_COLORS.isoRed,
  dangerDark: TDM_COLORS.isoRedDark,
  dangerBorder: TDM_COLORS.isoRedBorder,
} as const;

export const VOLTOS_SPACING = TDM_SPACING;
export const VOLTOS_RADIUS = TDM_RADIUS;
