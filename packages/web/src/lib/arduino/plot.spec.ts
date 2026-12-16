import { expect, it } from 'vitest';
import { serialPlot } from './plot';

it('waits for a complete line and handles mixed delimiters and noisy serial output', () => {
  const partial = 'raw: 10, mapped:0.05\r\nready\nraw: -5\tmapped: -.';
  expect(serialPlot(partial)[0]?.values).toEqual([10]);
  expect(serialPlot(partial + '25\n')).toEqual([
    { label: 'raw', values: [10, -5] }, { label: 'mapped', values: [0.05, -0.25] },
  ]);
  expect(serialPlot('12,,1\n1e999\n,4\n1 NaN\n3.3')).toEqual([]);
});
it('bounds history, keeps constant values and starts fresh for a different layout', () => {
  const text = Array.from({ length: 500 }, (_, i) => i + ' 1\n').join('');
  expect(serialPlot(text)[0]?.values).toHaveLength(120);
  expect(serialPlot(text)[0]?.values[0]).toBe(380);
  expect(serialPlot(text)[1]?.values).toEqual(Array(120).fill(1));
  expect(serialPlot(text + 'A3=3e2\n')).toEqual([{ label: 'A3', values: [300] }]);
});
