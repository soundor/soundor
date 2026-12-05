import { StyleSheet, useParameter, View } from '@soundor/react';
import { Line, Polyline, Rect, Svg } from '@soundor/react/svg';
import { useState } from 'react';
import { parameters } from 'soundor:parameters';

import { colors } from '../ui/theme';

/** Half the height of each bar at the lowest gain, before it grows. */
const BARS = [4, 9, 14, 8, 3];

/**
 * Soundor's mark, its bars following the gain: the UI reads the same
 * parameter the processor does.
 */
export function Logo() {
  const gain = useParameter(parameters.gain);
  const [hovered, setHovered] = useState(false);
  // How tall the bars are: 0 at the lowest gain, 1 at the highest.
  const level = parameters.gain.toNormalized(gain);
  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[styles.logo, hovered && styles.logoHovered]}
    >
      <Svg width={112} height={112} viewBox="6 6 108 108">
        <Rect x={6} y={6} width={108} height={108} rx={30} fill="#1b1e2a" />
        <Polyline points="38,42 24,60 38,78" {...chevron} />
        <Polyline points="82,42 96,60 82,78" {...chevron} />
        {BARS.map((half, index) => {
          const h = Math.max(0.5, half * (0.3 + level * 1.1));
          const x = 48 + index * 6;
          return (
            <Line
              key={x}
              x1={x}
              y1={60 - h}
              x2={x}
              y2={60 + h}
              stroke={colors.accent}
              strokeWidth={4.5}
              strokeLinecap="round"
            />
          );
        })}
      </Svg>
    </View>
  );
}

const chevron = {
  stroke: colors.text,
  strokeWidth: 7,
  fill: 'none',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

const styles = StyleSheet.create({
  logo: { borderRadius: 31, marginBottom: 16 },
  logoHovered: {
    boxShadow: [{ blur: 48, spread: 4, color: 'rgba(255, 90, 31, 0.45)' }],
  },
});
