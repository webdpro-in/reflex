// Electron entry: load an HTML file and print it to PDF.
const { app, BrowserWindow } = require("electron");
const { writeFileSync } = require("node:fs");

const [input, output] = process.argv.slice(-2);
app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  await win.loadFile(input);
  const pdf = await win.webContents.printToPDF({
    pageSize: "A4",
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate:
      '<div style="font-size:7.5pt;color:#888;width:100%;text-align:center;font-family:Helvetica,Arial,sans-serif">WASPID Reflex — Master Project Document v4 · <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    margins: { top: 0.6, bottom: 0.7, left: 0.6, right: 0.6 },
  });
  writeFileSync(output, pdf);
  app.quit();
});
