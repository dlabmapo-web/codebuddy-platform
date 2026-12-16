export type PlotSeries = { label: string; values: number[] };

// Parse only the newest complete records in the monitor's bounded scrollback.
// Keep columns with different units separate. A new column layout starts a plot.
export function serialPlot(text: string): PlotSeries[] {
  const lines = text.split('\n');
  lines.pop();
  const series: PlotSeries[] = [];
  let count = 0;
  for (let i = lines.length - 1; i >= 0 && count < 120; i--) {
    const line = lines[i]!.trim();
    if (!line || line.length > 512 || /(^,|,$|,\s*,)/.test(line)) continue;
    const columns = line.replace(/\s*([:=])\s*/g, '$1').split(/[,\s]+/);
    if (columns.length > 6) continue;
    const row = columns.map(column => {
      const match = /^(?:([^,:=\s]{1,32})[:=])?([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)$/i.exec(column);
      return { label: match?.[1] ?? '', value: Number(match?.[2]) };
    });
    if (row.some(sample => !Number.isFinite(sample.value) || Math.abs(sample.value) > 1e38)) continue;
    if (!series.length) {
      for (const { label } of row) series.push({ label, values: [] });
    }
    if (row.length !== series.length || row.some((sample, j) => sample.label !== series[j]!.label)) break;
    row.forEach((sample, j) => series[j]!.values.push(sample.value));
    count++;
  }
  series.forEach(item => item.values.reverse());
  return series;
}
