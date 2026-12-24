// The test plugin's UI, on soundor:ui itself (no React): its parameters,
// its state and the Rust controller's method, shown as text. Bypass is also a
// button, which the Driver's and vitest-e2e's real-plugin suites press.
import { getHostState, subscribeHostState } from 'soundor:host';
import { events, twice, waitForever } from 'soundor:native';
import { parameters } from 'soundor:parameters';
import { presets } from 'soundor:presets';
import { state } from 'soundor:state';
import { createText, createView, pressable, root } from 'soundor:ui';

const column = root.appendChild(createView());
column.style = {
  flex: 1,
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  backgroundColor: '#203040',
};
const gain = column.appendChild(createText());
const label = column.appendChild(createText());
const native = column.appendChild(createText());
const bypass = column.appendChild(createText());
for (const text of [gain, label, native, bypass])
  text.style = { color: '#ffffff', fontSize: 18 };

const showGain = (value: number) => {
  gain.text = `Gain ${value.toFixed(2)}`;
};
const showLabel = (value: string) => {
  label.text = `Label ${value}`;
};
showGain(parameters.gain.get());
showLabel(state.label.get());
parameters.gain.subscribe(showGain);
state.label.subscribe(showLabel);
const showBypass = (value: boolean) => {
  bypass.text = value ? 'Bypassed' : 'Active';
};
showBypass(parameters.bypass.get());
parameters.bypass.subscribe(showBypass);
pressable(bypass, {
  onPress: () => parameters.bypass.set(!parameters.bypass.get()),
});
// Lets the host test load a factory preset from the UI: a label naming one.
state.label.subscribe((value) => {
  if (value === 'Load quiet') presets.load({ source: 'factory', id: 'quiet' });
  if (value === 'Save mine') void presets.save({ name: 'Mine' });
});
events.doubled.subscribe(({ value }) => state.label.set(`Doubled ${value}`));
native.text = `Twice ${twice(21)}`;
// Starts the controller's worker thread, in every editor the tests and
// pluginval open; closing the editor rejects it.
waitForever().catch(() => {});

// Let the real host test read what the editor sees through the plugin state.
const saveHostSnapshot = (snapshot: ReturnType<typeof getHostState>) =>
  state.hostSnapshot.set(JSON.stringify(snapshot));
saveHostSnapshot(getHostState());
subscribeHostState(saveHostSnapshot);
