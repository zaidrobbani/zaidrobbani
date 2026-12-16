// Reads GitHub data with the GraphQL API and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. Without it, prints a message and exits without an error.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('No GITHUB_TOKEN set, skipping fetch. Cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GitHub API error: ${res.status} ${JSON.stringify(json.errors ?? json)}`);
  }
  return json.data;
}

const USER_QUERY = `
query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount weekday } }
      }
    }
  }
}`;

const REPO_QUERY = `
query($login: String!, $after: String) {
  user(login: $login) {
    # Private repos are only returned when the token can see them (PROFILE_TOKEN).
    # They count toward languages only; stars and the repo count stay public.
    repositories(ownerAffiliations: OWNER, isFork: false, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        isPrivate
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

const login = config.username;
const u = (await gql(USER_QUERY, { login })).user;

let after = null;
let repoCount = 0;
let stars = 0;
const langs = new Map();
do {
  const r = (await gql(REPO_QUERY, { login, after })).user.repositories;
  for (const repo of r.nodes) {
    if (!repo.isPrivate) {
      repoCount += 1;
      stars += repo.stargazerCount;
    }
    for (const e of repo.languages.edges) {
      langs.set(e.node.name, (langs.get(e.node.name) ?? 0) + e.size);
    }
  }
  after = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
} while (after);

const cc = u.contributionsCollection;
const data = {
  fetchedAt: new Date().toISOString(),
  login,
  stats: {
    commits: cc.totalCommitContributions + cc.restrictedContributionsCount,
    prs: u.pullRequests.totalCount,
    issues: u.issues.totalCount,
    stars,
    repos: repoCount,
    followers: u.followers.totalCount,
  },
  languages: [...langs.entries()]
    .map(([name, bytes]) => ({ name, bytes }))
    .sort((a, b) => b.bytes - a.bytes),
  calendar: {
    total: cc.contributionCalendar.totalContributions,
    days: cc.contributionCalendar.weeks.flatMap((w) =>
      w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, weekday: d.weekday }))
    ),
  },
};

await mkdir(path.join(dir, 'data'), { recursive: true });
await writeFile(path.join(dir, 'data', 'github.json'), JSON.stringify(data, null, 2));
console.log(`Saved data for ${login}: ${data.calendar.total} contributions, ${repoCount} repos.`);
