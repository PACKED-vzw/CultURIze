import { expect } from "chai";
import { RepoDetails } from "../../../src/common/Objects/RepoDetails";

describe("RepoDetails", () => {
    for (const url of [
        "https://github.com/PACKED-vzw/CultURIze",
        "https://github.com/PACKED-vzw/CultURIze.git",
        "git@github.com:PACKED-vzw/CultURIze.git",
    ]) {
        it(`parses ${url}`, () => {
            const details = new RepoDetails(url);
            expect(details.getOwner()).to.eql("PACKED-vzw");
            expect(details.getRepo()).to.eql("CultURIze");
            expect(details.getPrettyName()).to.eql("PACKED-vzw/CultURIze");
        });
    }

    for (const url of ["", "nonsense", "https://gitlab.com/owner/repo"]) {
        it(`rejects "${url}"`, () => {
            expect(() => new RepoDetails(url)).to.throw("not a github url");
        });
    }
});
