import { expect } from "chai";
import { escapeHTML, redactCredentials } from "../../src/common/Sanitize";

describe("Sanitize", () => {
    it("escapes HTML", () => {
        expect(escapeHTML(`<a b="c" d='e'>&</a>`)).to.eql("&lt;a b=&quot;c&quot; d=&#39;e&#39;&gt;&amp;&lt;/a&gt;");
        expect(escapeHTML("123-E_a")).to.eql("123-E_a");
    });

    it("hides credentials in URLs only", () => {
        expect(redactCredentials("fatal: 'https://user:t0ken@github.com/a/b.git' and https://u:x@h/"))
            .to.eql("fatal: 'https://user:***@github.com/a/b.git' and https://u:***@h/");
        expect(redactCredentials("https://github.com/a/b at 12:30")).to.eql("https://github.com/a/b at 12:30");
    });
});
