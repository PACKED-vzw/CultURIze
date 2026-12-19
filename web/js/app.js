/**
 * @file The main page: the same form and flow as static/main.html of the desktop app.
 * Nothing that comes from a CSV file, GitHub or the user is ever inserted as HTML.
 */
import {
    configFileName, convert, countErrors, dirRegex, errorDescriptions, parseCSV, PublishFormDefaults, reportDocument,
} from "./core.js";
import { GitHub, parseRepoUrl, targetBranch, workflowPath } from "./github.js";
import { addHistory, forgetAll, forgetToken, getHistory, getToken } from "./session.js";

const $ = (id) => document.getElementById(id);
const token = getToken();
if (!token) {
    location.replace("index.html");
}
const github = new GitHub(token);

const csvFile = $("csvfile");
const csvPathField = $("csvpath");
const subdirField = $("subdir");
const githubUrlField = $("github");
const apache = $("apache");
const nginx = $("nginx");
const branchField = $("branch");
const commitMsgField = $("commit_msg");
const noSubDir = $("no-subdir");
const validateButton = $("validate_button");
const uploadButton = $("publish_button");
const logoutButton = $("logout");
const feedbackDiv = $("feedback-div");
const feedback = $("feedback");

let busy = false;
let optionsAreRevealed = false;
let reportUrl = null;

// The file that was chosen: {name, file}
let csv = null;

branchField.value = PublishFormDefaults.branch;
commitMsgField.value = PublishFormDefaults.commitMessage;

/** @param {...(string|Node)} parts shown as text, or nodes such as links */
function showFeedback(...parts) {
    feedbackDiv.hidden = false;
    feedback.replaceChildren(...parts);
}

function link(text, href, download = null) {
    const a = document.createElement("a");
    a.className = "link";
    a.textContent = text;
    a.href = href;
    if (download) {
        a.download = download;
    } else {
        a.target = "_blank";
        a.rel = "noopener";
    }
    return a;
}

function checkActionPossible() {
    const validatePossible = csv !== null;
    const uploadPossible = validatePossible && githubUrlField.value !== "" && (subdirField.value !== "" || noSubDir.checked);
    validateButton.disabled = busy || !validatePossible;
    validateButton.title = validatePossible ? "" : "CSV file is required";
    uploadButton.disabled = busy || !uploadPossible;
    uploadButton.title = uploadPossible ? "" : 'CSV file, subdirectory and "upload to" are required';
    logoutButton.disabled = busy;
}

function setBusy(value) {
    busy = value;
    checkActionPossible();
}

// --- user

async function loadUser() {
    try {
        const user = await github.getUser();
        $("p-username").textContent = user.login;
        if (user.avatarUrl && user.avatarUrl.startsWith("https://avatars.githubusercontent.com/")) {
            $("p-avatar").src = user.avatarUrl;
        }
    } catch (error) {
        if (error.status === 401) {
            forgetToken();
            location.replace("index.html?reason=expired");
        } else {
            showFeedback(`Could not reach GitHub: ${error.message}`);
        }
    }
}

logoutButton.addEventListener("click", () => {
    forgetToken();
    location.replace("index.html");
});

$("hard-reset").addEventListener("click", () => {
    if (confirm("Forget the history and the token?")) {
        forgetAll();
        location.replace("index.html");
    }
});

// --- form

$("choose").addEventListener("click", () => csvFile.click());
csvPathField.addEventListener("click", () => csvFile.click());

csvFile.addEventListener("change", () => {
    const file = csvFile.files[0];
    if (file) {
        csv = {name: file.name, file};
        csvPathField.value = file.name;
        // Without this, choosing the same file again (after editing it) would not fire "change"
        csvFile.value = "";
    } else if (csv === null) {
        showFeedback("No file selected!");
    }
    checkActionPossible();
});

/** The file is read for every action, so changes made since it was chosen are used */
async function readCSV() {
    try {
        return await csv.file.text();
    } catch {
        throw `The file ${csv.name} can't be read anymore, choose it again.`;
    }
}

for (const field of [subdirField, githubUrlField]) {
    field.addEventListener("input", checkActionPossible);
}
githubUrlField.addEventListener("change", () => updateLinkCheck());

noSubDir.addEventListener("change", () => {
    subdirField.required = !noSubDir.checked;
    checkActionPossible();
});

function showOptions(reveal) {
    optionsAreRevealed = reveal;
    $("opts_more").classList.toggle("hidden-options", !reveal);
    $("extra_button").textContent = reveal ? "Show less" : "Advanced";
}
$("extra_button").addEventListener("click", () => showOptions(!optionsAreRevealed));

$("form").addEventListener("submit", (event) => event.preventDefault());

