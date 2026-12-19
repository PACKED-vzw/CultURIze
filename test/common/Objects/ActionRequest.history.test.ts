import { expect } from "chai";
import { Action, ActionRequest, Target } from "../../../src/common/Objects/ActionRequest";

describe("ActionRequest history", () => {
    const make = (subdir = "dir", branch = "master", msg = "Culturize Import") =>
        new ActionRequest(Action.publish, "/tmp/data.csv", subdir, "url", branch, msg, Target.apache);

    it("flags the use of advanced options", () => {
        expect(make().advanced).to.eql(false);
        expect(make("dir", "other").advanced).to.eql(true);
        expect(make("dir", "master", "other").advanced).to.eql(true);
        expect(make("").advanced).to.eql(true);
        expect(make("").noSubDir).to.eql(true);
    });

    it("survives a dump, JSON and load round trip without storing the user", () => {
        const original = make("a/b", "branch", "message");
        const dump = original.dumpData();
        expect(dump.filename).to.eql("data.csv");
        expect(dump).to.not.have.property("user");

        const loaded = new ActionRequest(Action.none, "", "", "", "", "", Target.nginx);
        loaded.loadData(JSON.parse(JSON.stringify(dump)));
        expect(loaded.dumpData()).to.eql(dump);
        expect(loaded.hasSameArguments(original)).to.eql(true);
    });

    it("detects different arguments", () => {
        expect(make().hasSameArguments(make("other"))).to.eql(false);
        const nginx = make();
        nginx.target = Target.nginx;
        expect(make().hasSameArguments(nginx)).to.eql(false);
    });

    it("copies every field but the user", () => {
        const copy = new ActionRequest(Action.none, "", "", "", "", "", Target.nginx);
        copy.copyFrom(make("x", "y", "z"));
        expect(copy.action).to.eql(Action.publish);
        expect(copy.hasSameArguments(make("x", "y", "z"))).to.eql(true);
        expect(copy.hasUser()).to.eql(false);
    });
});
