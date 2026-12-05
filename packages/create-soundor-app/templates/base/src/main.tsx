// The UI's entry: `soundor dev` and `soundor build` bundle it, and Soundor's
// runtime runs it inside the plugin view (no browser, no DOM).

import { render } from '@soundor/react';

import { App } from './app/app';

render(<App />);