// --- history

function showHistory(history) {
    const items = $("hist-items");
    if (history.length === 0) {
        return;
    }
    items.replaceChildren(...history.map((entry) => {
        const item = document.createElement("p");
        item.textContent = `${entry.filename} - ${entry.timestamp}`;
        item.addEventListener("click", () => restore(entry));
        return item;
    }));
}

function restore(entry) {
    subdirField.value = entry.subdir;
    githubUrlField.value = entry.repoUrl;
    branchField.value = entry.branch;
    commitMsgField.value = entry.commitMsg;
    noSubDir.checked = entry.noSubDir;
    subdirField.required = !entry.noSubDir;
    apache.checked = entry.forApache;
    nginx.checked = !entry.forApache;
    if (entry.advanced && !optionsAreRevealed) {
        showOptions(true);
    }
    if (csv === null || csv.name !== entry.filename) {
        showFeedback(`Choose the file ${entry.filename} again: a web page can't open it by itself.`);
    }
    updateLinkCheck();
    checkActionPossible();
}

function remember() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const entry = {
        filename: csv.name,
        subdir: subdirField.value,
        repoUrl: githubUrlField.value,
        branch: branchField.value,
        commitMsg: commitMsgField.value,
        forApache: apache.checked,
        noSubDir: noSubDir.checked,
        timestamp: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
            `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    };
    entry.advanced = entry.branch !== PublishFormDefaults.branch || entry.commitMsg !== PublishFormDefaults.commitMessage ||
        entry.noSubDir;
    showHistory(addHistory(entry));
    return entry;
}

// --- reports

function reportLink(title, summary, rows, timestamp) {
    if (reportUrl) {
        URL.revokeObjectURL(reportUrl);
    }
    reportUrl = URL.createObjectURL(new Blob([reportDocument(title, summary, rows)], {type: "text/html"}));
    const name = `${csv.name}-${timestamp.replace(/:/g, "").replace(/ /, "_")}-report.html`;
    return link("Report", reportUrl, name);
}

function cell(text, error = "") {
    const td = document.createElement("td");
    td.textContent = text;
    if (error) {
        td.className = "error";
        td.title = error;
    }
    return td;
}

function showResults(rows, summary, downloadLink) {
    const describe = (row, ...codes) => codes.filter((c) => row.error.includes(c)).map((c) => errorDescriptions[c]).join(", ");
    $("tbody").replaceChildren(...rows.map((row) => {
        const tr = document.createElement("tr");
        tr.className = row.error.length > 0 ? "invalid" : "valid";
        tr.append(cell(row.index), cell(row.enabled, describe(row, "E05")), cell(row.docType, describe(row, "E02", "E03")),
                  cell(row.pid, describe(row, "E01")), cell(row.url, describe(row, "E04")),
                  cell(row.affectedCels.join(","), row.duplicateOf !== -1 ? `Duplicate of row ${row.duplicateOf}` : ""));
        return tr;
    }));
    $("results-summary").textContent = summary;
    $("results-download").href = downloadLink.href;
    $("results-download").download = downloadLink.download;
    $("results-div").hidden = false;
}

$("results-toggle").addEventListener("click", () => {
    const on = $("results").classList.toggle("only-errors");
    $("results-toggle").textContent = on ? "Show all" : "Only show errors";
});

// --- actions

validateButton.addEventListener("click", async () => {
    setBusy(true);
    try {
        const entry = remember();
        showFeedback("Parsing CSV");
        const {rows} = parseCSV(await readCSV(), true);
        const errors = countErrors(rows);
        const summary = `Checked ${rows.length} rows and found ${errors} errors.`;
        const report = reportLink("CSV Validation report", summary, rows, entry.timestamp);
        showResults(rows, summary, report);
        showFeedback(`Done! ${summary}`, document.createElement("br"), report, " ready to download. ",
                     "The URLs are checked by the link check in your repository.");
    } catch (error) {
        showFeedback(String(error));
    } finally {
        setBusy(false);
    }
});

/** Same checks as checkRequestInput in src/main/Actions/Publishing.ts */
function checkInput() {
    if (!parseRepoUrl(githubUrlField.value)) {
        return `"${githubUrlField.value}" is not a valid GitHub repository`;
    }
    const subdir = noSubDir.checked ? "" : subdirField.value;
    if (subdir.length > 0 && !dirRegex.test(subdir)) {
        return `"${subdir}" is not a valid path`;
    }
    if (!csv.name.toLowerCase().endsWith(".csv")) {
        return `The file "${csv.name}" is not a .csv file.`;
    }
    return null;
}

uploadButton.addEventListener("click", async () => {
    setBusy(true);
    try {
        const entry = remember();
        showFeedback("Checking input");
        const problem = checkInput();
        if (problem) {
            throw problem;
        }
        const subdir = noSubDir.checked ? "" : subdirField.value;
        const forApache = apache.checked;

        showFeedback("Converting file");
        const result = convert(await readCSV(), forApache, subdir);

        showFeedback("Checking the repository");
        const {owner, repo} = parseRepoUrl(githubUrlField.value);
        const repository = await github.getRepo(owner, repo);
        if (!repository.canPush) {
            throw `You are not allowed to push to ${repository.fullName}.`;
        }

        showFeedback("Pushing changes");
        const path = (subdir ? subdir + "/" : "") + configFileName(forApache);
        const commit = await github.commitFiles({
            owner, repo, branch: targetBranch(branchField.value, repository.defaultBranch),
            defaultBranch: repository.defaultBranch, files: [{path, content: result.file}], message: commitMsgField.value,
        });

        const counts = `(${result.accepted} rows used, ${result.rejected} rejected)`;
        const summary = `Converted ${result.accepted} rows and rejected ${result.rejected}.`;
        const report = reportLink("CSV Conversion report", summary, result.rows, entry.timestamp);
        if (commit.changed) {
            showFeedback(`Upload successful! ${counts}`, document.createElement("br"), report, " ready to download, ",
                         link("view the commit", commit.commitUrl));
        } else {
            showFeedback(`Nothing to upload, ${path} on ${commit.branch} is up to date ${counts}`,
                         document.createElement("br"), report, " ready to download");
        }
        updateLinkCheck();
    } catch (error) {
        showFeedback(String(error instanceof Error ? error.message : error));
    } finally {
        setBusy(false);
    }
});

// --- link check

let workflowText = null;

async function loadWorkflow() {
    if (workflowText === null) {
        const response = await fetch("culturize-link-check.yml", {cache: "no-cache"});
        workflowText = await response.text();
    }
    return workflowText;
}

let linkCheckRequest = 0;

/** Shows whether the link check is installed in the repository of the form */
async function updateLinkCheck() {
    const request = ++linkCheckRequest;
    const target = parseRepoUrl(githubUrlField.value);
    const div = $("linkcheck-div");
    const status = $("linkcheck-status");
    const run = $("linkcheck-run");
    const install = $("linkcheck-install");
    if (!target) {
        div.hidden = true;
        return;
    }
    try {
        const repository = await github.getRepo(target.owner, target.repo);
        const [installed, latest, expected] = await Promise.all([
            github.getFileText(target.owner, target.repo, workflowPath, repository.defaultBranch),
            github.latestRun(target.owner, target.repo, workflowPath.split("/").pop()),
            loadWorkflow(),
        ]);
        if (request !== linkCheckRequest) {
            return;
        }
        div.hidden = false;
        install.hidden = installed === expected || !repository.canPush;
        install.textContent = installed === null ? "Install link check" : "Update link check";
        if (installed === null) {
            status.textContent = `The link check is not installed in ${repository.fullName}. ` +
                "Install it to have GitHub check every URL after each upload, and every week.";
        } else if (installed !== expected) {
            status.textContent = `A different version of the link check is installed in ${repository.fullName}.`;
        } else {
            status.textContent = `The link check is installed in ${repository.fullName}.`;
        }
        run.replaceChildren();
        if (latest) {
            const outcome = latest.status !== "completed" ? "is running"
                : latest.conclusion === "success" ? "found no broken links" : "found broken links";
            run.append(`The latest link check ${outcome}: `, link("details", latest.html_url));
        }
    } catch (error) {
        if (request === linkCheckRequest) {
            div.hidden = true;
        }
    }
}

$("linkcheck-install").addEventListener("click", async () => {
    const target = parseRepoUrl(githubUrlField.value);
    const install = $("linkcheck-install");
    install.disabled = true;
    try {
        const repository = await github.getRepo(target.owner, target.repo);
        await github.commitFiles({
            ...target, branch: repository.defaultBranch, defaultBranch: repository.defaultBranch,
            files: [{path: workflowPath, content: await loadWorkflow()}], message: "Install the CultURIze link check",
        });
        await updateLinkCheck();
    } catch (error) {
        $("linkcheck-status").textContent = `The link check could not be installed: ${error.message} ` +
            "The token must be allowed to change workflows: a classic token needs the workflow scope, " +
            "a fine-grained token the Workflows read and write permission. " +
            `You can also add the file below to ${workflowPath} in your repository yourself.`;
    } finally {
        install.disabled = false;
    }
});

showHistory(getHistory());
checkActionPossible();
loadUser();
