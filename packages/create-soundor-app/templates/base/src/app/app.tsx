// The plugin's UI: a React app. Edit it and save: `soundor dev` reloads the
// view with your changes.

import { StyleSheet, Text, View } from '@soundor/react';

import { GainCard } from '../controls/gain-card';
import { colors } from '../ui/theme';
import { Footer } from './footer';
import { Hint } from './hint';
import { Logo } from './logo';

export function App() {
  return (
    <View style={styles.root}>
      <Logo />
      <Text style={styles.title}>Soundor + React + Rust</Text>
      <Text style={styles.subtitle}>Gain Example</Text>
      <GainCard />
      <View style={styles.hints}>
        <Hint
          parts={['Edit', 'src/app/app.tsx', 'and save to see your changes']}
        />
        <Hint parts={['The sound is processed in', 'lib/src/processor.rs']} />
      </View>
      <Footer />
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
    backgroundColor: colors.background,
  },
  title: { color: colors.text, fontSize: 36, fontWeight: 'bold' },
  subtitle: { color: colors.muted, fontSize: 14, letterSpacing: 1 },
  hints: { alignItems: 'center', gap: 8, marginTop: 24 },
});
