// Reads public GitHub data for the configured user and saves it to profile/data/github.json.
import { readFile, writeFile, mkdir } from "node:fs/promises";

const dir = new URL(".", import.meta.url);
const config = JSON.parse(await readFile(new URL("config.json", dir), "utf8"));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log("GITHUB_TOKEN is not set: skipping fetch. Cards will use sample data.");
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-cards" },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`GitHub GraphQL failed: ${JSON.stringify(body.errors ?? body)}`);
  return body.data;
}

const USER = `query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

const REPOS = `query($login: String!, $after: String) {
  user(login: $login) {
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name } } }
      }
    }
  }
}`;

const login = config.username;
const { user } = await gql(USER, { login });
if (!user) throw new Error(`GitHub user "${login}" not found`);

let after = null;
let repoCount = 0;
let stars = 0;
const sizes = new Map();
do {
  const { user: page } = await gql(REPOS, { login, after });
  const repos = page.repositories;
  repoCount = repos.totalCount;
  for (const repo of repos.nodes) {
    stars += repo.stargazerCount;
    for (const edge of repo.languages.edges) sizes.set(edge.node.name, (sizes.get(edge.node.name) ?? 0) + edge.size);
  }
  after = repos.pageInfo.hasNextPage ? repos.pageInfo.endCursor : null;
} while (after);

const calendar = user.contributionsCollection.contributionCalendar;
const data = {
  fetchedAt: new Date().toISOString(),
  login,
  totals: {
    commits: user.contributionsCollection.totalCommitContributions,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: repoCount,
    followers: user.followers.totalCount,
  },
  languages: [...sizes].map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size),
  calendar: {
    total: calendar.totalContributions,
    days: calendar.weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount })),
  },
};

await mkdir(new URL("data/", dir), { recursive: true });
await writeFile(new URL("data/github.json", dir), JSON.stringify(data, null, 2) + "\n");
console.log(`Saved data for ${login}: ${data.calendar.total} contributions, ${repoCount} repos.`);
