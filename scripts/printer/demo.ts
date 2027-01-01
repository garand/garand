/**
 * Plays a sliced .gcode file into a local site as if it were being printed,
 * for working on the page without a printer.
 *
 *   PRINTER_TOKEN=dev npm run dev
 *   PRINTER_TOKEN=dev node scripts/printer/demo.ts path/to/file.gcode [start layer]
 */
import { readFile } from "node:fs/promises";
import { pushModel, pushStatus } from "./push.ts";
import { encodeToolpaths, readLayerCount } from "./toolpaths.ts";

const [file, start = "1"] = process.argv.slice(2);
const token = process.env.PRINTER_TOKEN;
if (!file || !token) throw new Error("Usage: PRINTER_TOKEN=… node demo.ts file.gcode [layer]");

const target = { site: "http://localhost:8080", token };
const gcode = await readFile(file, "utf8");
const total = readLayerCount(gcode) ?? 1;
const model = encodeToolpaths(gcode);
console.log(`${total} layers, ${(model.length / 1e6).toFixed(1)} MB of toolpaths`);

for (let layer = Number(start); layer <= total; layer++) {
  const { needsModel } = await pushStatus(target, {
    state: "printing",
    name: "Demo print",
    percent: Math.round((layer / total) * 100),
    minutesLeft: Math.round((total - layer) * 0.37),
    layer,
    totalLayers: total,
    nozzle: 220,
    bed: 55,
    chamber: 31,
    modelId: "demo",
    streaming: false,
    youtubeChannel: null,
  });
  if (needsModel) await pushModel(target, "demo", model);
  await new Promise((resolve) => setTimeout(resolve, 4000));
}
