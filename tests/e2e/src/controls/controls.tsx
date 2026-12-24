import { StyleSheet, View } from '@soundor/react';

import { Panel } from '../ui/panel';
import { BypassToggle } from './bypass-toggle';
import { Compare } from './compare';
import { GainSlider } from './gain-slider';
import { Listen } from './listen';
import { ModeChoice } from './mode-choice';
import { NoteField } from './note-field';
import { PresetRow } from './preset-row';

/** The parameters and presets, as a user changes them. */
export function Controls() {
  return (
    <Panel title="Parameters">
      <View style={styles.row}>
        <GainSlider />
        <ModeChoice />
        <BypassToggle />
      </View>
      <PresetRow />
      <View style={styles.row}>
        <NoteField />
        <Listen />
        <Compare />
      </View>
    </Panel>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 16 },
});
