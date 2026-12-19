/**
 * Runs the script of the link check workflow, as GitHub would, against a local web server.
 */
import { expect } from "chai";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";

const root = path.join(import.meta.dirname, "..", "..", "..");

describe("web: link check workflow", () => {
    const workflow = parse(fs.readFileSync(path.join(root, "web", "culturize-link-check.yml"), "utf8"));
    const step = workflow.jobs.check.steps.find((s) => s.shell === "node {0}");
    let dir;
    let server;
    let base;
    let requests;

    before((done) => {
        server = http.createServer((req, res) => {
            requests.push(`${req.method} ${req.url}`);
            const status = {"/ok": 200, "/redirect": 302, "/head-not-allowed": req.method === "HEAD" ? 405 : 200, "/a%20b": 200}[req.url];
            if (req.url === "/slow") {
                return setTimeout(() => res.writeHead(200).end(), 3000);
            }
            res.writeHead(status || 404, status === 302 ? {Location: "/ok"} : {}).end();
        });
        server.listen(0, "127.0.0.1", () => {
            base = `http://127.0.0.1:${server.address().port}`;
            done();
        });
    });
    after((done) => {
        server.closeAllConnections();
        server.close(done);
    });
    beforeEach(() => {
        requests = [];
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "culturize-linkcheck-"));
    });
    afterEach(() => fs.rmSync(dir, {recursive: true, force: true}));

    /** Runs the script without blocking, the web server of the test must answer */
    async function run(files) {
        for (const [file, content] of Object.entries(files)) {
            fs.mkdirSync(path.join(dir, path.dirname(file)), {recursive: true});
            fs.writeFileSync(path.join(dir, file), content);
        }
        const script = path.join(dir, "..", path.basename(dir) + "-script");
        fs.writeFileSync(script, step.run);
        const summary = path.join(dir, "..", path.basename(dir) + "-summary.md");
        const result = await new Promise((resolve) => {
            const env = {...process.env, ...step.env, TIMEOUT: "1", GITHUB_STEP_SUMMARY: summary};
            execFile(process.execPath, [script], {cwd: dir, encoding: "utf8", env}, (error, stdout, stderr) =>
                resolve({status: error ? error.code : 0, stdout, stderr}));
        });
        const output = {status: result.status, stdout: result.stdout, stderr: result.stderr,
                        summary: fs.existsSync(summary) ? fs.readFileSync(summary, "utf8") : ""};
        fs.rmSync(script);
        fs.rmSync(summary, {force: true});
        return output;
    }

    it("is a valid workflow that installs without other files", () => {
        expect(workflow.on.push.paths).to.eql(["**/.htaccess", "**/nginx_redirect.conf"]);
        expect(workflow.on).to.have.keys("push", "schedule", "workflow_dispatch");
        expect(workflow.permissions).to.eql({contents: "read"});
        expect(workflow.jobs.check.steps[0].uses).to.match(/^actions\/checkout@v\d+$/);
        expect(step.run).to.be.a("string");
    });

    it("passes when every URL works", async () => {
        const out = await run({
            "museum/.htaccess": "Options +FollowSymLinks\nRewriteEngine on\n\n" +
                `RewriteRule data/1$ ${base}/ok [R=302,NC,NE,L]\nRewriteRule 2$ ${base}/redirect [R=302,NC,NE,L]\n` +
                `RewriteRule 3$ ${base}/a\\%20b [R=302,NC,NE,L]\n`,
            "other/nginx_redirect.conf": `rewrite /other/doc/1$ ${base}/head-not-allowed redirect ;\n`,
            "other/.htaccess.bak": `RewriteRule x$ ${base}/missing [R=302]\n`,
        });
        expect(out.status, out.stderr).to.eql(0);
        expect(out.summary).to.contain("Checked 4 URLs of 4 redirections in 2 files: all work.");
        expect(requests).to.include.members(["HEAD /ok", "HEAD /redirect", "HEAD /a%20b", "HEAD /head-not-allowed", "GET /head-not-allowed"]);
    });

    it("fails and lists broken URLs, checking each URL once", async () => {
        const closed = http.createServer();
        await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
        const refused = `http://127.0.0.1:${closed.address().port}/`;
        await new Promise((resolve) => closed.close(resolve));
        const out = await run({
            ".htaccess": `RewriteRule a$ ${base}/missing [R=302]\nRewriteRule b$ ${base}/missing [R=302]\n` +
                `RewriteRule c$ ${base}/slow [R=302]\nRewriteRule d$ ${refused} [R=302]\nRewriteRule e$ ${base}/ok [R=302]\n`,
            "x/nginx_redirect.conf": `rewrite /x/p$ ${base}/miss|ing redirect ;\n`,
        });
        expect(out.status).to.eql(1);
        expect(out.summary).to.contain("Checked 5 URLs of 6 redirections in 2 files: **5 broken.**");
        expect(out.summary).to.contain(`| .htaccess | 1 | a | ${base}/missing | HTTP 404 |`);
        expect(out.summary).to.contain("| No answer |");
        expect(out.summary).to.contain("| ECONNREFUSED |");
        expect(out.summary).to.contain("miss\\|ing");
        expect(out.stdout).to.contain(`::error file=.htaccess,line=1::${base}/missing: HTTP 404`);
        expect(requests.filter((r) => r === "HEAD /missing")).to.have.length(1);
    }).timeout(10000);

    it("passes when there is nothing to check", async () => {
        const out = await run({"README.md": "hello"});
        expect(out.status).to.eql(0);
        expect(out.summary).to.contain("No redirections found");
    });
});
