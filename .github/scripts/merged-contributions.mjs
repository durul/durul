// The Notable plugin only sees recent activity. A merged PR remains attributable
// even when the upstream project replaces its default branch.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const login = process.env.GH_USER || "durul";
const query = `query($login: String!, $endCursor: String) {
  user(login: $login) {
    pullRequests(first: 100, after: $endCursor, states: [MERGED]) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number mergedAt
        repository { nameWithOwner visibility owner { avatarUrl(size: 48) } }
      }
    }
  }
}`;

function mergedRepositories() {
  const pages = JSON.parse(execFileSync("gh", [
    "api", "graphql", "--paginate", "--slurp", "-f", `login=${login}`, "-f", `query=${query}`,
  ], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));

  const repos = new Map();
  let earliest;
  for (const page of pages) {
    if (page.errors?.length) throw new Error("Failed to load the complete PR history");
    for (const { number, mergedAt, repository } of page.data.user.pullRequests.nodes) {
      if (!mergedAt || repository?.visibility !== "PUBLIC") continue;
      const { nameWithOwner: name, owner } = repository;
      if (name.split("/")[0].toLowerCase() === login.toLowerCase()) continue;
      if (!earliest || mergedAt < earliest) earliest = mergedAt;
      if (!repos.has(name)) repos.set(name, { name, avatar: owner.avatarUrl, numbers: new Set(), latest: "" });
      const repo = repos.get(name);
      repo.numbers.add(number);
      if (mergedAt > repo.latest) repo.latest = mergedAt;
    }
  }
  if (!repos.size) throw new Error("No public external merges found. Keeping the previous card.");
  const sorted = [...repos.values()].sort((a, b) => b.latest.localeCompare(a.latest) || a.name.localeCompare(b.name));
  return { repos: sorted, firstYear: earliest.slice(0, 4), lastYear: sorted[0].latest.slice(0, 4) };
}

// Embed small public avatars so GitHub can display the SVG without external resources.
async function avatar(url) {
  try {
    if (new URL(url).origin !== "https://avatars.githubusercontent.com") return null;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
    const type = response.headers.get("content-type");
    if (!response.ok || !["image/png", "image/jpeg", "image/webp"].includes(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

function render({ repos, firstYear, lastYear }, avatars, columns) {
  const total = repos.reduce((sum, repo) => sum + repo.numbers.size, 0);
  const title = "Merged Open Source Contributions";
  const summary = `${total} merged pull request${total === 1 ? "" : "s"} across ${repos.length} external public ${repos.length === 1 ? "repository" : "repositories"}`;
  const shortSummary = `${total} merged PR${total === 1 ? "" : "s"} · ${repos.length} public repo${repos.length === 1 ? "" : "s"}`;
  const years = firstYear === lastYear ? firstYear : `${firstYear}–${lastYear}`;
  const compact = columns === 1;
  const width = compact ? 490 : 960;
  const rowGap = 10;
  const entries = repos.map(({ name, avatar, numbers }) => {
    const prs = [...numbers].sort((a, b) => b - a).map(n => `#${n}`).join("  ");
    const label = prs.length <= 15 ? prs : `${numbers.size} PRs`;
    const safeName = name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    // Wrap at the owner/repository boundary instead of shrinking long names.
    const slash = safeName.indexOf("/") + 1;
    const lines = name.length + label.length > 36 ? [safeName.slice(0, slash), safeName.slice(slash)] : [safeName];
    return { safeName, lines, prs, label, image: avatars.get(avatar) };
  });

  let y = 98;
  const badges = [];
  for (let i = 0; i < entries.length; i += columns) {
    const row = entries.slice(i, i + columns);
    const height = row.some(entry => entry.lines.length > 1) ? 66 : 48;
    row.forEach(({ safeName, lines, prs, label, image }, col) => {
      const baseline = lines.length === 1 ? 6 : -5;
      const text = lines.map((line, j) => {
        const fit = line.length > 36 ? ' textLength="320" lengthAdjust="spacingAndGlyphs"' : "";
        return `<text x="52" y="${baseline + j * 22}"${fit}>${line}</text>`;
      }).join("\n    ");
      badges.push(`<g transform="translate(${20 + col * 470}, ${y + height / 2})">
    <title>${safeName} ${prs}</title>
    <rect y="${-height / 2}" width="450" height="${height}" rx="8" fill="#292E3E"/>
    ${image ? `<image href="${image}" x="12" y="-14" width="28" height="28" clip-path="url(#avatar)"/>` : '<use href="#merge" x="16" y="-10"/>'}
    ${text}
    <text x="436" y="${baseline}" class="prs" text-anchor="end" xml:space="preserve">${label}</text>
  </g>`);
    });
    y += height + rowGap;
  }
  const height = y - rowGap + 20;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title summary">
  <title id="title">${title}</title>
  <desc id="summary">${summary}, ${years}</desc>
  <defs>
    <clipPath id="avatar"><rect x="12" y="-14" width="28" height="28" rx="6"/></clipPath>
    <g id="merge" fill="none" stroke="#C49BFF" stroke-width="2">
      <path d="M5 7v7M5 7q1 4 9 4"/>
      <circle cx="5" cy="4" r="2.7"/><circle cx="5" cy="17" r="2.7"/><circle cx="17" cy="11" r="2.7"/>
    </g>
  </defs>
  <style>
    text { font: 600 18px -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; letter-spacing: 0.2px; fill: #F0F3FA; }
    .heading { font-size: ${compact ? 23 : 26}px; font-weight: 700; fill: #FFFFFF; }
    .summary { font-size: 17px; font-weight: 500; fill: #CAD2E2; }
    .prs { font-size: 16px; font-variant-numeric: tabular-nums; fill: #D4B7FF; }
  </style>
  <rect width="100%" height="100%" rx="8" fill="#1F222E"/>
  <use href="#merge" x="22" y="23"/>
  <text class="heading" x="55" y="42">${title}</text>
  <text class="summary" x="22" y="73">${compact ? shortSummary : summary}</text>
  <text class="summary" x="${width - 22}" y="${compact ? 73 : 41}" text-anchor="end">${years}</text>
  ${badges.join("\n  ")}
</svg>
`;
}

const history = mergedRepositories();
const urls = [...new Set(history.repos.map(repo => repo.avatar))];
const avatars = new Map(await Promise.all(urls.map(async url => [url, await avatar(url)])));
const out = process.env.OUT_DIR || ".";
writeFileSync(join(out, "github-merged-contributions.svg"), render(history, avatars, 2));
writeFileSync(join(out, "github-merged-contributions-mobile.svg"), render(history, avatars, 1));
