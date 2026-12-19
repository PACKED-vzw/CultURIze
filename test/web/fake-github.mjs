/**
 * An in-memory GitHub REST API, just enough for the web page: users, repositories, refs, commits,
 * trees, contents and workflow runs. Use handle() as a fetch implementation.
 */
import { createHash } from "node:crypto";

const sha = (value) => createHash("sha1").update(JSON.stringify(value)).digest("hex");

export class FakeGitHub {
    constructor({token = "goodtoken", scopes = "repo, workflow", login = "testuser"} = {}) {
        this.token = token;
        this.scopes = scopes;
        this.login = login;
        this.repos = new Map();
        this.requests = [];
    }

    /** @param {{empty?: boolean, push?: boolean, defaultBranch?: string, files?: object}} options */
    addRepo(fullName, {empty = false, push = true, defaultBranch = "main", files = {}} = {}) {
        const repo = {fullName, defaultBranch, push, refs: new Map(), commits: new Map(), trees: new Map(), runs: []};
        if (!empty) {
            const tree = this.storeTree(repo, files);
            const commit = this.storeCommit(repo, "initial", tree, []);
            repo.refs.set(defaultBranch, commit);
        }
        this.repos.set(fullName.toLowerCase(), repo);
        return repo;
    }

    storeTree(repo, files) {
        const id = sha(Object.entries(files).sort());
        repo.trees.set(id, {...files});
        return id;
    }

    storeCommit(repo, message, tree, parents) {
        const id = sha([message, tree, parents, repo.commits.size]);
        repo.commits.set(id, {message, tree, parents});
        return id;
    }

    /** @returns the files of a branch, or null */
    files(fullName, branch) {
        const repo = this.repos.get(fullName.toLowerCase());
        const head = repo.refs.get(branch);
        return head ? repo.trees.get(repo.commits.get(head).tree) : null;
    }

    lastCommit(fullName, branch) {
        const repo = this.repos.get(fullName.toLowerCase());
        return repo.commits.get(repo.refs.get(branch));
    }

