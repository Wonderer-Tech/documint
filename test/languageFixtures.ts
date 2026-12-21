import { LANGUAGE_TO_EXTENSIONS } from "../src/scanner/scannerPolicy";

export const routines: Record<string,string> = {
  python: "def submit(ok):\n if not ok:\n  return False\n save()\n return True",
  java: "class Form { boolean submit(boolean ok) { if(!ok) return false; save(); return true; }}",
  c: "int submit(int ok) { if(!ok) return 0; save(); return 1; }",
  cpp: "bool Form::submit(bool ok) { if(!ok) return false; save(); return true; }",
  csharp: "class Form { bool submit(bool ok) { if(!ok) return false; save(); return true; } }",
  go: "package form\nfunc submit(ok bool) bool { if !ok { return false }; save(); return true }",
  rust: "fn submit(ok:bool)->bool { if !ok { return false; } save(); true }",
  php: "<?php function submit($ok) { if (!$ok) return false; save(); return true; }",
  ruby: "def submit(ok)\n if !ok\n return false\n end\n save()\n return true\nend",
  swift: "func submit(ok: Bool) -> Bool { if !ok { return false }; save(); return true }",
  kotlin: "fun submit(ok: Boolean): Boolean { if (!ok) return false; save(); return true }",
  scala: "def submit(ok: Boolean): Boolean = { if (!ok) return false; save(); true }",
  shell: "submit() { if invalid; then return 1; fi; save; return 0; }",
  scss: "@function submit($x) { @if $x > 0 { @return $x; } @return 1; }",
  sql: "CREATE FUNCTION submit(x int) RETURNS int AS $$ BEGIN IF x > 0 THEN RETURN x; END IF; RETURN 0; END; $$ LANGUAGE plpgsql;",
  html: "<html><body>\n<script>\nfunction submit(ok){ if(!ok) return false; save(); return true; }\n</script></body></html>",
};
export const structures: Record<string,string> = {
  graphql: "query Submit { user { id name } }",
  yaml: "jobs:\n  test:\n    steps:\n      - run: PRIVATE_VALUE",
  json: '{"jobs":{"test":"PRIVATE_VALUE"}}',
  xml: '<root><item name="id">PRIVATE_VALUE</item></root>',
  prisma: "model User {\n id Int @id\n name String\n}",
  css: "body { color: red; background: var(--bg); }",
};
export const languageFiles = Object.entries({ ...routines, ...structures }).map(([language,content]) =>
  ({ language, path: "src/form." + LANGUAGE_TO_EXTENSIONS[language][0], content }));
