import { StyleSheet, useParameter, View } from '@soundor/react';
import { useRef, useState } from 'react';
import { parameters } from 'soundor:parameters';
import type { KeyboardEvent, PointerEvent, WheelEvent } from 'soundor:ui';

import { colors, theme } from '../ui/theme';

/** How many arrow key presses cross the slider. */
const STEPS = 72;

const clamp = (normalized: number) => Math.min(1, Math.max(0, normalized));

/**
 * A slider for the gain: drag it, scroll on it, or use the arrow keys (with
 * Shift, bigger steps). Each drag or key press is one gesture, which the host
 * records as one edit.
 */
export function GainSlider() {
  const gain = useParameter(parameters.gain);
  // The slider works in the parameter's normalized position, 0 to 1.
  const position = parameters.gain.toNormalized(gain);
  const dragging = useRef(false);
  const [focusVisible, setFocusVisible] = useState(false);

  const setPosition = (next: number) =>
    parameters.gain.set(parameters.gain.fromNormalized(clamp(next)));
  const fromPointer = (event: PointerEvent) => {
    const rect = event.currentTarget!.getBoundingClientRect();
    setPosition((event.clientX - rect.x) / rect.width);
  };
  const nudge = (steps: number) => {
    parameters.gain.beginGesture();
    setPosition(position + steps / STEPS);
    parameters.gain.endGesture();
  };

  return (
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
      style={[styles.slider, focusVisible && theme.focusRing]}
      onFocusVisibleChange={(event) => setFocusVisible(event.focusVisible)}
      onPointerDown={(event: PointerEvent) => {
        if (event.button !== 0) return;
        // Keeps the pointer's events here until it is released, also where
        // it leaves the slider.
        event.preventDefault();
        // preventDefault() also keeps the press from focusing it: the arrow
        // keys work after a click.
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
        if (event.key === 'ArrowRight' || event.key === 'ArrowUp') nudge(step);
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
  );
}

const styles = StyleSheet.create({
  slider: {
    height: 24,
    justifyContent: 'center',
    borderRadius: 12,
    cursor: 'pointer',
  },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.track,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: colors.accent },
  thumb: {
    position: 'absolute',
    width: 18,
    height: 18,
    marginLeft: -9,
    borderRadius: 9,
    backgroundColor: colors.text,
    boxShadow: [{ offsetY: 1, blur: 4, color: 'rgba(0, 0, 0, 0.5)' }],
  },
});
