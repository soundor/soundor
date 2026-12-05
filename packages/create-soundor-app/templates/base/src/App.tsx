// The plugin's UI: a React app, bundled by `soundor dev` / `soundor build` and
// run inside the plugin view by Soundor's runtime (no browser, no DOM).
//
// Edit it and save: `soundor dev` reloads the view with your changes.

import {
  Link,
  Pressable,
  StyleSheet,
  Text,
  useParameter,
  View,
} from '@soundor/react';
import { Line, Polyline, Rect, Svg } from '@soundor/react/svg';
import { useRef, useState } from 'react';
import { parameters } from 'soundor:parameters';
import type { KeyboardEvent, PointerEvent, WheelEvent } from 'soundor:ui';

const ACCENT = '#ff5a1f';
const clamp = (normalized: number) => Math.min(1, Math.max(0, normalized));

export function App() {
  return (
    <View style={styles.root}>
      <Logo />
      <Text style={styles.title}>Soundor + React + Rust</Text>
      <Text style={styles.subtitle}>Gain Example</Text>
      <GainCard />
      <View style={styles.hints}>
        <Hint parts={['Edit', 'src/App.tsx', 'and save to see your changes']} />
        <Hint parts={['The sound is processed in', 'lib/src/processor.rs']} />
      </View>
      <View style={styles.footer}>
        <Text style={styles.footerText}>Learn more at</Text>
        <Link
          href="https://soundor.dev"
          style={({ hovered, focusVisible }) => [
            styles.footerLink,
            hovered && styles.footerLinkHovered,
            focusVisible && styles.focusRing,
          ]}
        >
          soundor.dev
        </Link>
      </View>
    </View>
  );
}

/**
 * Soundor's mark, its bars following the gain: the UI reads the same
 * parameter the processor does.
 */
function Logo() {
  const gain = useParameter(parameters.gain);
  const [hovered, setHovered] = useState(false);
  // How tall the bars are: 0 at the lowest gain, 1 at the highest.
  const level = parameters.gain.toNormalized(gain);
  const bars = [4, 9, 14, 8, 3];
  return (
    <View
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[styles.logo, hovered && styles.logoHovered]}
    >
      <Svg width={112} height={112} viewBox="6 6 108 108">
        <Rect x={6} y={6} width={108} height={108} rx={30} fill="#1b1e2a" />
        <Polyline
          points="38,42 24,60 38,78"
          stroke="#f2f4f7"
          strokeWidth={7}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Polyline
          points="82,42 96,60 82,78"
          stroke="#f2f4f7"
          strokeWidth={7}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {bars.map((half, index) => {
          const h = Math.max(0.5, half * (0.3 + level * 1.1));
          const x = 48 + index * 6;
          return (
            <Line
              key={x}
              x1={x}
              y1={60 - h}
              x2={x}
              y2={60 + h}
              stroke={ACCENT}
              strokeWidth={4.5}
              strokeLinecap="round"
            />
          );
        })}
      </Svg>
    </View>
  );
}

