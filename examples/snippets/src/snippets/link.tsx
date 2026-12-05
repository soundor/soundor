import { Link, Text, View } from '@soundor/react';

// A Link opens its page outside the plugin: the system's browser in a DAW,
// a new tab here (a mailto: URL opens the mail client). Tab to it, then
// Enter or Space.
export default function Links() {
  return (
    <View style={{ alignItems: 'center', gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        <Text style={{ color: '#c9ccd3' }}>Read the docs at</Text>
        <Link
          href="https://soundor.dev/docs"
          style={({ hovered, focusVisible }) => ({
            color: hovered ? '#d4e1ff' : '#8fb3ff',
            outlineWidth: focusVisible ? 2 : 0,
            outlineColor: '#8fb3ff',
            borderRadius: 2,
          })}
        >
          soundor.dev
        </Link>
      </View>
      <Link
        href="https://github.com/soundor/soundor"
        style={{ color: '#8b8f98' }}
      >
        Source on GitHub
      </Link>
    </View>
  );
}
