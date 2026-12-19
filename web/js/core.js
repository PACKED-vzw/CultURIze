/**
 * @file The CSV parsing, validation and web server configuration logic of CultURIze, for the browser.
 * This is a port of src/common/Objects/CSVRow.ts, src/main/Parser/Parser.ts and src/main/Converter,
 * test/web/unit/parity.test.mjs checks that both give the same results.
 */
import { parse } from "../vendor/csv-parse-sync.js";

export const CSVConf = {
    COL_PID: "PID",
    COL_URL: "URL",
    COL_ENABLED: "enabled",
    COL_DOCTYPE: "document type",
    IGNORE_ON_INVALID_DATA: true,
    ALLOW_NO_DOCTYPE: true,
};

export const HTAccessConf = {
    redirectionCode: 302,
    caseInsensitiveRedirs: true,
    noEscape: true,
};

export const PublishFormDefaults = {
    branch: "master",
    commitMessage: "Culturize Import",
};

/** Valid subdirectories: no spaces, only letters/numbers, hyphens and underscores, separated by single slashes */
export const dirRegex = /^([\w-]+)(((\/)([\w-]+))+)?$/;

export const errorDescriptions = {
    E01: "The PID contains invalid characters",
    E02: "The document type contains invalid characters",
    E03: "No document type",
    E04: "Invalid URL",
    E05: "Enabled is not 0 or 1",
    E07: "Duplicate document type and PID",
};

/** Spreadsheet column name of a 1-based column number: 1 = A, 27 = AA */
export function columnName(index) {
    let name = "";
    while (index > 0) {
        const remainder = (index - 1) % 26;
        name = String.fromCharCode(65 + remainder) + name;
        index = Math.floor((index - 1) / 26);
    }
    return name;
}

/**
 * Port of isWebUri of the valid-url package (MIT license, Odysseas Tsatalos and oDesk Corporation)
 * @returns true for a valid http or https URL
 */
