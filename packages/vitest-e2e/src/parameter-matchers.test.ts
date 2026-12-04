import { expect, test } from 'vitest';

function parameter(initial: number) {
  let normalized = initial;
  return {
    get: async () => ({ title: 'Gain', normalized }),
    set: (value: number) => {
      normalized = value;
    },
  };
}

test('retries for normalized equality and negation', async () => {
  const gain = parameter(0.5);
  setTimeout(() => gain.set(1), 60);
  await expect(gain).toHaveNormalizedValue(1);
  setTimeout(() => gain.set(0), 60);
  await expect(gain).not.toHaveNormalizedValue(1);
  await expect(gain).toHaveNormalizedValue(0);
});

test('reports the parameter and last observed value on timeout', async () => {
  const gain = parameter(0.25);
  await expect(
    expect(gain).toHaveNormalizedValue(0.5, { timeout: 50 }),
  ).rejects.toThrow(
    'Expected parameter "Gain" to have normalized value 0.5 within 50 ms: its normalized value is 0.25',
  );
});

test('rejects invalid handles and surfaces host errors even under negation', async () => {
  await expect(expect(0.5).not.toHaveNormalizedValue(1)).rejects.toThrow(
    'expects a host parameter',
  );
  const error = new Error('parameter not found');
  const missing = {
    ...parameter(0),
    get: async () => {
      throw error;
    },
  };
  await expect(expect(missing).not.toHaveNormalizedValue(1)).rejects.toBe(
    error,
  );
});
