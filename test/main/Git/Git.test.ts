import { expect } from "chai";
import * as path from "path";
import { User } from "../../../src/common/Objects/User";
import { GitRepoManager } from "../../../src/main/Git/Git";

import fs = require("fs");
import * as sinon from "sinon";


describe("GitRepoManager", () => {
    it("construction", () => {
        const user = new User("token", "user", "URL");
        const fsstub = sinon.stub(fs, "existsSync").returns(true);

        let gitRepoManager: GitRepoManager =
            new GitRepoManager("https://github.com/PACKED-vzw/CultURIze", "master", "master", user, "/test");

        expect(gitRepoManager.repoURL).to.eql("https://github.com/PACKED-vzw/CultURIze");
        expect(gitRepoManager.user.userName).to.eql("user");
        expect(gitRepoManager.branch).to.eql("master");
        expect(gitRepoManager.repoName).to.eql("CultURIze");
        expect(gitRepoManager.ownerName).to.eql("PACKED-vzw");
        expect(gitRepoManager.workingDir).to.eql("/test");
        expect(gitRepoManager.repoDir).to.eql(path.join("/test", "CultURIze"));

        fsstub.returns(false);
        const fsmock = sinon.mock(fs);
        fsmock.expects("mkdirSync").once();

        gitRepoManager = new GitRepoManager("https://github.com/PACKED-vzw/CultURIze", "master", "master", user, "/test");

        fsmock.verify();
        fsstub.restore();
        fsmock.restore();
    });
});
