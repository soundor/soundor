import { Link, StyleSheet, Text, View } from '@soundor/react';

import { colors, theme } from '../ui/theme';

/** Where to read more: the link opens in the system's browser. */
export function Footer() {
  return (
    <View style={styles.footer}>
      <Text style={styles.text}>Learn more at</Text>
      <Link
        href="https://soundor.dev"
        style={({ hovered, focusVisible }) => [
          styles.link,
          hovered && styles.linkHovered,
          focusVisible && theme.focusRing,
        ]}
      >
        soundor.dev
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: 'row', gap: 4, marginTop: 16 },
  text: { color: colors.faint, fontSize: 12 },
  link: { color: colors.muted, fontSize: 12, borderRadius: 2 },
  linkHovered: { color: colors.accent },
});
