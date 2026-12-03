import { hostContext } from '../context';
const service = hostContext().state.presets;
export const presets = Object.freeze({
  list: service.list,
  load: service.load,
  getSnapshot: service.getSnapshot,
  subscribe: service.subscribe,
});
