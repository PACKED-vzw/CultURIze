/**
 * @file A small GitHub REST API client: the web page needs no git, it commits through the API.
 */

const API = "https://api.github.com";

export const workflowPath = ".github/workflows/culturize-link-check.yml";

export class GitHubError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

/**
 * @returns {{owner: string, repo: string} | null} for a URL of a GitHub repository
 */
export function parseRepoUrl(url) {
    const match = url.trim().match(
        /^(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
    return match ? {owner: match[1], repo: match[2]} : null;
}

/** Like the desktop app: "master" and "main" both mean the default branch, if that is "master" or "main" */
export function targetBranch(branch, defaultBranch) {
    const mainOrMaster = (name) => name === "master" || name === "main";
    return mainOrMaster(branch) && mainOrMaster(defaultBranch) ? defaultBranch : branch;
}

const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");

function base64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
}

function unbase64(data) {
    return new TextDecoder().decode(Uint8Array.from(atob(data.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
}

export class GitHub {
    /**
     * @param {string} token A GitHub personal access token
     * @param {typeof fetch} fetchImpl
     */
    constructor(token, fetchImpl = (...args) => globalThis.fetch(...args)) {
        this.token = token;
        this.fetch = fetchImpl;
    }

    /**
     * @param {number[]} allow Statuses that are not errors, the result then has no data
     */
    async request(method, path, body = null, allow = []) {
        const headers = {
            "Accept": "application/vnd.github+json",
            "Authorization": `Bearer ${this.token}`,
            "X-GitHub-Api-Version": "2022-11-28",
        };
        if (body !== null) {
            headers["Content-Type"] = "application/json";
        }
        const response = await this.fetch(API + path, {
            method, headers, body: body === null ? undefined : JSON.stringify(body), cache: "no-store",
        });
        if (allow.includes(response.status)) {
            return {status: response.status, data: null, headers: response.headers};
        }
        const data = response.status === 204 ? null : await response.json().catch(() => null);
        if (!response.ok) {
            throw new GitHubError(this.describeError(response, data), response.status);
        }
        return {status: response.status, data, headers: response.headers};
    }

    describeError(response, data) {
        const message = data && data.message ? data.message : response.statusText;
        if (response.status === 401) {
            return "The token is invalid or has expired.";
        }
        if (response.headers.get("x-github-sso")) {
            return "The organization uses single sign-on: authorize the token for it in your GitHub token settings.";
        }
        if (response.headers.get("x-ratelimit-remaining") === "0") {
            return "GitHub's rate limit is reached, try again later.";
        }
        return `GitHub refused the request: ${message} (${response.status})`;
    }

    /**
     * Checks the token and returns the user.
     * Classic tokens need the repo scope. The scopes of fine-grained tokens can't be checked up front.
     */
    async getUser() {
        const {data, headers} = await this.request("GET", "/user");
        const header = headers.get("x-oauth-scopes");
        const scopes = header === null ? null : header.split(",").map((s) => s.trim()).filter((s) => s !== "");
        if (!this.token.startsWith("github_pat_") && scopes !== null && !scopes.includes("repo")) {
            throw new GitHubError("The token doesn't have the repo scope.", 403);
        }
        return {login: data.login, avatarUrl: data.avatar_url, scopes};
    }

    async getRepo(owner, repo) {
        const {data} = await this.request("GET", `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, null, [404]);
        if (data === null) {
            throw new GitHubError(`Repository ${owner}/${repo} not found, or the token has no access to it.`, 404);
        }
        return {
            fullName: data.full_name,
            defaultBranch: data.default_branch,
            canPush: Boolean(data.permissions && data.permissions.push),
            htmlUrl: data.html_url,
        };
    }

    /** @returns the commit sha of a branch, null if there is no such branch, "empty" for a repository without commits */
    async getHead(owner, repo, branch) {
        const result = await this.request("GET", `${this.repoPath(owner, repo)}/git/ref/heads/${encodePath(branch)}`,
                                          null, [404, 409]);
        if (result.status === 409) {
            return "empty";
        }
        return result.data === null ? null : result.data.object.sha;
    }

    repoPath(owner, repo) {
        return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    }

    /**
     * Commits files to a branch in one commit, the branch is created from the default branch when needed.
     * @param {{path: string, content: string}[]} files
     * @returns {{changed: boolean, created: boolean, branch: string, commitUrl?: string}}
     */
    async commitFiles({owner, repo, branch, defaultBranch, files, message}) {
        const base = this.repoPath(owner, repo);
        let head = await this.getHead(owner, repo, branch);
        let created = false;
        if (head === null) {
            const start = await this.getHead(owner, repo, defaultBranch);
            if (start === null) {
                throw new GitHubError(`The default branch ${defaultBranch} does not exist.`, 404);
            }
            if (start !== "empty") {
                await this.request("POST", `${base}/git/refs`, {ref: `refs/heads/${branch}`, sha: start});
                created = true;
            }
            head = start;
        }
        if (head === "empty") {
            return this.commitToEmptyRepo(base, branch, files, message);
        }
        const {data: parent} = await this.request("GET", `${base}/git/commits/${head}`);
        const {data: tree} = await this.request("POST", `${base}/git/trees`, {
            base_tree: parent.tree.sha,
            tree: files.map((f) => ({path: f.path, mode: "100644", type: "blob", content: f.content})),
        });
        if (tree.sha === parent.tree.sha) {
            return {changed: false, created, branch};
        }
        const {data: commit} = await this.request("POST", `${base}/git/commits`, {message, tree: tree.sha, parents: [head]});
        await this.request("PATCH", `${base}/git/refs/heads/${encodePath(branch)}`, {sha: commit.sha, force: false});
        return {changed: true, created, branch, commitUrl: commit.html_url};
    }

    /** The git database API does not work on a repository without commits, the contents API does */
    async commitToEmptyRepo(base, branch, files, message) {
        let commitUrl;
        for (const file of files) {
            const {data} = await this.request("PUT", `${base}/contents/${encodePath(file.path)}`,
                                              {message, content: base64(file.content), branch});
            commitUrl = data.commit.html_url;
        }
        return {changed: true, created: true, branch, commitUrl};
    }

    /** @returns the text of a file, or null if it does not exist */
    async getFileText(owner, repo, path, ref) {
        const {data} = await this.request("GET",
            `${this.repoPath(owner, repo)}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`, null, [404]);
        return data === null || Array.isArray(data) || data.content === undefined ? null : unbase64(data.content);
    }

    /** @returns the latest run of a workflow, or null */
    async latestRun(owner, repo, workflowFile) {
        const {data} = await this.request("GET",
            `${this.repoPath(owner, repo)}/actions/workflows/${encodeURIComponent(workflowFile)}/runs?per_page=1`,
            null, [403, 404]);
        return data && data.workflow_runs.length > 0 ? data.workflow_runs[0] : null;
    }
}
