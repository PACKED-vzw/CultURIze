/**
 * @file Storage of the token and the history in the browser.
 * The token is kept for the browser tab only, unless the user asks to be remembered.
 */

const TOKEN = "culturize-token";
const HISTORY = "culturize-history";

export function getToken() {
    return sessionStorage.getItem(TOKEN) || localStorage.getItem(TOKEN);
}

export function saveToken(token, remember) {
    forgetToken();
    (remember ? localStorage : sessionStorage).setItem(TOKEN, token);
}

export function forgetToken() {
    sessionStorage.removeItem(TOKEN);
    localStorage.removeItem(TOKEN);
}

export function getHistory() {
    try {
        const history = JSON.parse(localStorage.getItem(HISTORY));
        return Array.isArray(history) ? history : [];
    } catch {
        return [];
    }
}

const sameArguments = (a, b) => ["filename", "subdir", "repoUrl", "branch", "commitMsg", "forApache"].every((k) => a[k] === b[k]);

/** Keeps the 5 latest entries, like the desktop app */
export function addHistory(entry) {
    const history = getHistory().filter((item) => !sameArguments(item, entry));
    history.unshift(entry);
    localStorage.setItem(HISTORY, JSON.stringify(history.slice(0, 5)));
    return getHistory();
}

export function forgetAll() {
    forgetToken();
    localStorage.removeItem(HISTORY);
}
