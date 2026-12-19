import { expect } from "chai";
import { GitHub, parseRepoUrl, targetBranch, workflowPath } from "../../../build-web/js/github.js";
import { FakeGitHub } from "../fake-github.mjs";

async function failure(promise) {
    try {
        await promise;
    } catch (error) {
        return error;
    }
    throw new Error("expected an error");
}

describe("web: GitHub API client", () => {
    let fake;
    let github;
    beforeEach(() => {
        fake = new FakeGitHub();
        github = new GitHub("goodtoken", fake.handle);
    });

    it("parses repository URLs", () => {
        for (const url of ["https://github.com/Owner/re.po", "https://github.com/Owner/re.po.git", "https://www.github.com/Owner/re.po/",
                           "git@github.com:Owner/re.po.git", " https://github.com/Owner/re.po "]) {
            expect(parseRepoUrl(url), url).to.eql({owner: "Owner", repo: "re.po"});
        }
        for (const url of ["", "https://gitlab.com/a/b", "https://github.com/a", "https://github.com/a/b/tree/main", "javascript:alert(1)"]) {
            expect(parseRepoUrl(url), url).to.eql(null);
        }
    });

    it("chooses the branch like the desktop app", () => {
        expect(targetBranch("master", "main")).to.eql("main");
        expect(targetBranch("main", "master")).to.eql("master");
        expect(targetBranch("feature", "main")).to.eql("feature");
        expect(targetBranch("master", "develop")).to.eql("master");
    });

    it("checks the token", async () => {
        expect(await github.getUser()).to.deep.include({login: "testuser", scopes: ["repo", "workflow"]});
        expect((await failure(new GitHub("bad", fake.handle).getUser())).status).to.eql(401);
        fake.scopes = "gist, public_repo";
        expect((await failure(github.getUser())).message).to.contain("repo scope");
        fake.scopes = null;
        const fineGrained = new FakeGitHub({token: "github_pat_x", scopes: null});
        expect((await new GitHub("github_pat_x", fineGrained.handle).getUser()).scopes).to.eql(null);
    });

    it("commits a file in one commit and leaves other files alone", async () => {
        fake.addRepo("o/r", {files: {"README": "hi", "a/.htaccess": "old"}});
        const result = await github.commitFiles({owner: "o", repo: "r", branch: "main", defaultBranch: "main",
                                                 files: [{path: "a/.htaccess", content: "new ü"}], message: "msg"});
        expect(result).to.deep.include({changed: true, created: false, branch: "main"});
        expect(result.commitUrl).to.match(/^https:\/\/github.com\/o\/r\/commit\//);
        expect(fake.files("o/r", "main")).to.eql({"README": "hi", "a/.htaccess": "new ü"});
        expect(fake.lastCommit("o/r", "main").message).to.eql("msg");
    });

    it("does not commit when nothing changes", async () => {
        fake.addRepo("o/r", {files: {".htaccess": "same"}});
        const before = fake.lastCommit("o/r", "main");
        const result = await github.commitFiles({owner: "o", repo: "r", branch: "main", defaultBranch: "main",
                                                 files: [{path: ".htaccess", content: "same"}], message: "msg"});
        expect(result.changed).to.eql(false);
        expect(fake.lastCommit("o/r", "main")).to.eql(before);
    });

    it("creates a new branch from the default branch", async () => {
        fake.addRepo("o/r", {files: {"README": "hi"}});
        const result = await github.commitFiles({owner: "o", repo: "r", branch: "feature/x", defaultBranch: "main",
                                                 files: [{path: "f", content: "c"}], message: "msg"});
        expect(result).to.deep.include({changed: true, created: true, branch: "feature/x"});
        expect(fake.files("o/r", "feature/x")).to.eql({"README": "hi", "f": "c"});
        expect(fake.files("o/r", "main")).to.eql({"README": "hi"});
    });

    it("commits to an empty repository", async () => {
        fake.addRepo("o/r", {empty: true});
        const result = await github.commitFiles({owner: "o", repo: "r", branch: "main", defaultBranch: "main",
                                                 files: [{path: "a/.htaccess", content: "ü"}], message: "msg"});
        expect(result.changed).to.eql(true);
        expect(fake.files("o/r", "main")).to.eql({"a/.htaccess": "ü"});
    });

    it("reports missing repositories and missing rights", async () => {
        expect((await failure(github.getRepo("o", "missing"))).message).to.contain("not found");
        fake.addRepo("o/readonly", {push: false});
        expect(await github.getRepo("o", "readonly")).to.deep.include({canPush: false, defaultBranch: "main"});
        const error = await failure(github.commitFiles({owner: "o", repo: "readonly", branch: "main", defaultBranch: "main",
                                                        files: [{path: "f", content: "c"}], message: "m"}));
        expect(error.status).to.eql(403);
    });

    it("reads files and workflow runs", async () => {
        const repo = fake.addRepo("o/r", {files: {[workflowPath]: "name: ü\n".repeat(50)}});
        expect(await github.getFileText("o", "r", workflowPath, "main")).to.eql("name: ü\n".repeat(50));
        expect(await github.getFileText("o", "r", "missing", "main")).to.eql(null);
        expect(await github.latestRun("o", "r", "culturize-link-check.yml")).to.eql(null);
        repo.runs.push({status: "completed", conclusion: "success", html_url: "https://github.com/o/r/actions/runs/1"});
        expect((await github.latestRun("o", "r", "culturize-link-check.yml")).conclusion).to.eql("success");
    });

    it("needs the workflow scope to install a workflow", async () => {
        fake.addRepo("o/r");
        fake.scopes = "repo";
        const error = await failure(github.commitFiles({owner: "o", repo: "r", branch: "main", defaultBranch: "main",
                                                        files: [{path: workflowPath, content: "x"}], message: "m"}));
        expect(error.status).to.eql(404);
    });
});
