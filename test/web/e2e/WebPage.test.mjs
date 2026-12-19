/**
 * Drives the web page in Chromium (Electron, without Node.js integration).
 * GitHub is replaced by an in-memory fake, every other request outside the test server is blocked.
 */
import { expect } from "chai";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { parse } from "yaml";
import { serve } from "../../../scripts/serve-web.mjs";
import { FakeGitHub } from "../fake-github.mjs";

const root = path.join(import.meta.dirname, "..", "..", "..");
const require = createRequire(import.meta.url);

describe("Web page", function() {
    this.timeout(60000);

    let server;
    let base;
    let dir;
    let app;
    let page;
    let fake;
    let problems;

    before(async () => {
        server = serve(0);
        await new Promise((resolve) => server.once("listening", resolve));
        base = `http://127.0.0.1:${server.address().port}`;
    });
    after(() => server.close());

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "culturize-web-"));
        fs.mkdirSync(path.join(dir, "downloads"));
        fake = new FakeGitHub();
        fake.addRepo("testuser/repo", {files: {"README.md": "hello"}});
        fake.addRepo("other/readonly", {push: false});

        app = await _electron.launch({
            executablePath: require("electron"),
            args: [path.join(root, "test", "web", "e2e", "browser.cjs"), `--user-data-dir=${path.join(dir, "profile")}`],
            env: {...process.env, CULTURIZE_DOWNLOADS: path.join(dir, "downloads")},
        });
        const context = app.context();
        // Nothing may leave this computer
        await context.route((url) => url.hostname !== "127.0.0.1" && url.protocol.startsWith("http"), (route) => route.abort());
        await context.route("https://api.github.com/**", async (route) => {
            const request = route.request();
            const cors = {
                "access-control-allow-origin": "*",
                "access-control-expose-headers": "ETag, Link, Location, X-OAuth-Scopes, X-GitHub-SSO, X-RateLimit-Remaining",
            };
            if (request.method() === "OPTIONS") {
                return route.fulfill({status: 204, headers: {...cors, "access-control-allow-methods": "GET, POST, PATCH, PUT",
                    "access-control-allow-headers": "Authorization, Content-Type, X-GitHub-Api-Version"}});
            }
            const response = await fake.handle(request.url(), {
                method: request.method(), body: request.postData(), headers: {Authorization: request.headers().authorization},
            });
            return route.fulfill({status: response.status, headers: {...cors, ...Object.fromEntries(response.headers)},
                                  body: await response.text()});
        });
        page = await app.firstWindow();
        problems = [];
        page.on("console", (message) => {
            if (message.type() === "error") {
                problems.push(message.text());
            }
        });
        page.on("pageerror", (error) => problems.push(error.message));
        await page.goto(`${base}/index.html`);
    });

    afterEach(async () => {
        await app.close();
        fs.rmSync(dir, {recursive: true, force: true});
        // Failed requests are expected (wrong tokens, the blocked avatar), script and CSP errors are not
        expect(problems.filter((p) => !p.startsWith("Failed to load resource"))).to.eql([]);
    });

    async function login(remember = false) {
        await page.fill("#github-pat", "goodtoken");
        if (remember) {
            await page.check("#remember");
        }
        await page.click("#validate_button");
        await page.waitForURL(/app\.html/);
        await page.waitForFunction(() => document.getElementById("p-username").textContent === "testuser");
    }

    function csvFile(name, content) {
        const file = path.join(dir, name);
        fs.writeFileSync(file, content);
        return file;
    }

    async function fillForm(file, {server_ = "apache", url = "https://github.com/testuser/repo"} = {}) {
        await page.setInputFiles("#csvfile", file);
        await page.waitForFunction(() => document.getElementById("csvpath").value !== "");
        await page.fill("#subdir", "my/dir");
        await page.fill("#github", url);
        await page.dispatchEvent("#github", "change");
        await page.check("#" + server_);
    }

    const feedback = async (pattern) => {
        await page.waitForFunction((source) => new RegExp(source).test(document.getElementById("feedback").textContent),
                                   pattern.source, {timeout: 10000})
            .catch(async (error) => { throw new Error(`${error.message}\nfeedback: ${await page.textContent("#feedback")}`); });
        return page.textContent("#feedback");
    };

    const sample = "PID,document type,URL,enabled\n1,doc,https://test.test/1,1\n2,doc,https://test.test/2?a=%20,1\nb@d,doc,bad,1\n";

    it("signs in, keeps the token for the tab only, and logs out", async () => {
        await page.fill("#github-pat", "badtoken");
        await page.click("#validate_button");
        await page.waitForSelector("#login-error-feedback >> text=invalid");

        await login();
        expect(await page.evaluate(() => [sessionStorage.length, localStorage.length])).to.eql([1, 0]);
        await page.reload();
        await page.waitForFunction(() => document.getElementById("p-username").textContent === "testuser");

        await page.click("#logout");
        await page.waitForURL(/index\.html/);
        expect(await page.evaluate(() => [sessionStorage.length, localStorage.length])).to.eql([0, 0]);
        await page.goto(`${base}/app.html`);
        await page.waitForURL(/index\.html/);
    });

    it("remembers the token when asked, and sends an expired token back to the sign in", async () => {
        await login(true);
        expect(await page.evaluate(() => localStorage.getItem("culturize-token"))).to.eql("goodtoken");
        fake.token = "newtoken";
        await page.reload();
        await page.waitForURL(/index\.html\?reason=expired/);
        await page.waitForSelector("#login-error-feedback >> text=expired");
        expect(await page.evaluate(() => localStorage.length)).to.eql(0);
    });

    it("validates a CSV file, without ever running its content", async () => {
        await login();
        const inject = (name) => `<img src=x onerror=window.${name}=1>`;
        const file = csvFile(inject("fromName").replace(/[<>/]/g, "_") + ".csv", sample +
            ["pid", "doc", "url", "enabled"].map(inject).join(",") + "\n");
        await fillForm(file);
        await page.click("#validate_button");
        expect(await feedback(/Done!/)).to.contain("Checked 4 rows and found 2 errors.");
        expect(await page.locator("#tbody tr.valid").count()).to.eql(2);
        expect(await page.locator("#tbody tr.invalid").count()).to.eql(2);
        expect(await page.textContent("#tbody tr:last-child")).to.contain(inject("pid"));
        expect(await page.locator("#results img").count()).to.eql(0);
        expect(await page.evaluate(() => Object.keys(window).filter((k) => ["pid", "doc", "url", "enabled"].includes(k)))).to.eql([]);

        await page.click("#results-toggle");
        expect(await page.locator("#tbody tr.valid").first().isVisible()).to.eql(false);

        await page.click("#results-download");
        const downloads = path.join(dir, "downloads");
        for (let i = 0; i < 50 && fs.readdirSync(downloads).length === 0; i++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const [report] = fs.readdirSync(downloads);
        expect(report).to.match(/\.csv-\d{4}-\d\d-\d\d_\d{6}-report\.html$/);
        const html = fs.readFileSync(path.join(downloads, report), "utf8");
        expect(html).to.contain("&lt;img src=x onerror=window.pid=1&gt;");
        expect(html).to.not.contain("<img");
    });

    it("uploads an Apache configuration and installs the link check", async () => {
        await login();
        await fillForm(csvFile("data.csv", sample));
        await page.waitForSelector("#linkcheck-status >> text=not installed");
        await page.click("#publish_button");
        expect(await feedback(/successful|rror|not/)).to.contain("Upload successful! (2 rows used, 1 rejected)");
        expect(await page.getAttribute("#feedback a[target=_blank]", "href")).to.match(/^https:\/\/github.com\/testuser\/repo\/commit\//);
        expect(fake.files("testuser/repo", "main")["my/dir/.htaccess"]).to.eql("Options +FollowSymLinks\nRewriteEngine on\n\n" +
            "RewriteRule doc/1$ https://test.test/1 [R=302,NC,NE,L]\nRewriteRule doc/2$ https://test.test/2?a=\\%20 [R=302,NC,NE,L]\n");
        expect(fake.lastCommit("testuser/repo", "main").message).to.eql("Culturize Import");
        expect(await page.textContent("#hist-items")).to.contain("data.csv - ");

        await page.click("#publish_button");
        expect(await feedback(/Nothing to upload/)).to.contain("my/dir/.htaccess on main is up to date");

        await page.click("#linkcheck-install");
        await page.waitForSelector("#linkcheck-status >> text=is installed");
        const workflow = fake.files("testuser/repo", "main")[".github/workflows/culturize-link-check.yml"];
        expect(workflow).to.eql(fs.readFileSync(path.join(root, "web", "culturize-link-check.yml"), "utf8"));
        expect(parse(workflow).name).to.eql("CultURIze link check");
        expect(await page.isVisible("#linkcheck-install")).to.eql(false);
    });

    it("uploads an Nginx configuration to a new branch and restores the history", async () => {
        await login();
        await fillForm(csvFile("data.csv", sample), {server_: "nginx"});
        await page.click("#extra_button");
        await page.fill("#branch", "feature");
        await page.fill("#commit_msg", "my message");
        await page.click("#publish_button");
        expect(await feedback(/successful|rror|not/)).to.contain("Upload successful!");
        expect(fake.files("testuser/repo", "feature")["my/dir/nginx_redirect.conf"])
            .to.eql("rewrite /my/dir/doc/1$ https://test.test/1 redirect ;\nrewrite /my/dir/doc/2$ https://test.test/2?a=%20 redirect ;\n");
        expect(fake.files("testuser/repo", "main")).to.eql({"README.md": "hello"});

        await page.reload();
        await page.waitForFunction(() => document.getElementById("p-username").textContent === "testuser");
        await page.hover("#history_button");
        await page.click("#hist-items p");
        expect(await page.inputValue("#branch")).to.eql("feature");
        expect(await page.isChecked("#nginx")).to.eql(true);
        expect(await page.textContent("#feedback")).to.contain("Choose the file data.csv again");
    });

    it("explains what is wrong", async () => {
        await login();
        await fillForm(csvFile("data.csv", sample), {url: "https://gitlab.com/a/b"});
        await page.click("#publish_button");
        expect(await feedback(/not a valid GitHub repository/)).to.contain("gitlab.com");

        await fillForm(csvFile("data.csv", sample), {url: "https://github.com/other/readonly"});
        await page.click("#publish_button");
        expect(await feedback(/not allowed/)).to.contain("You are not allowed to push to other/readonly.");

        // The same file, edited and chosen again
        await fillForm(csvFile("data.csv", sample + "1,doc,https://test.test/x,1\n"));
        await page.click("#publish_button");
        await feedback(/Duplicates found, validate CSV first!/);

        // Edited but not chosen again: the browser refuses to read it, never use an old copy
        csvFile("data.csv", sample + "3,doc,https://test.test/3,1\n");
        await page.click("#validate_button");
        await feedback(/can't be read anymore, choose it again/);
        await page.setInputFiles("#csvfile", path.join(dir, "data.csv"));
        await page.click("#validate_button");
        expect(await feedback(/Done!/)).to.contain("Checked 4 rows");
        expect(await page.isEnabled("#publish_button")).to.eql(true);
        expect(await page.isEnabled("#logout")).to.eql(true);
    });

    it("looks like the desktop app", async () => {
        await page.screenshot({path: path.join(os.tmpdir(), "culturize-web-login.png")});
        await login();
        await fillForm(csvFile("data.csv", sample));
        await page.waitForSelector("#linkcheck-status >> text=not installed");
        await page.click("#validate_button");
        await feedback(/Done!/);
        await page.screenshot({path: path.join(os.tmpdir(), "culturize-web-app.png"), fullPage: true});
    });
});
