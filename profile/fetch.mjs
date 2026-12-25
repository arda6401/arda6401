import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.join(__dirname, 'config.json');
const outPath = path.join(__dirname, 'data', 'github.json');

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN found; skipping fetch. Renderer will use sample data.');
  process.exit(0);
}

const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
const username = config.username;

const query = `
query($login: String!) {
  user(login: $login) {
    followers {
      totalCount
    }
    pullRequests(states: [OPEN, CLOSED, MERGED]) {
      totalCount
    }
    issues(states: [OPEN, CLOSED]) {
      totalCount
    }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        name
        stargazerCount
        primaryLanguage {
          name
          color
        }
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
          }
        }
      }
    }
  }
}
`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': `${username}-profile-cards`
  },
  body: JSON.stringify({ query, variables: { login: username } })
});

if (!res.ok) {
  const text = await res.text();
  throw new Error(`GitHub GraphQL API failed (${res.status}): ${text}`);
}

const json = await res.json();
if (json.errors?.length) {
  throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
}

const user = json.data?.user;
if (!user) {
  throw new Error(`GitHub user "${username}" not found.`);
}

const repoNodes = user.repositories.nodes ?? [];
const stars = repoNodes.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

const langMap = new Map();
for (const repo of repoNodes) {
  for (const edge of repo.languages?.edges ?? []) {
    const name = edge.node?.name;
    if (!name) continue;
    const prev = langMap.get(name) ?? { name, size: 0, color: edge.node.color || '#8b949e' };
    prev.size += edge.size || 0;
    langMap.set(name, prev);
  }
}

const totalLangBytes = [...langMap.values()].reduce((s, l) => s + l.size, 0);
const languages = [...langMap.values()]
  .sort((a, b) => b.size - a.size)
  .slice(0, 8)
  .map((l) => ({
    name: l.name,
    bytes: l.size,
    percent: totalLangBytes > 0 ? Math.round((l.size / totalLangBytes) * 1000) / 10 : 0,
    color: l.color
  }));

const cal = user.contributionsCollection.contributionCalendar;
const commits =
  (user.contributionsCollection.totalCommitContributions || 0) +
  (user.contributionsCollection.restrictedContributionsCount || 0);

const payload = {
  fetchedAt: new Date().toISOString(),
  username,
  stats: {
    commits,
    prs: user.pullRequests.totalCount || 0,
    issues: user.issues.totalCount || 0,
    stars,
    repos: user.repositories.totalCount || 0,
    followers: user.followers.totalCount || 0
  },
  languages,
  calendar: {
    totalContributions: cal.totalContributions || 0,
    weeks: cal.weeks.map((w) =>
      w.contributionDays.map((d) => ({
        date: d.date,
        count: d.contributionCount,
        level: d.contributionLevel
      }))
    )
  }
};

await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
console.log(`Saved GitHub data for ${username} to ${outPath}`);
