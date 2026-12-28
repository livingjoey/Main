// Loaded into the hub while it is under test (NODE_OPTIONS=--import, see test/server.test.mjs): each time a PDF is opened, one
// mark is added to the file named in PDF_OPEN_FILE. Opening takes half a second here, as a whole protocol book does on the
// small server, so a test can have a room full of guards ask while the first opening is still going on. While a file with
// the same name and ".fail" exists, opening a PDF fails.
import { appendFileSync, existsSync } from "node:fs";
import { PDFDocument } from "@cantoo/pdf-lib";

const real = PDFDocument.load, file = process.env.PDF_OPEN_FILE;
PDFDocument.load = async function (...args) {
  appendFileSync(file, "x");
  await new Promise((r) => setTimeout(r, 500));
  if (existsSync(`${file}.fail`)) throw new Error("test: this opening fails");
  return real.apply(this, args);
};
