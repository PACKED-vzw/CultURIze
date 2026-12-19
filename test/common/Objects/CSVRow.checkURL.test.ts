import { expect } from "chai";
import http = require("http");
import { AddressInfo } from "net";
import { CSVRow } from "../../../src/common/Objects/CSVRow";

function makeRow(url: string): CSVRow {
    return CSVRow.createRow({"PID": "pid", "document type": "doc", "URL": url, "enabled": "1"});
}

/** These tests use a real local HTTP server, so the HTTP client itself is exercised. */
describe("CSVRow.checkURL", () => {
    let server: http.Server;
    let base: string;
    let requests: string[];

    beforeEach((done) => {
        requests = [];
        server = http.createServer((req, res) => {
            requests.push(`${req.method} ${req.url}`);
            if (req.url === "/ok") {
                res.writeHead(200).end();
            } else if (req.url === "/redirect") {
                res.writeHead(302, {Location: "/ok"}).end();
            } else if (req.url === "/slow") {
                setTimeout(() => res.writeHead(200).end(), 4000).unref();
            } else if (req.url === "/error") {
                res.writeHead(500).end();
            } else {
                res.writeHead(404).end();
            }
        });
        server.listen(0, "127.0.0.1", () => {
            base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
            done();
        });
    });

    afterEach((done) => {
        server.close(() => done());
        server.closeAllConnections();
    });

    async function check(url: string): Promise<CSVRow> {
        const row = makeRow(url);
        await row.checkURL();
        return row;
    }

    it("accepts a reachable URL, using a HEAD request", async () => {
        const row = await check(base + "/ok");
        expect(row.urlChecked).to.eql(true);
        expect(row.urlWorking).to.eql(true);
        expect(row.error).to.eql([]);
        expect(requests).to.eql(["HEAD /ok"]);
    });

    it("follows redirects", async () => {
        const row = await check(base + "/redirect");
        expect(row.urlWorking).to.eql(true);
        expect(requests).to.eql(["HEAD /redirect", "HEAD /ok"]);
    });

    it("marks a 404 as not working", async () => {
        const row = await check(base + "/missing");
        expect(row.urlChecked).to.eql(true);
        expect(row.urlWorking).to.eql(false);
        expect(row.error).to.eql(["E06"]);
        expect(row.createHTMLRow()).to.contain('title="URL unavailable"');
    });

    it("marks a server error as not working", async () => {
        const row = await check(base + "/error");
        expect(row.urlWorking).to.eql(false);
        expect(row.error).to.eql(["E06"]);
    }).timeout(15000);

    it("marks a refused connection as not working", async () => {
        const row = await check("http://127.0.0.1:1/");
        expect(row.urlWorking).to.eql(false);
        expect(row.error).to.eql(["E06"]);
    }).timeout(15000);

    it("gives up on servers that do not answer", async () => {
        const row = await check(base + "/slow");
        expect(row.urlWorking).to.eql(false);
        expect(row.error).to.eql(["E06"]);
    }).timeout(20000);

    it("does not request an invalid URL", async () => {
        const row = await check("not a url");
        expect(row.urlChecked).to.eql(false);
        expect(row.error).to.eql(["E04"]);
    });
});
