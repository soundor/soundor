import { StyleSheet } from '@soundor/react';

/** The colors every part of the UI draws with. */
export const colors = {
  accent: '#ff5a1f',
  background: '#10121a',
  surface: '#171a24',
  raised: '#1f2330',
  track: '#2a2f3d',
  border: '#262a36',
  borderStrong: '#33384a',
  text: '#f2f4f7',
  muted: '#8b90a0',
  faint: '#5d6375',
} as const;

export const theme = StyleSheet.create({
  /** A ring when the keyboard brought focus here, not a click (CSS's :focus-visible). */
  focusRing: { outlineWidth: 2, outlineColor: colors.accent, outlineOffset: 3 },
});
