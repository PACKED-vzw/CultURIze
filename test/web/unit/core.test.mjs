import { expect } from "chai";
import { createHash } from "node:crypto";
import {
    _reportScript, columnName, convert, isWebUri, makeApacheConfig, parseCSV, reportDocument,
} from "../../../build-web/js/core.js";

async function rejection(fn) {
    try {
        fn();
    } catch (error) {
        return error;
    }
    throw new Error("expected an error");
}

describe("web: CSV conversion", () => {
    it("names spreadsheet columns", () => {
        expect([1, 2, 26, 27, 52, 53, 702, 703].map(columnName)).to.eql(["A", "B", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
    });

    it("reads files with a byte order mark", () => {
        const {rows} = parseCSV("\uFEFFPID,document type,URL,enabled\n1,doc,http://test.test/1,1\n");
        expect(rows).to.have.length(1);
        expect(rows[0].isValidAndEnabled()).to.eql(true);
    });

    it("escapes every percent sign for Apache", () => {
        const {rows} = parseCSV("PID,document type,URL,enabled\n1,,http://test.test/a%20b%20c,1\n");
        expect(makeApacheConfig(rows)).to.contain("RewriteRule 1$ http://test.test/a\\%20b\\%20c [R=302,NC,NE,L]");
    });

    it("reports errors as messages", async () => {
        expect(await rejection(() => parseCSV(""))).to.eql("The file is empty");
        expect(await rejection(() => convert("PID,document type,URL,enabled\n1,d,http://t.t,1\n1,d,http://t.t,1\n", true, "")))
            .to.eql("Duplicates found, validate CSV first!");
    });

    it("validates URLs like the valid-url package", () => {
        expect(isWebUri("https://test.test/a?b=c#d")).to.eql(true);
        expect(isWebUri("http://test.test:8080")).to.eql(true);
        for (const bad of ["", "ftp://test.test", "http:/test", "test.test", "http://test.test/a b", "http://t.t/%zz", "https://"]) {
            expect(isWebUri(bad), bad).to.eql(false);
        }
    });

    it("writes a report that escapes the CSV content", () => {
        const {rows} = parseCSV('PID,document type,URL,enabled\n"<b>x</b>",doc,"http://t.t/""><script>",1\n', true);
        const html = reportDocument("Report <title>", "Checked 1 rows.", rows);
        expect(html).to.not.contain("<b>");
        expect(html).to.not.contain('"><script>');
        expect(html).to.contain("&lt;b&gt;x&lt;/b&gt;");
        expect(html).to.contain("Report &lt;title&gt;");
        expect(html.match(/<script>/g)).to.have.length(1);
    });

    it("allows exactly the report script in the report", () => {
        const hash = createHash("sha256").update(_reportScript).digest("base64");
        const html = reportDocument("t", "s", []);
        expect(html).to.contain(`script-src 'sha256-${hash}'`);
        expect(html).to.contain(`<script>${_reportScript}</script>`);
    });
});
