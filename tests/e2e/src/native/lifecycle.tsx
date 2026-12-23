import { Text } from '@soundor/react';
import { useState } from 'react';
import { askSize, hooks } from 'soundor:native';

import { Button } from '../ui/button';
import { text } from '../ui/theme';

/** The Rust controller's lifecycle hooks, and a size it asks its editors for. */
export function Lifecycle() {
  const [shown, setShown] = useState('');
  return (
    <>
      <Button label="Hooks" onPress={() => setShown(hooks())} />
      <Button label="Ask size" onPress={() => setShown(askSize(900, 600))} />
      <Text debugId="lifecycle" numberOfLines={1} style={text.muted}>
        {shown}
      </Text>
    </>
  );
}
