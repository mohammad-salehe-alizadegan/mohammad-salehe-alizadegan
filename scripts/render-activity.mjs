import { readFileSync, writeFileSync } from 'node:fs';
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

const end = new Date(`${stats.latest.slice(0, 10)}T00:00:00Z`);
const start = addDays(end, -364);
start.setUTCDate(start.getUTCDate() - start.getUTCDay());

const weekCount = Math.ceil((Math.floor((end - start) / 86400000) + 1) / 7);
const width = PAD_LEFT + (weekCount - 1) * STEP + CELL + PAD_RIGHT;
const height = PAD_TOP + 6 * STEP + CELL + PAD_BOTTOM;

const counts = Object.values(stats.daily).filter((value) => value > 0).sort((a, b) => a - b);
const quantile = (fraction) => counts[Math.min(counts.length - 1, Math.floor(counts.length * fraction))] ?? 1;
const thresholds = [quantile(0.5), quantile(0.75), quantile(0.9)];
const level = (value) => (value === 0 ? 0 : 1 + thresholds.filter((limit) => value > limit).length);

const parts = [];
const months = [];

for (let week = 0; week < weekCount; week += 1) {
  const x = PAD_LEFT + week * STEP;
  const weekStart = addDays(start, week * 7);

  if (weekStart.getUTCDate() <= 7) {
    const label = MONTHS[weekStart.getUTCMonth()];
    if (months.length === 0 || months[months.length - 1].label !== label) {
      months.push({ x, label });
    }
  }

  for (let day = 0; day < 7; day += 1) {
    const date = addDays(weekStart, day);
    if (date > end) continue;
    const value = stats.daily[iso(date)] ?? 0;
    const y = PAD_TOP + day * STEP;
    parts.push(
      `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2.5" fill="${LEVELS[level(value)]}">` +
        `<title>${value} contribution event${value === 1 ? '' : 's'} on ${iso(date)}</title></rect>`,
    );
  }
}

const legendX = width - PAD_RIGHT - 5 * STEP - 34;
const legend = LEVELS.map(
  (color, index) => `<rect x="${legendX + index * STEP}" y="${height - PAD_BOTTOM + 14}" width="${CELL}" height="${CELL}" rx="2.5" fill="${color}" />`,
).join('');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="GitLab contribution heatmap for the last 12 months">
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="#ffffff" stroke="#d0d7de" />
  <g font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif" font-size="10" fill="#57606a">
    ${months.map((month) => `<text x="${month.x}" y="13">${month.label}</text>`).join('\n    ')}
    ${DAY_LABELS.map(([row, label]) => `<text x="0" y="${PAD_TOP + row * STEP + 10}">${label}</text>`).join('\n    ')}
    ${parts.join('\n    ')}
    <text x="${legendX - 30}" y="${height - PAD_BOTTOM + 24}">Less</text>
    ${legend}
    <text x="${legendX + 5 * STEP + 6}" y="${height - PAD_BOTTOM + 24}">More</text>
  </g>
</svg>
`;

writeFileSync(join(root, 'assets/gitlab-activity.svg'), svg);
writeFileSync(join(root, 'assets/gitlab-activity.json'), `${JSON.stringify(stats, null, 2)}\n`);

const number = (value) => value.toLocaleString('en-US');
const block = [
  `**${number(stats.total)} contribution events · ${number(stats.activeDays)} active days · last 12 months**`,
  '',
  '| Merge requests | Reviews & approvals | Commits pushed | Projects |',
  '| ---: | ---: | ---: | ---: |',
  `| ${number(stats.mergeRequests.authored)} | ${number(stats.reviews)} | ${number(stats.commits)} | ${number(stats.projects)} |`,
  '',
  `<sub>Updated ${stats.latest.slice(0, 10)} from \`${stats.host}\`. Regenerate with \`scripts/update-gitlab-activity.sh\`.</sub>`,
].join('\n');

const readmePath = join(root, 'README.md');
const readme = readFileSync(readmePath, 'utf8');
const markers = /<!-- GITLAB-STATS:START -->[\s\S]*?<!-- GITLAB-STATS:END -->/;
if (!markers.test(readme)) throw new Error('README.md is missing the GITLAB-STATS markers');
writeFileSync(readmePath, readme.replace(markers, `<!-- GITLAB-STATS:START -->\n${block}\n<!-- GITLAB-STATS:END -->`));

console.log(`Rendered ${stats.total} events over ${weekCount} weeks; merged ${stats.mergeRequests.merged} of ${stats.mergeRequests.authored} merge requests.`);
