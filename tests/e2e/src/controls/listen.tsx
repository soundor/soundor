import { Text, useAudition } from '@soundor/react';
import { presets } from 'soundor:presets';
import { state } from 'soundor:state';

import { Button } from '../ui/button';
import { text } from '../ui/theme';

/** Auditions: a preset, or the other side of A/B, heard without being loaded. */
export function Listen() {
  const audition = useAudition(presets);
  return (
    <>
      <Button
        label="Listen"
        onPress={() =>
          presets.audition.start({ source: 'factory', id: 'quiet-invert' })
        }
      />
      <Button
        label="Listen to B"
        onPress={() => {
          const other = state.compareOther.get();
          if (other) presets.audition.start(other, { name: 'B' });
        }}
      />
      <Button label="Stop listening" onPress={presets.audition.stop} />
      <Text debugId="listen" style={text.muted}>
        {audition === null
          ? 'Plays its own'
          : `Plays ${audition.name}, gain ${audition.value.parameters.gain}`}
      </Text>
    </>
  );
}
