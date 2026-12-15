import assert from "node:assert/strict";
import { VetraAuthPlugin } from "./index.mjs";

await assert.rejects(VetraAuthPlugin(), (err) => {
  assert.match(err.message, /retired/);
  assert.match(err.message, /novadesk plugin remove/);
  return true;
});

console.log("takedown stub ok");
