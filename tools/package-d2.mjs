// The Node D2 worker resolves its WASM files relative to its own directory.
import { cpSync, mkdirSync } from "node:fs";
mkdirSync("dist/d2", { recursive: true });
for (const item of ["dist/node-cjs", "dist/wasm", "LICENSE.txt", "THIRD_PARTY_NOTICES.txt"]) {
  cpSync("node_modules/@d2lang/d2/" + item, "dist/d2/" + item, { recursive: true });
}
