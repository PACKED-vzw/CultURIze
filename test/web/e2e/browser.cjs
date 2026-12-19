/** A plain Chromium window, without any Node.js access, for the tests of the web page */
const { app, BrowserWindow, session } = require("electron");

app.whenReady().then(() => {
    session.defaultSession.on("will-download", (event, item) => {
        item.setSavePath(require("path").join(process.env.CULTURIZE_DOWNLOADS, item.getFilename()));
    });
    new BrowserWindow({width: 1280, height: 1000}).loadURL("about:blank");
});
app.on("window-all-closed", () => app.quit());
