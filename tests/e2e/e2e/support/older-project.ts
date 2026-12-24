/** What a preset of schema 1 looks like, which called `gain` `volume`. */
const older = (volume: number, more: object = {}) => ({
  version: 1,
  kind: 'preset',
  schema: 1,
  preset: null,
  parameters: { volume, mode: 'invert', ...more },
  state: { note: '', level: 1 },
});

/**
 * A project of schema 1 with preset values in a field, a list and a struct.
 * The second slot's migration panics.
 */
export const olderProject = {
  schema: 1,
  preset: null,
  parameters: { volume: 1.5, mode: 'clean', bypass: false, trim: 1 },
  state: {
    compareSide: 'b',
    compareOther: older(0.25),
    slots: [older(0.5), older(0.75, { broken: true }), older(1.25)],
    versions: [{ name: 'First', sound: older(1.75) }],
  },
};

/** What the plugin shows of it: the broken one has the default gain. */
export const olderCompare =
  'B, other 0.25, slots 0.50 1.00 1.25, versions First 1.75';

/** And of the restore's report. */
export const olderReport = 'From 1 to 2, but state.slots[1]';
