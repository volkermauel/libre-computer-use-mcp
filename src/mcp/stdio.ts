import type { McpServer } from "./server.ts";
import { serializeJsonRpc } from "./protocol.ts";
import type { JsonRpcResponse } from "./protocol.ts";

export interface TextReadable extends AsyncIterable<string | Uint8Array> {}

export interface TextWritable {
  write(chunk: string): boolean | void;
}

function writeResponse(writable: TextWritable, response: JsonRpcResponse | null): boolean {
  if (!response) return true;
  try {
    writable.write(serializeJsonRpc(response));
    return true;
  } catch {
    return false;
  }
}

export async function runStdio(
  server: McpServer,
  readable: TextReadable = process.stdin,
  writable: TextWritable = process.stdout,
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  let open = true;

  const processLine = async (rawLine: string): Promise<void> => {
    if (!open) return;
    const line = rawLine.trim();
    if (line.length === 0) return;
    let response: JsonRpcResponse | null;
    try {
      response = await server.handleLine(line);
    } catch {
      // handleLine maps errors itself; this guards against unexpected failures.
      response = null;
    }
    if (!writeResponse(writable, response)) open = false;
  };

  const drainBuffer = async (flush: boolean): Promise<void> => {
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      await processLine(line);
      newlineIndex = buffer.indexOf("\n");
    }
    if (flush) {
      const rest = buffer;
      buffer = "";
      if (rest.length > 0) await processLine(rest);
    }
  };

  for await (const chunk of readable) {
    if (!open) break;
    if (typeof chunk === "string") {
      buffer += chunk;
    } else {
      buffer += decoder.decode(chunk, { stream: true });
    }
    await drainBuffer(false);
  }
  buffer += decoder.decode();
  await drainBuffer(true);
}

export const serveStdio = runStdio;
