import assert from "node:assert/strict";
import { test } from "node:test";
import { readNdjson } from "../../web/src/api/ndjson.ts";

// A stream that delivers the given chunks one by one, like a network would.
function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const value of readNdjson(stream)) out.push(value);
  return out;
}

test("parses one value per line", async () => {
  assert.deepEqual(await collect(streamOf('{"a":1}\n{"b":2}\n')), [{ a: 1 }, { b: 2 }]);
});

test("joins lines split across chunks", async () => {
  assert.deepEqual(await collect(streamOf('{"type":"to', 'ol_call"}\n{"x"', ":1}\n")), [
    { type: "tool_call" },
    { x: 1 },
  ]);
});

test("handles a last line with no newline, and blank lines", async () => {
  assert.deepEqual(await collect(streamOf('\n{"a":1}\n\n{"b":2}')), [{ a: 1 }, { b: 2 }]);
});

test("handles a multi-byte character split across chunks", async () => {
  const bytes = new TextEncoder().encode('{"t":"✓"}\n');
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes.slice(0, 7)); // cuts the 3-byte ✓ in half
      c.enqueue(bytes.slice(7));
      c.close();
    },
  });
  assert.deepEqual(await collect(stream), [{ t: "✓" }]);
});