/** The gain: drag the slider, scroll on it, or use the arrow keys. */
function GainCard() {
  const gain = useParameter(parameters.gain);
  // The slider works in the parameter's normalized position, 0 to 1.
  const position = parameters.gain.toNormalized(gain);
  const dragging = useRef(false);
  // A ring when the keyboard brought focus here, not a click (CSS's
  // :focus-visible).
  const [focusVisible, setFocusVisible] = useState(false);

  const setPosition = (next: number) =>
    parameters.gain.set(parameters.gain.fromNormalized(clamp(next)));
  const fromPointer = (event: PointerEvent) => {
    const rect = event.currentTarget!.getBoundingClientRect();
    setPosition((event.clientX - rect.x) / rect.width);
  };
  const nudge = (steps: number) => {
    parameters.gain.beginGesture();
    setPosition(position + steps / 72);
    parameters.gain.endGesture();
  };

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.label}>{parameters.gain.info.label}</Text>
        <Text style={styles.value}>{parameters.gain.format(gain)}</Text>
      </View>
      <View
        focusable
        accessibilityRole="adjustable"
        accessibilityLabel={parameters.gain.info.label}
        accessibilityValue={{
          min: 0,
          max: 1,
          now: position,
          text: parameters.gain.format(gain),
        }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => {
          if (event.actionName === 'increment') nudge(1);
          if (event.actionName === 'decrement') nudge(-1);
        }}
        style={[styles.slider, focusVisible && styles.focusRing]}
        onFocusVisibleChange={(event) => setFocusVisible(event.focusVisible)}
        onPointerDown={(event: PointerEvent) => {
          if (event.button !== 0) return;
          // Keeps the pointer's events here until it is released, also
          // where it leaves the slider.
          event.preventDefault();
          // preventDefault() also keeps the press from focusing it: the
          // arrow keys work after a click.
          event.currentTarget!.focus();
          dragging.current = true;
          parameters.gain.beginGesture();
          fromPointer(event);
        }}
        onPointerMove={(event: PointerEvent) => {
          if (dragging.current) fromPointer(event);
        }}
        onPointerUp={() => {
          if (!dragging.current) return;
          dragging.current = false;
          parameters.gain.endGesture();
        }}
        onWheel={(event: WheelEvent) => {
          event.preventDefault();
          nudge(-Math.sign(event.deltaY));
        }}
        onKeyDown={(event: KeyboardEvent) => {
          const step = event.shiftKey ? 6 : 1;
          if (event.key === 'ArrowRight' || event.key === 'ArrowUp')
            nudge(step);
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown')
            nudge(-step);
          else return;
          event.preventDefault();
        }}
      >
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${position * 100}%` }]} />
        </View>
        <View style={[styles.thumb, { left: `${position * 100}%` }]} />
      </View>
      <View style={styles.cardFooter}>
        <Text style={styles.caption}>Drag, scroll or use the arrow keys</Text>
        <Pressable
          onPress={() => parameters.gain.set(parameters.gain.info.default)}
          style={({ pressed, hovered, focusVisible }) => [
            styles.button,
            hovered && styles.buttonHovered,
            focusVisible && styles.focusRing,
            pressed && styles.buttonPressed,
          ]}
        >
          <Text style={styles.buttonLabel}>Reset</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** A line of text whose odd parts are file names. */
function Hint({ parts }: { readonly parts: readonly string[] }) {
  return (
    <View style={styles.hint}>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <View key={index} style={styles.code}>
            <Text style={styles.codeText}>{part}</Text>
          </View>
        ) : (
          <Text key={index} style={styles.hintText}>
            {part}
          </Text>
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 24,
    backgroundColor: '#10121a',
  },
  logo: { borderRadius: 31, marginBottom: 16 },
  logoHovered: {
    boxShadow: [{ blur: 48, spread: 4, color: 'rgba(255, 90, 31, 0.45)' }],
  },
  title: { color: '#f2f4f7', fontSize: 36, fontWeight: 'bold' },
  subtitle: { color: '#8b90a0', fontSize: 14, letterSpacing: 1 },
  card: {
    width: 360,
    gap: 16,
    marginTop: 24,
    padding: 24,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#262a36',
    backgroundColor: '#171a24',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: { color: '#8b90a0', fontSize: 14 },
  value: { color: '#f2f4f7', fontSize: 24, fontWeight: 'bold' },
  slider: {
    height: 24,
    justifyContent: 'center',
    borderRadius: 12,
    cursor: 'pointer',
  },
  focusRing: { outlineWidth: 2, outlineColor: ACCENT, outlineOffset: 3 },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#2a2f3d',
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: ACCENT },
  thumb: {
    position: 'absolute',
    width: 18,
    height: 18,
    marginLeft: -9,
    borderRadius: 9,
    backgroundColor: '#f2f4f7',
    boxShadow: [{ offsetY: 1, blur: 4, color: 'rgba(0, 0, 0, 0.5)' }],
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  caption: { color: '#5d6375', fontSize: 12 },
  button: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#33384a',
    backgroundColor: '#1f2330',
  },
  buttonHovered: { borderColor: ACCENT },
  buttonPressed: { backgroundColor: '#2a2f3d' },
  buttonLabel: { color: '#f2f4f7', fontSize: 13 },
  hints: { alignItems: 'center', gap: 8, marginTop: 24 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hintText: { color: '#8b90a0', fontSize: 14 },
  code: {
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    backgroundColor: '#1f2330',
  },
  codeText: { color: '#f2f4f7', fontSize: 13 },
  footer: { flexDirection: 'row', gap: 4, marginTop: 16 },
  footerText: { color: '#5d6375', fontSize: 12 },
  footerLink: { color: '#8b90a0', fontSize: 12, borderRadius: 2 },
  footerLinkHovered: { color: ACCENT },
});