    /** A fetch implementation */
    handle = async (url, options = {}) => {
        const method = options.method || "GET";
        const {pathname, searchParams, hostname} = new URL(url);
        const body = options.body ? JSON.parse(options.body) : null;
        this.requests.push({method, path: pathname, body});
        const reply = (status, data = null, headers = {}) => new Response(data === null ? null : JSON.stringify(data),
            {status, headers: {"content-type": "application/json", ...headers}});
        if (hostname !== "api.github.com") {
            return reply(404, {message: "Not Found"});
        }
        const auth = (options.headers || {}).Authorization;
        if (auth !== `Bearer ${this.token}`) {
            return reply(401, {message: "Bad credentials"});
        }
        if (pathname === "/user") {
            const headers = this.scopes === null ? {} : {"x-oauth-scopes": this.scopes};
            return reply(200, {login: this.login, avatar_url: "https://avatars.githubusercontent.com/u/1"}, headers);
        }
        const match = pathname.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
        const repo = match && this.repos.get(`${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`.toLowerCase());
        if (!repo) {
            return reply(404, {message: "Not Found"});
        }
        const rest = match[3] || "";
        const head = (branch) => repo.refs.get(branch);
        const empty = repo.refs.size === 0;
        const writeDenied = () => (repo.push ? null : reply(403, {message: "Resource not accessible by personal access token"}));
        const workflowDenied = (paths) => (paths.some((p) => p.startsWith(".github/workflows/")) && !this.scopes?.includes("workflow")
            ? reply(404, {message: "Not Found"}) : null);
        let m;

        if (rest === "" && method === "GET") {
            return reply(200, {full_name: repo.fullName, default_branch: repo.defaultBranch, permissions: {push: repo.push},
                               html_url: `https://github.com/${repo.fullName}`});
        }
        if ((m = rest.match(/^\/git\/ref\/heads\/(.+)$/)) && method === "GET") {
            if (empty) {
                return reply(409, {message: "Git Repository is empty."});
            }
            const branch = decodeURIComponent(m[1]);
            return head(branch) ? reply(200, {ref: `refs/heads/${branch}`, object: {sha: head(branch), type: "commit"}})
                : reply(404, {message: "Not Found"});
        }
        if (rest === "/git/refs" && method === "POST") {
            const branch = body.ref.replace(/^refs\/heads\//, "");
            if (head(branch)) {
                return reply(422, {message: "Reference already exists"});
            }
            if (!repo.commits.has(body.sha)) {
                return reply(422, {message: "Object does not exist"});
            }
            repo.refs.set(branch, body.sha);
            return reply(201, {ref: body.ref, object: {sha: body.sha}});
        }
        if ((m = rest.match(/^\/git\/commits\/(\w+)$/)) && method === "GET") {
            const commit = repo.commits.get(m[1]);
            return commit ? reply(200, {sha: m[1], tree: {sha: commit.tree}}) : reply(404, {message: "Not Found"});
        }
        if (rest === "/git/trees" && method === "POST") {
            const files = {...repo.trees.get(body.base_tree)};
            for (const entry of body.tree) {
                files[entry.path] = entry.content;
            }
            return reply(201, {sha: this.storeTree(repo, files)});
        }
        if (rest === "/git/commits" && method === "POST") {
            const id = this.storeCommit(repo, body.message, body.tree, body.parents);
            return reply(201, {sha: id, html_url: `https://github.com/${repo.fullName}/commit/${id}`});
        }
        if ((m = rest.match(/^\/git\/refs\/heads\/(.+)$/)) && method === "PATCH") {
            const branch = decodeURIComponent(m[1]);
            const files = repo.trees.get(repo.commits.get(body.sha).tree);
            const denied = writeDenied() || workflowDenied(Object.keys(files).filter((p) => {
                const old = this.files(repo.fullName, branch) || {};
                return old[p] !== files[p];
            }));
            if (denied) {
                return denied;
            }
            if (!repo.commits.get(body.sha).parents.includes(head(branch))) {
                return reply(422, {message: "Update is not a fast forward"});
            }
            repo.refs.set(branch, body.sha);
            return reply(200, {ref: `refs/heads/${branch}`, object: {sha: body.sha}});
        }
        if ((m = rest.match(/^\/contents\/(.+)$/))) {
            const path = m[1].split("/").map(decodeURIComponent).join("/");
            if (method === "GET") {
                const files = empty ? null : this.files(repo.fullName, searchParams.get("ref") || repo.defaultBranch);
                if (!files || files[path] === undefined) {
                    return reply(404, {message: "Not Found"});
                }
                const content = Buffer.from(files[path]).toString("base64").replace(/(.{60})/g, "$1\n");
                return reply(200, {type: "file", path, content, encoding: "base64"});
            }
            if (method === "PUT") {
                const denied = writeDenied() || workflowDenied([path]);
                if (denied) {
                    return denied;
                }
                const branch = body.branch || repo.defaultBranch;
                const parent = head(branch);
                const files = parent ? {...repo.trees.get(repo.commits.get(parent).tree)} : {};
                files[path] = Buffer.from(body.content, "base64").toString("utf8");
                const id = this.storeCommit(repo, body.message, this.storeTree(repo, files), parent ? [parent] : []);
                repo.refs.set(branch, id);
                return reply(201, {commit: {sha: id, html_url: `https://github.com/${repo.fullName}/commit/${id}`}});
            }
        }
        if (/^\/actions\/workflows\/[^/]+\/runs$/.test(rest) && method === "GET") {
            return reply(200, {total_count: repo.runs.length, workflow_runs: repo.runs.slice(0, 1)});
        }
        return reply(404, {message: `fake: ${method} ${rest} not implemented`});
    };
}
