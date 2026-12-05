import { StyleSheet, Text, View } from '@soundor/react';

import { colors } from '../ui/theme';

/** A line of text whose odd parts are file names. */
export function Hint({ parts }: { readonly parts: readonly string[] }) {
  return (
    <View style={styles.hint}>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <View key={index} style={styles.code}>
            <Text style={styles.codeText}>{part}</Text>
          </View>
        ) : (
          <Text key={index} style={styles.text}>
            {part}
          </Text>
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  text: { color: colors.muted, fontSize: 14 },
  code: {
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    backgroundColor: colors.raised,
  },
  codeText: { color: colors.text, fontSize: 13 },
});
