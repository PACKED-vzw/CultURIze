import { expect } from "chai";
import { execFileSync } from "child_process";
import fs = require("fs");
import os = require("os");
import path = require("path");
import { User } from "../../../src/common/Objects/User";
import { GitRepoManager } from "../../../src/main/Git/Git";

/** Runs the real git command line tool against a local bare repository. */
describe("GitRepoManager with a local remote", () => {
    let dir: string;
    let remote: string;
    const savedEnv = {...process.env};

    const git = (cwd: string, ...args: string[]) => execFileSync("git", args, {cwd, encoding: "utf8", stdio: "pipe"}).trim();

    /** Commits a file straight to the remote, like another user would */
    function commitToRemote(file: string, content: string) {
        const work = fs.mkdtempSync(path.join(dir, "other-"));
        git(work, "clone", "-q", remote, ".");
        fs.writeFileSync(path.join(work, file), content);
        git(work, "add", ".");
        git(work, "commit", "-q", "-m", "other");
        git(work, "push", "-q", "origin", "HEAD:main");
    }

    function manager(branch: string): GitRepoManager {
        const grm = new GitRepoManager("https://github.com/owner/repo", branch, "main",
                                       new User("token", "user", ""), path.join(dir, "work"));
        expect(grm.HTTPSRepoURL).to.eql("https://user:token@github.com/owner/repo.git");
        grm.HTTPSRepoURL = remote;
        return grm;
    }

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "culturize-"));
        fs.writeFileSync(path.join(dir, ".gitconfig"), "[user]\nname = Test\nemail = test@test.test\n");
        process.env.HOME = process.env.USERPROFILE = dir;
        remote = path.join(dir, "repo.git");
        git(dir, "init", "-q", "--bare", "-b", "main", remote);
        commitToRemote("README", "one");
    });

    afterEach(() => {
        process.env = {...savedEnv};
        fs.rmSync(dir, {recursive: true, force: true});
    });

    it("replaces master by the default branch main", () => {
        expect(manager("master").branch).to.eql("main");
        expect(manager("feature").branch).to.eql("feature");
    });

    it("clones, commits and pushes", async () => {
        const grm = manager("main");
        await grm.updateLocalCopy();
        grm.saveStringToFile("content", ".htaccess", "a/b");
        await grm.pushChanges("my message");
        expect(git(remote, "show", "main:a/b/.htaccess")).to.eql("content");
        expect(git(remote, "log", "-1", "--format=%s", "main")).to.eql("my message");
    });

    it("pulls in an existing clone, dropping local changes", async () => {
        await manager("main").updateLocalCopy();
        commitToRemote("README", "two");
        const grm = manager("main");
        fs.writeFileSync(path.join(grm.repoDir, "README"), "local edit");
        await grm.updateLocalCopy();
        expect(fs.readFileSync(path.join(grm.repoDir, "README"), "utf8")).to.eql("two");
    });

    it("creates and pushes a new branch", async () => {
        const grm = manager("feature");
        await grm.updateLocalCopy();
        grm.saveStringToFile("content", "nginx_redirect.conf", "sub");
        await grm.pushChanges("message");
        expect(git(remote, "show", "feature:sub/nginx_redirect.conf")).to.eql("content");
        expect(git(remote, "ls-tree", "-r", "--name-only", "main")).to.eql("README");
    });

    it("fails when the remote does not exist", async () => {
        const grm = manager("main");
        grm.HTTPSRepoURL = path.join(dir, "missing.git");
        let error: any = null;
        try {
            await grm.updateLocalCopy();
        } catch (e) {
            error = e;
        }
        expect(String(error)).to.contain("missing.git");
    });
});
