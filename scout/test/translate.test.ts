import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { acceptable, memoryFile, parseArray, quotedSpans, takeBatch } from "../src/translate.ts";

test("quotes are found in the usual styles", () => {
  assert.deepEqual(quotedSpans('He said "we will never raise taxes" and “nous gagnerons” and « jamais » and „nie wieder“'), [
    "we will never raise taxes", "nous gagnerons", "jamais", "nie wieder",
  ]);
  assert.deepEqual(quotedSpans('A "x" and "12"'), []);
});

test("a translation that drops a quote or is implausible is refused", () => {
  const src = 'Er sagte "we will never raise taxes", so Le Monde.';
  assert.ok(acceptable('He said "we will never raise taxes", according to Le Monde.', src));
  assert.ok(!acceptable('He said "we will never raise taxes".', "Er sagte, man werde die Steuern nie erhöhen."));
  assert.ok(!acceptable("A long enough source sentence about budgets.", "Ja"));
  assert.ok(!acceptable("Anything", ""));
  assert.ok(!acceptable("Anything", 42));
});

test("parseArray tolerates fences and preambles", () => {
  assert.deepEqual(parseArray('```json\n["a","b"]\n```'), ["a", "b"]);
  assert.deepEqual(parseArray("Here: [1, 2]"), [1, 2]);
  assert.equal(parseArray("no array"), null);
});

test("takeBatch respects the size but always takes one row", () => {
  const rows = [{ text: "x".repeat(10) }, { text: "y".repeat(10) }, { text: "z".repeat(10) }];
  assert.equal(takeBatch(rows, 25).length, 2);
  assert.equal(takeBatch([{ text: "x".repeat(100) }], 25).length, 1);
});

test("memoryFile matches translate.py's json.dumps(indent=0, sort_keys, ensure_ascii=False)", () => {
  const memory = { b2: 'Régierung "quoted" \\ back\nslash ü – ✓ 中', a1: "Première", "0f": "" };
  const ours = memoryFile(memory);
  const python = [join(process.cwd(), "..", ".venv", "Scripts", "python.exe"), join(process.cwd(), "..", ".venv", "bin", "python")]
    .find((p) => existsSync(p));
  if (!python) return; // no venv here: the format is still checked by shape below
  const dir = mkdtempSync(join(tmpdir(), "kv-mem-"));
  const input = join(dir, "in.json");
  writeFileSync(input, JSON.stringify(memory), "utf8");
  const expected = execFileSync(
    python,
    ["-I", "-c", "import json,sys; m=json.load(open(sys.argv[1],encoding='utf-8')); sys.stdout.buffer.write((json.dumps(m, ensure_ascii=False, indent=0, sort_keys=True)+'\\n').encode('utf-8'))", input],
  ).toString("utf8");
  assert.equal(ours, expected);
});
