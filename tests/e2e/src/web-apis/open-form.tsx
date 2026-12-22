import { StyleSheet, Text, View } from '@soundor/react';
import { useState } from 'react';
import { openFiles, type OpenedFile } from 'soundor:fs';

import { Button } from '../ui/button';
import { text } from '../ui/theme';

const contents = async (file: OpenedFile) =>
  `${file.name} (${file.size}): ${await file.text()}`;

/** Opens files the user picks, and shows what is in them. */
export function OpenForm() {
  const [files, setFiles] = useState<readonly OpenedFile[]>([]);
  const [status, setStatus] = useState('nothing yet');
  const report = async (work: () => Promise<string>) => {
    try {
      setStatus(await work());
    } catch (error) {
      setStatus((error as Error).name);
    }
  };
  const read = async (from: readonly OpenedFile[]) =>
    (await Promise.all(from.map(contents))).join(', ');
  const open = () =>
    report(async () => {
      const picked = await openFiles({ types: ['.e2e.txt'], multiple: true });
      if (picked === null) return 'cancelled';
      setFiles(picked);
      return read(picked);
    });
  return (
    <View style={styles.row}>
      <Button label="Open files" onPress={() => void open()} />
      <Button
        label="Read again"
        onPress={() => void report(() => read(files))}
      />
      <Text debugId="open.result" style={text.body}>
        {`Opened: ${status}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
