export { screen, within, createQueries, formatTree } from './queries';
export type {
  TextMatch,
  MatchOptions,
  RoleOptions,
  NodeTarget,
} from './queries';
export { userEvent } from './events/user';
export type { UserOptions, PointerAction, WheelOptions } from './events/user';
export { fireEvent } from './events/fire';
export type {
  PointerOptions,
  KeyOptions,
  InputOptions,
  Modifiers,
} from './events/fire';
export { waitFor, advanceTime } from './async';
export type { WaitOptions } from './async';

export {
  testParameters,
  testState,
  testPresets,
  testHost,
  testView,
  testEditor,
  mockNative,
  emitNative,
  publishStream,
} from './setup';
