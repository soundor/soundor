import {
  Pressable,
  StyleSheet,
  Text,
  useParameter,
  View,
} from '@soundor/react';
import { parameters } from 'soundor:parameters';

import { colors, theme } from '../ui/theme';
import { GainSlider } from './gain-slider';

/** The gain: its value, the slider, and a button that resets it. */
export function GainCard() {
  const gain = useParameter(parameters.gain);
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={styles.label}>{parameters.gain.info.label}</Text>
        <Text style={styles.value}>{parameters.gain.format(gain)}</Text>
      </View>
      <GainSlider />
      <View style={styles.row}>
        <Text style={styles.caption}>Drag, scroll or use the arrow keys</Text>
        <Pressable
          accessibilityLabel={`Reset ${parameters.gain.info.label}`}
          onPress={() => parameters.gain.set(parameters.gain.info.default)}
          style={({ pressed, hovered, focusVisible }) => [
            styles.button,
            hovered && styles.buttonHovered,
            focusVisible && theme.focusRing,
            pressed && styles.buttonPressed,
          ]}
        >
          <Text style={styles.buttonLabel}>Reset</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: 360,
    gap: 16,
    marginTop: 24,
    padding: 24,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: { color: colors.muted, fontSize: 14 },
  value: { color: colors.text, fontSize: 24, fontWeight: 'bold' },
  caption: { color: colors.faint, fontSize: 12 },
  button: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.raised,
  },
  buttonHovered: { borderColor: colors.accent },
  buttonPressed: { backgroundColor: colors.track },
  buttonLabel: { color: colors.text, fontSize: 13 },
});
