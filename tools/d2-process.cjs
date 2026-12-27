"use strict";
// Dedicated Node process. No nested Worker, debugger preload or evaluated source.
const fs = require("node:fs");
const path = require("node:path");
globalThis.crypto ??= require("node:crypto").webcrypto;
require("./dist/wasm/wasm_exec.js");
const go = new globalThis.Go();
function fail(error) {
  process.send?.({error:String(error.message || error)}, () => process.exit(1));
}
process.on("disconnect", () => process.exit(0));
globalThis.onWasmInitialized = () => {
  process.on("message", async ({source}) => {
    try {
      const result = JSON.parse(await globalThis.d2.compile(JSON.stringify({fs:{index:source},options:{}})));
      if (result.error) throw Error(result.error.message);
      const {shapes, connections=[]} = result.data.diagram;
      process.send({diagram:{shapes:shapes.map(({id,pos})=>({id,pos})),
        connections:(connections||[]).map(({src,dst,route})=>({src,dst,route}))}});
    } catch(error) { process.send({error:error.message}); }
  });
  process.send({ready:true});
};
WebAssembly.instantiate(fs.readFileSync(path.join(__dirname,"dist/wasm/d2.wasm")),go.importObject)
  .then(({instance})=>go.run(instance)).catch(fail);
