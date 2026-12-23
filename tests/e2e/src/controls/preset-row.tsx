import {
  StyleSheet,
  Text,
  View,
  useHistory,
  usePresetSelection,
  useStateValue,
} from '@soundor/react';
import { presets } from 'soundor:presets';
import { state } from 'soundor:state';

import { Button } from '../ui/button';
import { text } from '../ui/theme';

/** A button per preset, one saving a user preset, what is selected, and the saved note. */
export function PresetRow() {
  const selection = usePresetSelection(presets);
  const { undo, undoLabel, redoLabel } = useHistory();
  const note = useStateValue(state.note);
  const takes = useStateValue(state.takes);
  const delta = useStateValue(state.delta);
  return (
    <View style={styles.row}>
      {presets.list().map((preset) => (
        <Button
          key={`${preset.ref.source}:${preset.ref.id}`}
          label={preset.name}
          onPress={() => presets.load(preset.ref, { history: true })}
        />
      ))}
      <Button
        label="Save preset"
        onPress={() => void presets.save({ name: 'Mine' })}
      />
      <Button
        label="Audition"
        onPress={() => {
          state.takes.set((count) => count + 1);
          state.delta.set(true);
        }}
      />
      <Button label="Undo" onPress={undo} />
      <Text debugId="history" style={text.muted}>
        {`Undo ${undoLabel ?? 'nothing'}, redo ${redoLabel ?? 'nothing'}`}
      </Text>
      <Text debugId="audition" style={text.muted}>
        {`Takes ${takes}, delta ${delta ? 'on' : 'off'}`}
      </Text>
      <Text debugId="preset.current" style={text.muted}>
        {selection.name === null
          ? 'Custom'
          : `${selection.name}${selection.modified ? ' (modified)' : ''}`}
      </Text>
      <Text debugId="note" style={text.muted}>
        {`Note: ${note || 'none'}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
