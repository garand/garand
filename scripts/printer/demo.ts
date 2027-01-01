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
    nozzleTarget: 220,
    bed: 55,
    bedTarget: 55,
    chamber: 31,
    modelId: "demo",
    speed: 100,
    fan: 70,
    filaments: [
      { unit: "AMS 1", material: "PLA Basic", color: "#0078BF", remaining: 64, active: true },
      { unit: "AMS 1", material: "PLA Basic", color: "#DE4343", remaining: 22, active: false },
      { unit: "AMS 1", material: "PLA Matte", color: "#F7D959", remaining: 91, active: false },
      { unit: "AMS HT", material: "PETG", color: "#FFFFFF", remaining: null, active: false },
    ],
    units: [
      { name: "AMS 1", humidity: 18, dryingMinutesLeft: null },
      { name: "AMS HT", humidity: 9, dryingMinutesLeft: 385 },
    ],
    camera: null,
  });
  if (needsModel) await pushModel(target, "demo", model);
  await new Promise((resolve) => setTimeout(resolve, 4000));
}