/* eslint-disable no-useless-escape -- the regular expressions are kept as in valid-url */
export function isWebUri(value) {
    if (!value) {
        return false;
    }
    if (/[^a-z0-9\:\/\?\#\[\]\@\!\$\&\'\(\)\*\+\,\;\=\.\-\_\~\%]/i.test(value)) {
        return false;
    }
    if (/%[^0-9a-f]/i.test(value) || /%[0-9a-f](:?[^0-9a-f]|$)/i.test(value)) {
        return false;
    }
    const [, scheme, authority, path] = value.match(/(?:([^:\/?#]+):)?(?:\/\/([^\/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?/);
    if (!scheme) {
        return false;
    }
    if (authority) {
        if (!(path.length === 0 || /^\//.test(path))) {
            return false;
        }
    } else if (/^\/\//.test(path)) {
        return false;
    }
    if (!/^[a-z][a-z0-9\+\-\.]*$/.test(scheme.toLowerCase())) {
        return false;
    }
    return ["http", "https"].includes(scheme.toLowerCase()) && Boolean(authority);
}
/* eslint-enable no-useless-escape */

/** The relevant data of one row of the CSV file */
export class CSVRow {
    /**
     * @param {object} record The record as read by csv-parse, the keys are the column names
     * @param {number} index The row number in the spreadsheet
     * @returns the row, or null when a required column is missing
     */
    static create(record, index) {
        const has = (column) => Object.prototype.hasOwnProperty.call(record, column);
        if (!(has(CSVConf.COL_PID) && has(CSVConf.COL_URL) && has(CSVConf.COL_ENABLED) &&
              (has(CSVConf.COL_DOCTYPE) || CSVConf.ALLOW_NO_DOCTYPE))) {
            return null;
        }
        const keys = Object.keys(record);
        const columns = [CSVConf.COL_PID, CSVConf.COL_DOCTYPE, CSVConf.COL_URL, CSVConf.COL_ENABLED]
            .map((column) => columnName(1 + keys.indexOf(column)));
        return new CSVRow(record[CSVConf.COL_PID], record[CSVConf.COL_DOCTYPE], record[CSVConf.COL_URL],
                          record[CSVConf.COL_ENABLED], columns, index);
    }

    constructor(pid, docType, url, enabled, columns, index) {
        this.index = index;
        this.columns = columns;
        this.pid = pid.trim();
        this.docType = docType != null ? docType.trim() : "";
        this.url = url.trim();
        this.enabled = enabled.trim();
        this.error = [];
        this.affectedCels = [];
        this.duplicateOf = -1;
        this.valid = this.check();
    }

    isValidAndEnabled() {
        return this.valid && this.enabled === "1";
    }

    markAsDuplicateOf(otherIndex) {
        this.error.push("E07");
        this.duplicateOf = otherIndex;
        if (!this.affectedCels.includes("duplicate")) {
            this.affectedCels.push("duplicate");
        }
    }

    check() {
        const allowed = (text) => /^([a-z]|[A-Z]|[0-9]|-|_)+$/.test(text);
        const fail = (code, column) => {
            this.error.push(code);
            this.affectedCels.push(`${this.columns[column]}${this.index}`);
        };
        if (!allowed(this.pid)) {
            fail("E01", 0);
        }
        if (this.docType !== "") {
            if (!allowed(this.docType)) {
                fail("E02", 1);
            }
        } else if (!CSVConf.ALLOW_NO_DOCTYPE) {
            fail("E03", 1);
        }
        if (!isWebUri(this.url)) {
            fail("E04", 2);
        }
        if (this.enabled !== "1" && this.enabled !== "0") {
            fail("E05", 3);
        }
        return this.error.length === 0;
    }
}

/**
 * Parses the content of a CSV file.
 * @param {string} text The file content
 * @param {boolean} allowDuplicates Return the rows even when there are duplicate redirections
 * @returns {{rows: CSVRow[], accepted: number, rejected: number}}
 * @throws {string} A message for the user when the file can't be used
 */
export function parseCSV(text, allowDuplicates = false) {
    if (text.length === 0) {
        throw "The file is empty";
    }
    let records;
    try {
        records = parse(text, {
            delimiter: [",", ";"],
            columns: true,
            relax_column_count: true,
            // spreadsheet programs often start UTF-8 files with a byte order mark
            bom: true,
        });
    } catch {
        throw "Error while parsing the CSV file";
    }
    const rows = [];
    let accepted = 0;
    let rejected = 0;
    records.forEach((record, i) => {
        // the first row of data is row 2 of the sheet, because of the header
        const row = CSVRow.create(record, i + 2);
        if (row !== null && row.isValidAndEnabled()) {
            accepted++;
        } else {
            rejected++;
        }
        if (row !== null) {
            rows.push(row);
        }
    });
    if (rows.length === 0) {
        throw "No valid row found in the CSV File.";
    }
    if (markDuplicates(rows) && !allowDuplicates) {
        throw "Duplicates found, validate CSV first!";
    }
    return {rows, accepted, rejected};
}

/** Marks rows that redirect the same path, returns true if there are any */
function markDuplicates(rows) {
    const redirs = rows.filter((row) => row.isValidAndEnabled()).map((row) => {
        const name = row.docType + "/" + row.pid;
        return {name: HTAccessConf.caseInsensitiveRedirs ? name.toUpperCase() : name, row};
    });
    redirs.sort((a, b) => (a.name < b.name ? -1 : a.name === b.name ? 0 : 1));
    let found = false;
    for (let k = 0; k < redirs.length - 1; k++) {
        if (redirs[k].name === redirs[k + 1].name) {
            redirs[k].row.markAsDuplicateOf(redirs[k + 1].row.index);
            redirs[k + 1].row.markAsDuplicateOf(redirs[k].row.index);
            found = true;
        }
    }
    return found;
}

/** @returns the content of an Apache .htaccess file */
export function makeApacheConfig(rows) {
    let options = "R=" + HTAccessConf.redirectionCode;
    options += HTAccessConf.caseInsensitiveRedirs ? ",NC" : "";
    options += HTAccessConf.noEscape ? ",NE" : "";
    options += ",L";
    let data = "Options +FollowSymLinks\nRewriteEngine on\n\n";
    for (const row of rows.filter((r) => r.isValidAndEnabled())) {
        const redir = row.docType !== "" ? row.docType + "/" + row.pid : row.pid;
        // "%" must be escaped, apache would see it as a back-reference
        data += `RewriteRule ${redir}$ ${row.url.replace(/%/g, "\\%")} [${options}]\n`;
    }
    return data;
}

/** @returns the content of an nginx configuration file */
export function makeNginxConfig(rows, subdir) {
    let data = "";
    for (const row of rows.filter((r) => r.isValidAndEnabled())) {
        let redir = subdir !== "" ? `${subdir}/` : "";
        redir += row.docType !== "" ? `${row.docType}/` : "";
        data += `rewrite /${redir}${row.pid}$ ${row.url} redirect ;\n`;
    }
    return data;
}

export const configFileName = (forApache) => (forApache ? ".htaccess" : "nginx_redirect.conf");

/**
 * Converts a CSV file to a web server configuration
 * @throws {string} A message for the user when the file can't be used
 */
export function convert(text, forApache, subdir) {
    const result = parseCSV(text);
    const file = forApache ? makeApacheConfig(result.rows) : makeNginxConfig(result.rows, subdir);
    return {...result, file};
}

export function escapeHTML(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
}

/** @returns the number of rows with errors */
export const countErrors = (rows) => rows.filter((row) => row.error.length > 0).length;

/**
 * Creates a standalone HTML report, every value of the CSV file is escaped
 * @param {string} title For example "CSV Validation report"
 * @param {string} summary For example "Checked 3 rows and found 1 error."
 */
export function reportDocument(title, summary, rows) {
    const cell = (text, error) => (error
        ? `<td class="error" title="${escapeHTML(error)}">${escapeHTML(text)}</td>`
        : `<td>${escapeHTML(text)}</td>`);
    const describe = (row, ...codes) => codes.filter((c) => row.error.includes(c)).map((c) => errorDescriptions[c]).join(", ");
    const body = rows.map((row) => `<tr class="${row.error.length > 0 ? "invalid" : "valid"}">` +
        cell(row.index) + cell(row.enabled, describe(row, "E05")) + cell(row.docType, describe(row, "E02", "E03")) +
        cell(row.pid, describe(row, "E01")) + cell(row.url, describe(row, "E04")) +
        cell(row.affectedCels.join(","), row.duplicateOf !== -1 ? `Duplicate of row ${row.duplicateOf}` : "") +
        "</tr>").join("\n");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-SCRIPT_HASH'">
<title>${escapeHTML(title)}</title>
<style>
body { font-family: "Montserrat", "Geneva", sans-serif; margin: 2rem 5%; }
h1 { color: #15B28E; }
button { background-color: #1CD2A7; border-radius: 8rem; padding: 0.5rem 1rem; color: white; border: none; }
table { margin-top: 1rem; width: 100%; border-spacing: 0; background-color: #F3F4F3; border-radius: 1rem; padding: 1rem; }
th, td { border-bottom: 1px solid #8E8F92; padding: 0.5rem; text-align: left; word-break: break-all; }
.invalid td { color: red; font-weight: bold; background-color: #efd1d1; }
td.error { border: 2px solid red; }
.only-errors .valid { display: none; }
</style>
</head>
<body>
<h1>${escapeHTML(title)}</h1>
<p>${escapeHTML(summary)}</p>
<button id="toggle">Only show errors</button>
<table id="results">
<tr><th>Row</th><th>Enabled</th><th>Document type</th><th>PID</th><th>URL</th><th>Affected cells</th></tr>
${body}
</table>
<script>${reportScript}</script>
</body>
</html>
`.replace("SCRIPT_HASH", reportScriptHash);
}

const reportScript = "document.getElementById('toggle').onclick = function () {" +
    " var on = document.getElementById('results').classList.toggle('only-errors');" +
    " this.textContent = on ? 'Show all' : 'Only show errors'; };";
// sha256 of reportScript, checked by test/web/unit/core.test.mjs
const reportScriptHash = "4jEoztPWpWr10+oqPVYMSfumFL2N1uSToku+D8+UEBU=";
export const _reportScript = reportScript;
