/** Serves build-web/ on http://localhost:8080 to try the web page locally */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../build-web/", import.meta.url));
const types = {
    ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
    ".svg": "image/svg+xml", ".woff": "font/woff", ".yml": "text/yaml",
};

/** @returns the http.Server, listening on 127.0.0.1 */
export function serve(port = 8080) {
    return createServer(async (request, response) => {
        const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
        const file = normalize(join(root, path.endsWith("/") ? path + "index.html" : path));
        try {
            if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) {
                throw new Error("outside of build-web");
            }
            const body = await readFile(file);
            response.writeHead(200, {"Content-Type": types[extname(file)] || "application/octet-stream"}).end(body);
        } catch {
            response.writeHead(404).end("Not found");
        }
    }).listen(port, "127.0.0.1");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const port = Number(process.env.PORT) || 8080;
    serve(port);
    console.log(`CultURIze web page on http://localhost:${port}`);
}
