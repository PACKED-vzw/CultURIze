/**
 * The web page has its own copy of the conversion logic: compare it with the desktop app on the same files.
 */
import { expect } from "chai";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { convert, parseCSV } from "../../../build-web/js/core.js";
import desktopConverter from "../../../build-test/src/main/Converter/Converter.js";
import desktopParser from "../../../build-test/src/main/Parser/Parser.js";

const Target = {nginx: 0, apache: 1};

const files = {
    "a typical file": "PID,document type,URL,enabled\n1,data,http://test.test/1,1\n2,,https://test.test/2?a=b,1\n" +
        "3,data,http://test.test/3,0\nb@d,data,http://test.test/4,1\n5,d@c,http://test.test/5,1\n6,data,nope,1\n7,data,http://t.t/7,x\n",
    "semicolons, quotes and CRLF": 'PID;document type;URL;enabled\r\n"1";data;"http://test.test/a;b";1\r\n2;data;http://test.test/2;1',
    "another column order": "enabled,x,URL,document type,PID,y\n1,,http://test.test/1,doc,p1,\nmaybe,,nope,d@c,p@d,\n",
    "missing and extra columns": "PID,document type,URL,enabled\n1,data,http://test.test/1,1,extra\n2,data\n3,data,http://test.test/3,1\n",
    "no document type column": "PID,URL,enabled\n1,http://test.test/1,1\n2,http://test.test/2,1\n",
    "duplicates": "PID,document type,URL,enabled\nabc,data,http://test.test/1,1\nABC,data,http://test.test/2,1\nabc,other,http://t.t,1\n",
    "a single percent sign": "PID,document type,URL,enabled\n1,data,http://test.test/a%20b,1\n",
    "unusable header": "PID,URL\n1,http://test.test\n",
    "parse error": 'PID,document type,URL,enabled\n1,"da"ta,http://test.test,1\n',
    "empty": "",
};

/** Known differences, the desktop app has the bug */
const differences = {
    // The desktop app does not count rows with missing columns, the numbers of the next rows are wrong
    "missing and extra columns": (web, desktop) => {
        expect(web.result.map((r) => r.index)).to.eql([2, 4]);
        expect(desktop.result.map((r) => r.index)).to.eql([2, 3]);
        for (const outcome of [web, desktop]) {
            outcome.result.forEach((r) => { delete r.index; });
        }
    },
};

const plain = (rows) => rows.map((r) => ({
    index: r.index, pid: r.pid, docType: r.docType, url: r.url, enabled: r.enabled, valid: r.valid,
    error: r.error, affectedCels: r.affectedCels, duplicateOf: r.duplicateOf,
}));

async function outcome(promiseOrFn) {
    try {
        return {result: await promiseOrFn()};
    } catch (error) {
        return {error: String(error)};
    }
}

describe("web: same results as the desktop app", () => {
    let dir;
    before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "culturize-parity-")); });
    after(() => fs.rmSync(dir, {recursive: true, force: true}));

    for (const [name, content] of Object.entries(files)) {
        it(name, async () => {
            const file = path.join(dir, "data.csv");
            fs.writeFileSync(file, content);
            const noop = () => undefined;

            for (const allowDuplicates of [false, true]) {
                const desktop = await outcome(async () => plain(await desktopParser.createArrayFromCSV(file, noop, noop, allowDuplicates)));
                const web = await outcome(() => plain(parseCSV(content, allowDuplicates).rows));
                if (differences[name]) {
                    differences[name](web, desktop);
                }
                expect(web, `allowDuplicates ${allowDuplicates}`).to.eql(desktop);
            }
            for (const [forApache, target] of [[true, Target.apache], [false, Target.nginx]]) {
                for (const subdir of ["", "a/b"]) {
                    const desktop = await outcome(async () => {
                        const r = await desktopConverter.convertCSVtoWebConfig(file, target, subdir);
                        return {file: r.file, accepted: r.numLinesAccepted, rejected: r.numLinesRejected};
                    });
                    const web = await outcome(() => {
                        const r = convert(content, forApache, subdir);
                        return {file: r.file, accepted: r.accepted, rejected: r.rejected};
                    });
                    expect(web, `apache ${forApache}, subdir "${subdir}"`).to.eql(desktop);
                }
            }
        });
    }
});
