import { hostContext } from '../context';
const service = hostContext().state.presets;
export const presets = Object.freeze({
  list: service.list,
  load: service.load,
  capture: service.capture,
  read: service.read,
  apply: service.apply,
  audition: service.audition,
  getSnapshot: service.getSnapshot,
  subscribe: service.subscribe,
  save: service.save,
  overwrite: service.overwrite,
  rename: service.rename,
  delete: service.delete,
  import: service.import,
  export: service.export,
  reveal: service.reveal,
  refresh: service.refresh,
});
