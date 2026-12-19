/**
 * Assembles the static web page in build-web/: the page itself, the styles and images of the desktop app,
 * and the browser build of csv-parse.
 */
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "build-web");

rmSync(out, {recursive: true, force: true});
cpSync(join(root, "web"), out, {recursive: true});
for (const css of ["reset.css", "main.css", "tokenlogin.css"]) {
    cpSync(join(root, "static", "css", css), join(out, "css", css));
}
mkdirSync(join(out, "assets", "font"), {recursive: true});
for (const asset of ["bg.png", "logo-culturize.png", "logo-culturize-klein.png", "logo-github.png", "logo-osoc.svg",
                     "font/montserrat"]) {
    cpSync(join(root, "static", "assets", asset), join(out, "assets", asset), {recursive: true});
}
mkdirSync(join(out, "vendor"));
cpSync(join(root, "node_modules", "csv-parse", "dist", "esm", "sync.js"), join(out, "vendor", "csv-parse-sync.js"));
cpSync(join(root, "node_modules", "csv-parse", "LICENSE"), join(out, "vendor", "csv-parse-LICENSE"));
console.log(`Web page written to ${out}`);
