import { expect } from "chai";
import fs = require("fs");
import os = require("os");
import path = require("path");
import { Action } from "../../src/common/Objects/ActionRequest";
import { CSVRow } from "../../src/common/Objects/CSVRow";
import { writeReport } from "../../src/common/ReportWriter";

describe("ReportWriter", () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "culturize-")); });
    afterEach(() => fs.rmSync(dir, {recursive: true, force: true}));

    function report(action: Action): string {
        const rows = [["ok", "1"], ["off", "0"], ["b@d", "1"]].map(([pid, enabled]) =>
            CSVRow.createRow({"PID": pid, "document type": "doc", "URL": "http://test.test", enabled}));
        rows[0].urlWorking = true;
        const file = path.join(dir, "report.html");
        writeReport(action, rows, file);
        return fs.readFileSync(file, "utf8");
    }

    it("writes a publish report", () => {
        const html = report(Action.publish);
        expect(html).to.match(/^<!DOCTYPE html>/);
        expect(html.trim()).to.match(/<\/html>$/);
        expect(html.match(/<tr class="(valid|invalid)">/g)).to.have.length(3);
        expect(html).to.contain("Converted <span");
        expect(html).to.contain('getElementById("accepted").textContent = 1;');
        expect(html).to.contain('getElementById("rejected").textContent = 2;');
    });

    it("writes a validation report", () => {
        const html = report(Action.validate);
        expect(html).to.contain("Checked <span");
        expect(html).to.contain('getElementById("accepted").textContent = 3;');
        expect(html).to.contain('getElementById("rejected").textContent = 2;');
    });
});
