/**
 * Preloaded in the Electron main process by the end-to-end tests (electron -r).
 * Replaces the GitHub API and the native file dialog, so no test ever contacts github.com.
 */
const replies = {
    "/": {},
    "/user": {login: "testuser", avatar_url: ""},
    "/repos/PACKED-vzw/CultURIze/releases/latest": {tag_name: "v999.0.0"},
    "/repos/testuser/repo": {default_branch: "main"},
};

globalThis.fetch = async (url, options) => {
    const {hostname, pathname} = new URL(url);
    const valid = options.headers.authorization === "token goodtoken";
    const known = hostname === "api.github.com" && pathname in replies;
    const status = !valid ? 401 : known ? 200 : 404;
    const body = status === 200 ? replies[pathname] : {message: `mock ${status}`};
    return new Response(options.method === "HEAD" ? null : JSON.stringify(body), {
        status,
        headers: {"content-type": "application/json", "x-oauth-scopes": "repo, gist"},
    });
};

const {dialog} = require("electron");
dialog.showOpenDialog = async () => ({canceled: false, filePaths: [process.env.CULTURIZE_TEST_CSV]});
