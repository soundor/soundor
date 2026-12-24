import {
  StyleSheet,
  Text,
  View,
  useLastRestore,
  useStateValue,
} from '@soundor/react';
import { history } from 'soundor:history';
import { presets, type PresetValue } from 'soundor:presets';
import { state } from 'soundor:state';

import { Button } from '../ui/button';
import { text } from '../ui/theme';

/** The settings and the other side change places, as one undo step. */
function switchSides() {
  const next = state.compareSide.get() === 'a' ? 'b' : 'a';
  history.transaction(`Switch to ${next.toUpperCase()}`, () => {
    const current = presets.capture();
    const other = state.compareOther.get();
    if (other) presets.apply(other);
    state.compareOther.set(current);
    state.compareSide.set(next);
  });
}

const gain = (value: PresetValue) => value.parameters.gain.toFixed(2);

/** A/B compare and stored settings: state of type `preset`, in a field, a list and a struct. */
export function Compare() {
  const side = useStateValue(state.compareSide);
  const other = useStateValue(state.compareOther);
  const slots = useStateValue(state.slots);
  const versions = useStateValue(state.versions);
  const restore = useLastRestore(state);
  return (
    <View style={styles.row}>
      <Button label="A/B" onPress={switchSides} />
      <Button
        label="Keep"
        onPress={() => {
          const sound = presets.capture();
          state.slots.set((current) => [...current.slice(-3), sound]);
          state.versions.set((current) => [
            ...current,
            { name: `V${current.length + 1}`, sound },
          ]);
        }}
      />
      <Text debugId="compare" style={text.muted}>
        {[
          side.toUpperCase(),
          `other ${other ? gain(other) : 'none'}`,
          `slots ${slots.map(gain).join(' ') || 'none'}`,
          `versions ${versions.map(({ name, sound }) => `${name} ${gain(sound)}`).join(' ') || 'none'}`,
        ].join(', ')}
      </Text>
      {restore?.migrated && (
        <Text debugId="restore" style={text.muted}>
          {`From ${restore.savedVersion} to ${restore.currentVersion}, but ${restore.replaced
            .filter(({ reason }) => reason === 'not migrated')
            .map(({ path }) => path)
            .join(' ')}`}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
