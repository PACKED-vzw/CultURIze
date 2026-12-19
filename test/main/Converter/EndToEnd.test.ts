import { expect } from "chai";
import fs = require("fs");
import os = require("os");
import path = require("path");
import { Target } from "../../../src/common/Objects/ActionRequest";
import { CSVRow } from "../../../src/common/Objects/CSVRow";
import { convertCSVtoWebConfig } from "../../../src/main/Converter/Converter";
import { createArrayFromCSV } from "../../../src/main/Parser/Parser";

/** Runs the real parser and converters on real files. */
describe("CSV file to web server configuration", () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "culturize-")); });
    afterEach(() => fs.rmSync(dir, {recursive: true, force: true}));

    function csv(content: string): string {
        const file = path.join(dir, "data.csv");
        fs.writeFileSync(file, content);
        return file;
    }
    const noop = () => undefined as void;
    const parse = (content: string, allowDuplicates = false): Promise<CSVRow[]> =>
        createArrayFromCSV(csv(content), noop, noop, allowDuplicates);

    async function rejection(promise: Promise<any>): Promise<any> {
        try {
            await promise;
        } catch (error) {
            return error;
        }
        throw new Error("expected a rejection");
    }

    const sample = "PID,document type,URL,enabled\n" +
        "1,data,http://test.test/1,1\n" +
        "2,,http://test.test/2?a=%20,1\n" +
        "3,data,http://test.test/3,0\n" +
        "b@d,data,http://test.test/4,1\n";

    it("generates an Apache configuration", async () => {
        const result = await convertCSVtoWebConfig(csv(sample), Target.apache, "sub");
        expect(result.file).to.eql("Options +FollowSymLinks\nRewriteEngine on\n\n" +
            "RewriteRule data/1$ http://test.test/1 [R=302,NC,NE,L]\n" +
            "RewriteRule 2$ http://test.test/2?a=\\%20 [R=302,NC,NE,L]\n");
        expect(result.numLinesAccepted).to.eql(2);
        expect(result.numLinesRejected).to.eql(2);
        expect(result.rows).to.have.length(4);
    });

    it("generates an Nginx configuration", async () => {
        const withSubdir = await convertCSVtoWebConfig(csv(sample), Target.nginx, "sub/dir");
        expect(withSubdir.file).to.eql("rewrite /sub/dir/data/1$ http://test.test/1 redirect ;\n" +
            "rewrite /sub/dir/2$ http://test.test/2?a=%20 redirect ;\n");
        const without = await convertCSVtoWebConfig(csv(sample), Target.nginx, "");
        expect(without.file).to.contain("rewrite /data/1$ ");
    });

    it("reports sheet coordinates, whatever the column order", async () => {
        const [row] = await parse("enabled,x,URL,document type,PID\nmaybe,,nope,d@c,p@d\n");
        expect(row.error).to.eql(["E01", "E02", "E04", "E05"]);
        expect(row.affectedCels).to.eql(["E2", "D2", "C2", "A2"]);
    });

    it("handles quoted fields, CRLF line endings and a missing trailing newline", async () => {
        const rows = await parse('PID,document type,URL,enabled\r\n"1",data,"http://test.test/a;b",1\r\n2,data,http://test.test/2,1');
        expect(rows.map((r) => r.url)).to.eql(["http://test.test/a;b", "http://test.test/2"]);
        expect(rows.every((r) => r.isValidAndEnabled())).to.eql(true);
    });

    it("tolerates rows with too many or too few columns", async () => {
        const rows = await parse("PID,document type,URL,enabled\n1,data,http://test.test/1,1,extra\n2,data\n3,data,http://test.test/3,1\n");
        expect(rows.map((r) => r.pid)).to.eql(["1", "3"]);
    });

    it("detects duplicates case-insensitively", async () => {
        const duplicates = "PID,document type,URL,enabled\nabc,data,http://test.test/1,1\nABC,data,http://test.test/2,1\n";
        expect(await rejection(parse(duplicates))).to.eql("Duplicates found, validate CSV first!");
        const rows = await parse(duplicates, true);
        expect(rows.map((r) => r.duplicateOf)).to.eql([3, 2]);
        expect(rows.map((r) => r.error)).to.eql([["E07"], ["E07"]]);
    });

    it("ignores disabled rows when looking for duplicates", async () => {
        const rows = await parse("PID,document type,URL,enabled\n1,data,http://test.test/1,1\n1,data,http://test.test/2,0\n");
        expect(rows).to.have.length(2);
    });

    it("rejects unusable files", async () => {
        expect(await rejection(parse(""))).to.eql("The file is empty");
        expect(await rejection(parse("PID,URL\n1,http://test.test\n"))).to.eql("No valid row found in the CSV File.");
        expect(await rejection(parse('PID,document type,URL,enabled\n1,"da"ta,http://test.test,1\n')))
            .to.eql("Error while parsing the CSV file");
    });
});
