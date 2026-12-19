import { Octokit } from "@octokit/rest";
import { expect } from "chai";
import { getUserInfo } from "../../../src/main/Api/GithubUser";
import { getDefaultBranch, getLatestRelease } from "../../../src/main/Api/Release";

/** Real Octokit client on top of a fake fetch, so the generated requests are verified. */
describe("GitHub API requests", () => {
    let requests: Array<{ method: string, url: string, auth: string }>;

    function client(scopes: string): Octokit {
        requests = [];
        const replies: { [url: string]: any } = {
            "/": {},
            "/user": {login: "testuser", avatar_url: "testURL"},
            "/repos/PACKED-vzw/CultURIze/releases/latest": {tag_name: "v1.2.3"},
            "/repos/owner/repo": {default_branch: "main"},
        };
        const fetch = async (url: string, options: any) => {
            requests.push({method: options.method, url, auth: options.headers.authorization});
            const body = replies[new URL(url).pathname];
            return new Response(options.method === "HEAD" ? null : JSON.stringify(body), {
                status: 200,
                headers: {"content-type": "application/json", "x-oauth-scopes": scopes},
            });
        };
        return new Octokit({auth: "token secret", request: {fetch}});
    }

    it("retrieves the user", async () => {
        const user = await getUserInfo("secret", client("gist, repo"));
        expect(user).to.deep.include({userName: "testuser", avatarURL: "testURL", token: "secret"});
        expect(requests).to.eql([
            {method: "HEAD", url: "https://api.github.com/", auth: "token secret"},
            {method: "GET", url: "https://api.github.com/user", auth: "token secret"},
        ]);
    });

    it("refuses a token without the repo scope", async () => {
        let message = "";
        try {
            await getUserInfo("secret", client("gist, public_repo"));
        } catch (error) {
            message = (error as Error).message;
        }
        expect(message).to.eql("wrong scope");
    });

    it("retrieves the latest release and the default branch", async () => {
        const octokit = client("repo");
        expect((await getLatestRelease(octokit)).getVersion()).to.eql([1, 2, 3]);
        expect(await getDefaultBranch(octokit, "owner", "repo")).to.eql("main");
    });
});
