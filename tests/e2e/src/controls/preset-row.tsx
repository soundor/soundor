import {
  StyleSheet,
  Text,
  View,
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
  const note = useStateValue(state.note);
  return (
    <View style={styles.row}>
      {presets.list().map((preset) => (
        <Button
          key={`${preset.ref.source}:${preset.ref.id}`}
          label={preset.name}
          onPress={() => presets.load(preset.ref)}
        />
      ))}
      <Button
        label="Save preset"
        onPress={() => void presets.save({ name: 'Mine' })}
      />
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
