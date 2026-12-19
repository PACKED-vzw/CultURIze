import { expect } from "chai";
import { execFileSync } from "child_process";
import fs = require("fs");
import http = require("http");
import { AddressInfo } from "net";
import os = require("os");
import path = require("path");
import { _electron, ElectronApplication, Page } from "playwright-core";

const appRoot = process.cwd();

/**
 * Drives the real application. GitHub is replaced by mock-github.js and, for git itself, by a
 * local bare repository (through url.insteadOf in a private .gitconfig).
 */
describe("Application", function() {
    this.timeout(60000);

    let dir: string;
    let remote: string;
    let csv: string;
    let server: http.Server;
    let app: ElectronApplication;
    let page: Page;

    const git = (cwd: string, ...args: string[]) => execFileSync("git", args, {
        cwd, encoding: "utf8", stdio: "pipe", env: {...process.env, HOME: dir, USERPROFILE: dir},
    }).trim();

    async function launch() {
        app = await _electron.launch({
            executablePath: require("electron") as unknown as string,
            args: ["-r", path.join(appRoot, "test/e2e/mock-github.js"), appRoot,
                   `--user-data-dir=${path.join(dir, "userdata")}`],
            env: {
                ...process.env, HOME: dir, USERPROFILE: dir, XDG_CONFIG_HOME: path.join(dir, "config"),
                CULTURIZE_TEST_CSV: csv,
            } as { [key: string]: string },
        });
        page = await app.firstWindow();
    }

    /** Electron does not always exit by itself while a debugger is attached, so insist */
    async function close() {
        const child = app.process();
        const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
        await app.close();
        clearTimeout(timer);
    }

    async function login() {
        await page.waitForSelector("#github-pat");
        await page.fill("#github-pat", "goodtoken");
        await page.click("#validate_button");
        await page.waitForSelector("#csvpath");
    }

    async function fillForm(server_: string, url = "https://github.com/testuser/repo") {
        await page.click(".choose-csv");
        await page.waitForFunction(() => (document.getElementById("csvpath") as HTMLInputElement).value !== "");
        await page.fill("#subdir", "my/dir");
        await page.fill("#github", url);
        await page.dispatchEvent("#github", "change");
        await page.check("#" + server_);
    }

    const feedback = async (pattern: RegExp): Promise<string> => {
        await page.waitForFunction((source) => new RegExp(source).test(document.getElementById("feedback").textContent),
                                   pattern.source);
        return page.textContent("#feedback");
    };

    const reports = () => fs.readdirSync(path.dirname(csv)).filter((f) => f.endsWith("-report.html"));

    const settings = () => {
        return {
            repoDir: path.join(dir, "userdata", "culturize", "repo"),
            data: JSON.parse(fs.readFileSync(path.join(dir, "userdata", "culturize", "culturize.json"), "utf8")),
        };
    };

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "culturize-e2e-"));
        server = http.createServer((req, res) => res.writeHead(req.url === "/ok" ? 200 : 404).end());
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

        fs.mkdirSync(path.join(dir, "config"));
        fs.mkdirSync(path.join(dir, "csv"));
        csv = path.join(dir, "csv", "data.csv");
        fs.writeFileSync(csv, `PID,document type,URL,enabled\n1,doc,${base}/ok,1\n2,doc,${base}/missing,1\n3,doc,bad,1\n`);

        const remotes = path.join(dir, "remotes").replace(/\\/g, "/");
        remote = path.join(dir, "remotes", "testuser", "repo.git");
        fs.writeFileSync(path.join(dir, ".gitconfig"), "[user]\nname = Test\nemail = test@test.test\n" +
            `[url "file://${remotes}/"]\ninsteadOf = https://testuser:goodtoken@github.com/\n`);
        fs.mkdirSync(remote, {recursive: true});
        git(remote, "init", "-q", "--bare", "-b", "main");
        const work = path.join(dir, "work");
        git(dir, "clone", "-q", remote, work);
        git(work, "commit", "-q", "--allow-empty", "-m", "initial");
        git(work, "push", "-q", "origin", "HEAD:main");

        await launch();
    });

    afterEach(async () => {
        await close();
        server.close();
        fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5});
    });

    it("refuses an invalid token", async () => {
        await page.fill("#github-pat", "badtoken");
        await page.click("#validate_button");
        await page.waitForSelector("#login-error-feedback >> text=invalid");
    });

    it("logs in, announces updates, remembers the token and logs out", async () => {
        await login();
        expect(await page.textContent("#p-username")).to.eql("testuser");
        await page.waitForSelector("#update", {state: "visible"});
        expect(settings().data["github-key"]).to.eql("goodtoken");

        await close();
        await launch();
        await page.waitForSelector("#csvpath");

        await page.click("#logout");
        await page.waitForSelector("#github-pat");
        expect(settings().data["github-key"]).to.eql("");
    });

    it("validates a CSV file", async () => {
        await login();
        await fillForm("apache");
        const reportWindow = app.waitForEvent("window");
        await page.click("#validate_button");
        const report = await reportWindow;
        expect(await feedback(/Done!/)).to.contain("Checked 3 rows and found 2 errors.");
        expect(await report.locator("#tbody tr.valid").count()).to.eql(1);
        expect(await report.locator("#tbody tr.invalid").count()).to.eql(2);
        expect(reports()).to.have.length(1);
    });

    it("publishes an Apache configuration, keeps history and resets", async () => {
        await login();
        await fillForm("apache");
        await page.click("#publish_button");
        expect(await feedback(/successful|rror/)).to.contain("Upload successful! (2 rows used, 1 rejected)");
        expect(git(remote, "show", "main:my/dir/.htaccess")).to.match(/RewriteRule doc\/1\$ .*\/ok \[R=302,NC,NE,L\]/);
        expect(git(remote, "log", "-1", "--format=%s", "main")).to.eql("Culturize Import");
        expect(reports()).to.have.length(1);
        expect(await page.textContent("#hist-items")).to.contain("data.csv - ");
        const {repoDir, data} = settings();
        expect(data["input-history"]).to.have.length(1);

        expect(fs.existsSync(repoDir)).to.eql(true);
        await page.click("#hard-reset");
        await page.waitForSelector("#github-pat");
        for (let i = 0; i < 50 && fs.existsSync(repoDir); i++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        expect(fs.existsSync(repoDir)).to.eql(false);
    });

    it("does not run HTML from the CSV file or its name", async () => {
        const inject = (name: string) => `<img src=x onerror=window.${name}=1>`;
        csv = path.join(dir, "csv", inject("fromName") + ".csv");
        fs.writeFileSync(csv, `PID,document type,URL,enabled\n` +
            ["pid", "doctype", "url", "enabled"].map((name) => inject(name)).join(",") + "\n");
        await login();
        await page.fill("#csvpath", csv);
        await page.dispatchEvent("#csvpath", "change");
        const reportWindow = app.waitForEvent("window");
        await page.click("#validate_button");
        const report = await reportWindow;
        await feedback(/Done!/);
        expect(await page.getAttribute("#report", "title")).to.contain("fromName");
        await page.waitForTimeout(500);

        expect(await report.textContent("#tbody tr.invalid")).to.contain(inject("pid"));
        expect(await report.locator("#tbody img").count()).to.eql(0);
        expect(await page.textContent("#hist-items")).to.contain(inject("fromName"));
        expect(await page.locator("#hist-items img, #feedback img").count()).to.eql(0);
        expect(fs.readFileSync(path.join(path.dirname(csv), reports()[0]), "utf8")).to.not.contain("<img");
    });

    it("keeps the token out of the log", async () => {
        await login();
        await fillForm("apache");
        await page.click("#validate_button");
        await feedback(/Done!/);
        await page.click("#publish_button");
        await feedback(/successful|rror/);
        const logs = fs.readdirSync(dir, {recursive: true, encoding: "utf8"}).filter((f) => f.endsWith("main.log"));
        expect(logs).to.have.length(1);
        const content = fs.readFileSync(path.join(dir, logs[0]), "utf8");
        expect(content.match(/Request Data/g)).to.have.length(2);
        expect(content).to.not.contain("goodtoken");
    });

    it("publishes an Nginx configuration on a new branch", async () => {
        await login();
        await fillForm("nginx");
        await page.click("#extra_button");
        await page.fill("#branch", "feature");
        await page.click("#publish_button");
        expect(await feedback(/successful|rror/)).to.contain("Upload successful!");
        expect(git(remote, "show", "feature:my/dir/nginx_redirect.conf")).to.match(/^rewrite \/my\/dir\/doc\/1\$ /);
    });

    it("reports a failing upload", async () => {
        await login();
        await fillForm("apache");
        fs.rmSync(remote, {recursive: true});
        await page.click("#publish_button");
        await feedback(/rror/);
        expect(await page.isEnabled("#publish_button")).to.eql(true);
    });
});
