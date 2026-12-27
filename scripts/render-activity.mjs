import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stats = JSON.parse(readFileSync(process.argv[2] ?? join(root, 'assets/gitlab-activity.json'), 'utf8'));

const CELL = 13;
const GAP = 3;
const STEP = CELL + GAP;
const PAD_LEFT = 36;
const PAD_TOP = 22;
const PAD_RIGHT = 14;
const PAD_BOTTOM = 34;
const LEVELS = ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'];
const DAY_LABELS = [[1, 'Mon'], [3, 'Wed'], [5, 'Fri']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const iso = (date) => date.toISOString().slice(0, 10);
const addDays = (date, days) => new Date(date.getTime() + days * 86400000);
const number = (value) => value.toLocaleString('en-US');

const daily = stats.daily;
const counts = Object.values(daily).filter((value) => value > 0).sort((a, b) => a - b);
const quantile = (fraction) => counts[Math.min(counts.length - 1, Math.floor(counts.length * fraction))] ?? 1;
const thresholds = [quantile(0.5), quantile(0.75), quantile(0.9)];
const level = (value) => (value === 0 ? 0 : 1 + thresholds.filter((limit) => value > limit).length);

function renderYear(year) {
  const first = new Date(Date.UTC(year, 0, 1));
  const last = new Date(Date.UTC(year, 11, 31));
  const start = addDays(first, -first.getUTCDay());
  const end = addDays(last, 6 - last.getUTCDay());
  const weekCount = Math.round((end - start) / 86400000 / 7) + 1;

  const width = PAD_LEFT + (weekCount - 1) * STEP + CELL + PAD_RIGHT;
  const height = PAD_TOP + 6 * STEP + CELL + PAD_BOTTOM;
  const parts = [];
  const months = [];

  for (let week = 0; week < weekCount; week += 1) {
    const x = PAD_LEFT + week * STEP;
    const weekStart = addDays(start, week * 7);

    if (weekStart.getUTCDate() <= 7) {
      const label = MONTHS[weekStart.getUTCMonth()];
      if (months.length === 0 || months[months.length - 1].label !== label) months.push({ x, label });
    }

    for (let day = 0; day < 7; day += 1) {
      const date = addDays(weekStart, day);
      if (date.getUTCFullYear() !== year) continue;
      const value = daily[iso(date)] ?? 0;
      parts.push(
        `<rect x="${x}" y="${PAD_TOP + day * STEP}" width="${CELL}" height="${CELL}" rx="2.5" fill="${LEVELS[level(value)]}">` +
          `<title>${value} contribution event${value === 1 ? '' : 's'} on ${iso(date)}</title></rect>`,
      );
    }
  }

  const legendX = width - PAD_RIGHT - 5 * STEP - 34;
  const legend = LEVELS.map(
    (color, index) => `<rect x="${legendX + index * STEP}" y="${height - PAD_BOTTOM + 14}" width="${CELL}" height="${CELL}" rx="2.5" fill="${color}" />`,
  ).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="GitLab contribution heatmap for ${year}">
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="#ffffff" stroke="#d0d7de" />
  <g font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif" font-size="10" fill="#57606a">
    <text x="6" y="13" font-size="11" font-weight="600" fill="#24292f">${year}</text>
    ${months.map((month) => `<text x="${month.x}" y="13">${month.label}</text>`).join('\n    ')}
    ${DAY_LABELS.map(([row, label]) => `<text x="0" y="${PAD_TOP + row * STEP + 10}">${label}</text>`).join('\n    ')}
    ${parts.join('\n    ')}
    <text x="${legendX - 30}" y="${height - PAD_BOTTOM + 24}">Less</text>
    ${legend}
    <text x="${legendX + 5 * STEP + 6}" y="${height - PAD_BOTTOM + 24}">More</text>
  </g>
</svg>
`;
}

const feedStart = new Date(`${stats.earliest.slice(0, 10)}T00:00:00Z`);
const lastYear = new Date(`${stats.latest.slice(0, 10)}T00:00:00Z`).getUTCFullYear();
const chartYears = [];
for (let year = feedStart.getUTCFullYear() + 1; year <= lastYear; year += 1) chartYears.push(year);

const mergeRequests = stats.mergeRequests.byYear.reduce((acc, row) => ({ ...acc, [row.year]: row }), {});
const events = stats.eventsByYear.reduce((acc, row) => ({ ...acc, [row.year]: row }), {});
const years = [...new Set([...Object.keys(mergeRequests), ...Object.keys(events)].map(Number))].sort((a, b) => a - b);

const tableYears = years.map((year) => {
  const mr = mergeRequests[year] ?? { authored: 0, merged: 0 };
  const event = events[year] ?? null;
  return {
    year,
    requests: mr.authored,
    merged: mr.merged,
    events: event && chartYears.includes(year) ? event.events : null,
    days: event && chartYears.includes(year) ? event.activeDays : null,
  };
});

const totals = tableYears.reduce(
  (acc, row) => ({
    requests: acc.requests + row.requests,
    merged: acc.merged + row.merged,
    events: acc.events + (row.events ?? 0),
    days: acc.days + (row.days ?? 0),
  }),
  { requests: 0, merged: 0, events: 0, days: 0 },
);

const commitProducts = stats.commitsByProduct ?? [];
const commitYears = [...new Set(commitProducts.flatMap((product) => Object.keys(product.years)))].map(Number).sort((a, b) => a - b);
const commitsFor = (product, year) => product.years[String(year)] ?? 0;
const commitsForYear = (year) => commitProducts.reduce((sum, product) => sum + commitsFor(product, year), 0);
const commitsTotal = commitProducts.reduce((sum, product) => sum + product.total, 0);

const block = [
  `**Five years on GitLab · ${number(totals.requests)} merge requests authored · ${number(totals.merged)} merged · ${number(commitsTotal)} commits**`,
  '',
  '| Year | Merge requests | Merged | Commits | Contribution events | Active days |',
  '| ---: | ---: | ---: | ---: | ---: | ---: |',
  ...tableYears.map(
    (row) =>
      `| ${row.year} | ${number(row.requests)} | ${number(row.merged)} | ${number(commitsForYear(row.year))} | ${row.events === null ? '—' : number(row.events)} | ${row.days === null ? '—' : number(row.days)} |`,
  ),
  `| **Total** | **${number(totals.requests)}** | **${number(totals.merged)}** | **${number(commitsTotal)}** | **${number(totals.events)}** | **${number(totals.days)}** |`,
  '',
  '**Commits by project**',
  '',
  `| Project | ${commitYears.join(' | ')} | Total |`,
  `| --- | ${commitYears.map(() => '---:').join(' | ')} | ---: |`,
  ...commitProducts.map(
    (product) =>
      `| ${product.product} | ${commitYears.map((year) => number(commitsFor(product, year))).join(' | ')} | ${number(product.total)} |`,
  ),
  `| **Total** | ${commitYears.map((year) => `**${number(commitsForYear(year))}**`).join(' | ')} | **${number(commitsTotal)}** |`,
  '',
  `<sub>Merge requests and commits cover every year; this GitLab instance keeps three years of activity-feed events, so contribution counts start in ${chartYears[0]}. Updated ${stats.latest.slice(0, 10)}.</sub>`,
].join('\n');

const chartBlock = chartYears
  .map((year) => `<img alt="GitLab contribution heatmap for ${year}" src="assets/gitlab-activity-${year}.svg" />`)
  .join('\n');

for (const year of chartYears) writeFileSync(join(root, `assets/gitlab-activity-${year}.svg`), renderYear(year));
for (const stale of ['assets/gitlab-activity.svg']) {
  if (existsSync(join(root, stale))) unlinkSync(join(root, stale));
}
for (const file of (stats.previousCharts ?? [])) {
  const name = `assets/gitlab-activity-${file}.svg`;
  if (!chartYears.includes(file) && existsSync(join(root, name))) unlinkSync(join(root, name));
}
writeFileSync(join(root, 'assets/gitlab-activity.json'), `${JSON.stringify({ ...stats, chartYears }, null, 2)}\n`);

const readmePath = join(root, 'README.md');
const readme = readFileSync(readmePath, 'utf8');
const statsMarkers = /<!-- GITLAB-STATS:START -->[\s\S]*?<!-- GITLAB-STATS:END -->/;
const chartMarkers = /<!-- GITLAB-CHART:START -->[\s\S]*?<!-- GITLAB-CHART:END -->/;
if (!statsMarkers.test(readme)) throw new Error('README.md is missing the GITLAB-STATS markers');
if (!chartMarkers.test(readme)) throw new Error('README.md is missing the GITLAB-CHART markers');

writeFileSync(
  readmePath,
  readme
    .replace(statsMarkers, `<!-- GITLAB-STATS:START -->\n${block}\n<!-- GITLAB-STATS:END -->`)
    .replace(chartMarkers, `<!-- GITLAB-CHART:START -->\n${chartBlock}\n<!-- GITLAB-CHART:END -->`),
);

console.log(
  `Rendered charts for ${chartYears.join(', ')}; ${number(totals.requests)} merge requests across ${years.length} years, ${number(totals.events)} contribution events in ${number(totals.days)} active days.`,
);
