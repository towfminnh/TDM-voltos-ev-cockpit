/**
 * TDM Precision Instrument — Shared Industrial UI Primitives
 * Zero external SVG dependencies; rendered with crisp flat hairline View geometry.
 * Runs identically on iOS, Android (Expo Go), and React Native Web.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TABULAR_NUMS, TDM_COLORS, TDM_RADIUS } from '../theme/theme';
import type { AppTab } from '../types/voltos';

export interface TdmMonogramProps {
  compact?: boolean;
  subtitle?: string;
}

export const TdmMonogram: React.FC<TdmMonogramProps> = ({ compact = false, subtitle }) => (
  <View style={styles.monogramWrap}>
    <View style={[styles.monogramPlate, compact && styles.monogramPlateCompact]}>
      <View style={[styles.monogramSlash, compact && styles.monogramSlashCompact]} />
      <Text style={[styles.monogramGlyph, compact && styles.monogramGlyphCompact]}>TDM</Text>
    </View>
    {subtitle ? (
      <View style={styles.monogramMeta}>
        <Text style={styles.monogramWordmark}>TDM</Text>
        <Text style={styles.monogramSubtitle}>{subtitle}</Text>
      </View>
    ) : null}
  </View>
);

export type StatusTone = 'teal' | 'vermilion' | 'amber' | 'red' | 'neutral' | 'blue';

export interface StatusTagProps {
  label: string;
  tone?: StatusTone;
  withDot?: boolean;
}

export const StatusTag: React.FC<StatusTagProps> = ({
  label,
  tone = 'neutral',
  withDot = false,
}) => {
  const palette = TONE_STYLES[tone];
  return (
    <View style={[styles.statusTag, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      {withDot ? <View style={[styles.statusDot, { backgroundColor: palette.fg }]} /> : null}
      <Text style={[styles.statusTagText, { color: palette.fg }]}>{label}</Text>
    </View>
  );
};

const TONE_STYLES: Record<StatusTone, { bg: string; border: string; fg: string }> = {
  teal: {
    bg: TDM_COLORS.sageTealDark,
    border: TDM_COLORS.sageTealBorder,
    fg: TDM_COLORS.sageTeal,
  },
  vermilion: {
    bg: TDM_COLORS.vermilionDark,
    border: TDM_COLORS.vermilionBorder,
    fg: TDM_COLORS.vermilion,
  },
  amber: {
    bg: TDM_COLORS.isoAmberDark,
    border: TDM_COLORS.isoAmberBorder,
    fg: TDM_COLORS.isoAmberText,
  },
  red: {
    bg: TDM_COLORS.isoRedDark,
    border: TDM_COLORS.isoRedBorder,
    fg: TDM_COLORS.isoRedText,
  },
  blue: {
    bg: TDM_COLORS.isoBlueDark,
    border: TDM_COLORS.isoBlueBorder,
    fg: '#93C5FD',
  },
  neutral: {
    bg: TDM_COLORS.surfaceElevated,
    border: TDM_COLORS.borderStrong,
    fg: TDM_COLORS.textSecondary,
  },
};

export interface SegmentedSocBarProps {
  socPct: number;
  segments?: number;
  showScale?: boolean;
}

export const SegmentedSocBar: React.FC<SegmentedSocBarProps> = ({
  socPct,
  segments = 20,
  showScale = true,
}) => {
  const clamped = Math.max(0, Math.min(100, socPct));
  const filledCount = Math.round((clamped / 100) * segments);
  const fillColor =
    clamped <= 20
      ? TDM_COLORS.isoRed
      : clamped <= 40
      ? TDM_COLORS.isoAmber
      : TDM_COLORS.sageTeal;

  return (
    <View>
      <View style={styles.socRow}>
        {Array.from({ length: segments }).map((_, index) => {
          const active = index < filledCount;
          return (
            <View
              key={index}
              style={[
                styles.socSegment,
                {
                  backgroundColor: active ? fillColor : TDM_COLORS.surfaceElevated,
                  borderColor: active ? fillColor : TDM_COLORS.border,
                },
              ]}
            />
          );
        })}
      </View>
      {showScale ? (
        <View style={styles.socScaleRow}>
          <Text style={styles.socScaleText}>0</Text>
          <Text style={styles.socScaleText}>25</Text>
          <Text style={styles.socScaleText}>50</Text>
          <Text style={styles.socScaleText}>75</Text>
          <Text style={styles.socScaleText}>100%</Text>
        </View>
      ) : null}
    </View>
  );
};

export interface TabIconProps {
  tab: AppTab;
  active: boolean;
}

export const TabIcon: React.FC<TabIconProps> = ({ tab, active }) => {
  const stroke = active ? TDM_COLORS.textPrimary : TDM_COLORS.textMuted;
  const accent = active ? TDM_COLORS.vermilion : TDM_COLORS.textMuted;

  if (tab === 'vehicle') {
    return (
      <View style={styles.iconFrame}>
        <View style={[styles.gaugeOuter, { borderColor: stroke }]}>
          <View style={[styles.gaugeNeedle, { backgroundColor: accent }]} />
          <View style={[styles.gaugeHub, { backgroundColor: stroke }]} />
        </View>
      </View>
    );
  }

  if (tab === 'navigation') {
    return (
      <View style={styles.iconFrame}>
        <View style={[styles.navDiamond, { borderColor: stroke }]}>
          <View style={[styles.navCore, { backgroundColor: accent }]} />
        </View>
      </View>
    );
  }

  if (tab === 'warranty') {
    return (
      <View style={styles.iconFrame}>
        <View style={[styles.certBox, { borderColor: stroke }]}>
          <View style={[styles.certLineAccent, { backgroundColor: accent }]} />
          <View style={[styles.certLine, { backgroundColor: stroke }]} />
          <View style={[styles.certLineShort, { backgroundColor: stroke }]} />
        </View>
      </View>
    );
  }

  // profile
  return (
    <View style={styles.iconFrame}>
      <View style={styles.sliderRow}>
        <View style={[styles.sliderTrack, { backgroundColor: stroke }]} />
        <View style={[styles.sliderThumb, { backgroundColor: accent }]} />
      </View>
      <View style={styles.sliderRow}>
        <View style={[styles.sliderThumbLeft, { backgroundColor: stroke }]} />
        <View style={[styles.sliderTrack, { backgroundColor: stroke }]} />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  monogramWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  monogramPlate: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: TDM_COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: TDM_COLORS.borderStrong,
    borderRadius: TDM_RADIUS.xs,
    paddingRight: 10,
    overflow: 'hidden',
    height: 32,
  },
  monogramPlateCompact: {
    height: 24,
    paddingRight: 7,
  },
  monogramSlash: {
    width: 4,
    height: '100%',
    backgroundColor: TDM_COLORS.vermilion,
    marginRight: 8,
  },
  monogramSlashCompact: {
    width: 3,
    marginRight: 6,
  },
  monogramGlyph: {
    color: TDM_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 2.2,
  },
  monogramGlyphCompact: {
    fontSize: 10,
    letterSpacing: 1.8,
  },
  monogramMeta: {
    justifyContent: 'center',
  },
  monogramWordmark: {
    color: TDM_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 2,
    lineHeight: 15,
  },
  monogramSubtitle: {
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.3,
    lineHeight: 12,
  },
  statusTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: TDM_RADIUS.xs,
    borderWidth: 1,
  },
  statusDot: {
    width: 5,
    height: 5,
    borderRadius: 1,
  },
  statusTagText: {
    ...TABULAR_NUMS,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  socRow: {
    flexDirection: 'row',
    gap: 3,
    height: 12,
  },
  socSegment: {
    flex: 1,
    borderRadius: 1,
    borderWidth: 1,
  },
  socScaleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 5,
  },
  socScaleText: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  iconFrame: {
    width: 20,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  gaugeOuter: {
    width: 18,
    height: 13,
    borderWidth: 1.5,
    borderRadius: 2,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 2,
  },
  gaugeNeedle: {
    width: 2,
    height: 6,
    marginBottom: 0,
    transform: [{ rotate: '28deg' }, { translateX: 1 }],
  },
  gaugeHub: {
    width: 3,
    height: 2,
  },
  navDiamond: {
    width: 11,
    height: 11,
    borderWidth: 1.5,
    borderRadius: 1,
    transform: [{ rotate: '45deg' }],
    alignItems: 'center',
    justifyContent: 'center',
  },
  navCore: {
    width: 3,
    height: 3,
  },
  certBox: {
    width: 14,
    height: 14,
    borderWidth: 1.5,
    borderRadius: 2,
    padding: 2,
    justifyContent: 'space-between',
  },
  certLineAccent: {
    width: 7,
    height: 1.5,
  },
  certLine: {
    width: '100%',
    height: 1.5,
  },
  certLineShort: {
    width: 5,
    height: 1.5,
  },
  sliderRow: {
    width: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginVertical: 2,
  },
  sliderTrack: {
    flex: 1,
    height: 1.5,
  },
  sliderThumb: {
    width: 4,
    height: 4,
    borderRadius: 1,
  },
  sliderThumbLeft: {
    width: 4,
    height: 4,
    borderRadius: 1,
  },
});
