import assert from "node:assert/strict"
import test from "node:test"
import { buildSubmission, describeModel, modelRows, normalizeRequest } from "./media.mjs"

test("Seedream 5.5 named ratios retain their wire values and enforce all twenty combinations", () => {
  const ratios = ["auto", "16:9", "21:9", "9:16", "4:3", "3:4", "1:1"]
  const tiers = ["1.5K", "2K", "3K"]
  const model = { kind: "image", key: "fixture", name: "Seedream 5.5", parameter_config: {
    dimensions: [ { key: "ratio", default_value: "16:9", option_list: ratios.map(value => ({ value })) },
      { key: "resolution", default_value: "1.5K", option_list: tiers.map(value => ({ value })) } ],
    need_available_combinations: true, combination_dimension_keys: ["resolution", "ratio"],
    available_combinations: tiers.flatMap(resolution => ratios.filter(r => resolution !== "3K" || r !== "auto")
      .map(ratio => ({ option_values: { ratio, resolution } }))),
  } }
  assert.deepEqual(describeModel(model).ratios, ratios)
  assert.deepEqual(modelRows([model])[model.name].supported_parameters.aspect_ratio, { type: "enum", values: ratios, default: "16:9" })
  for (const ratio of ratios) for (const resolution of tiers) {
    const normalize = () => normalizeRequest("image", { prompt: "test", size: `${ratio === "auto" ? "adaptive" : ratio}@${resolution}` }, model)
    if (ratio === "auto" && resolution === "3K") assert.throws(normalize, /组合/)
    else {
      const settings = buildSubmission("image", normalize(), model, { images: [] }).general_agent_settings
      assert.equal(settings.ratio, ratio)
      assert.equal(settings.resolution, resolution)
      const ids = [0, 2, 13, 3, 4, 5, 6]
      const wire = buildSubmission("image", normalize(), { ...model, supported_ratio_list: ids }, { images: [] })
      assert.equal(wire.general_agent_settings.ratio, ids[ratios.indexOf(ratio)])
    }
  }
  assert.equal(normalizeRequest("image", { prompt: "test", size: "auto@3K" }, model).params.ratio, undefined)
})
