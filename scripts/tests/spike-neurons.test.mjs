// The spike's arithmetic, on its own. It does not call a Worker.
import assert from "node:assert/strict";
import test from "node:test";
import { SpikeNeurons } from "../spike-neurons.mjs";

test("it recommends the ceiling and the day's questions from the measured Neurons", () => {
  // 200, 300 and 400 Neurons: average 300, highest 400.
  // Ceiling: 400 x 1.5 = 600, up to the next hundred = 600. Questions: 8,000 / 300 = 26.
  assert.deepEqual(SpikeNeurons.summarise([{neurons: 200}, {neurons: 300}, {neurons: 400}]), {average: 300, highest: 400, perQuestion: 600, perDay: 26});
  // 213.2 Neurons alone: ceiling 213.2 x 1.5 = 319.8, up to 400. Questions: 8,000 / 213.2 = 37.
  assert.deepEqual(SpikeNeurons.summarise([{neurons: 213.2}]), {average: 213.2, highest: 213.2, perQuestion: 400, perDay: 37});
  assert.equal(SpikeNeurons.summarise([{neurons: 0}]), null, "no model use, nothing to recommend");
});
