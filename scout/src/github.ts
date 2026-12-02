// Minimal GitHub client: list the profiles on main and commit new files in one
// commit. The token is a fine-grained PAT limited to this repository
// (Contents: read and write), read from Secrets Store at runtime.

const API = "https://api.github.com";

export interface Repo {
  owner: string;
  name: string;
  branch: string;
  token: string;
}

async function gh<T>(repo: Repo, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}/repos/${repo.owner}/${repo.name}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      ...(repo.token ? { authorization: `Bearer ${repo.token}` } : {}),
      "user-agent": "kept-vote-scout/1.0",
      "x-github-api-version": "2022-11-28",
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
  });
  if (!res.ok) throw new Error(`GitHub ${init.method ?? "GET"} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

/** Slugs that already have a data/<slug>_bio.json on the branch. */
export async function existingSlugs(repo: Repo): Promise<string[]> {
  const ref = await gh<{ object: { sha: string } }>(repo, `/git/ref/heads/${repo.branch}`);
  const commit = await gh<{ tree: { sha: string } }>(repo, `/git/commits/${ref.object.sha}`);
  const root = await gh<{ tree: { path: string; sha: string; type: string }[] }>(repo, `/git/trees/${commit.tree.sha}`);
  const data = root.tree.find((t) => t.path === "data" && t.type === "tree");
  if (!data) return [];
  const tree = await gh<{ tree: { path: string }[] }>(repo, `/git/trees/${data.sha}`);
  return tree.tree.map((t) => t.path.match(/^(.+)_bio\.json$/)?.[1]).filter((s): s is string => !!s);
}

/** Commit text files to the branch in a single commit; returns the commit sha. Retries once on a moved ref. */
export async function commitFiles(repo: Repo, files: Record<string, string>, message: string): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const ref = await gh<{ object: { sha: string } }>(repo, `/git/ref/heads/${repo.branch}`);
    const parent = await gh<{ tree: { sha: string } }>(repo, `/git/commits/${ref.object.sha}`);
    const tree = await gh<{ sha: string }>(repo, `/git/trees`, {
      method: "POST",
      body: JSON.stringify({
        base_tree: parent.tree.sha,
        tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
      }),
    });
    const commit = await gh<{ sha: string }>(repo, `/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message, tree: tree.sha, parents: [ref.object.sha] }),
    });
    try {
      await gh(repo, `/git/refs/heads/${repo.branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha, force: false }) });
      return commit.sha;
    } catch (error) {
      if (attempt >= 2) throw error; // someone pushed in between: rebuild on the new head
    }
  }
}
