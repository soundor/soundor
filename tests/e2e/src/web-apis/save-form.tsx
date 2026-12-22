import { StyleSheet, Text, View } from '@soundor/react';
import { useState } from 'react';
import { saveFile } from 'soundor:fs';

import { Button } from '../ui/button';
import { text } from '../ui/theme';

/** Saves a file where the user says, and tells what became of it. */
export function SaveForm() {
  const [status, setStatus] = useState('nothing yet');
  const save = async () => {
    setStatus('choosing');
    try {
      const file = await saveFile({
        name: 'soundor-e2e.txt',
        data: 'Saved by soundor-e2e ✓',
      });
      setStatus(file === null ? 'cancelled' : file.name);
    } catch (error) {
      setStatus((error as Error).name);
    }
  };
  return (
    <View style={styles.row}>
      <Button label="Save file" onPress={() => void save()} />
      <Text debugId="save.result" style={text.body}>
        {`Saved: ${status}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
