import { describe, expect, test } from "bun:test";
import { MockBackend } from "../src/backend/mock.ts";
import { McpServer } from "../src/mcp/server.ts";
import {
  JSON_RPC_METHOD_NOT_FOUND,
  JSON_RPC_PARSE_ERROR,
  parseJsonRpc,
  parseJsonRpcMessage,
  serializeJsonRpc,
  jsonRpcSuccess,
} from "../src/mcp/protocol.ts";
import { runStdio, serveStdio } from "../src/mcp/stdio.ts";
import type { TextReadable, TextWritable } from "../src/mcp/stdio.ts";
import { TOOL_DEFINITIONS } from "../src/tools/definitions.ts";
import type { WindowState } from "../src/core/types.ts";

function makeServer(): McpServer {
  return new McpServer(new MockBackend());
}

function readableFrom(lines: string[]): TextReadable {
  return {
    async *[Symbol.asyncIterator]() {
      for (const line of lines) yield line;
    },
  };
}

function collectingWritable(): TextWritable & { output: () => string[] } {
  const chunks: string[] = [];
  return {
    write(chunk: string): boolean {
      chunks.push(chunk);
      return true;
    },
    output(): string[] {
      return chunks.join("").split("\n").filter((line) => line.length > 0);
    },
  };
}

describe("JSON-RPC protocol helpers", () => {
  test("parseJsonRpc parses valid JSON and throws on malformed JSON", () => {
    expect(parseJsonRpc('{"jsonrpc":"2.0","id":1,"method":"ping"}')).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "ping",
    });
    expect(() => parseJsonRpc("{not json")).toThrow();
  });

  test("parseJsonRpcMessage distinguishes requests from notifications", () => {
    const request = parseJsonRpcMessage('{"jsonrpc":"2.0","id":"a","method":"ping","params":{}}');
    expect("id" in request).toBe(true);
    expect(request.method).toBe("ping");
    const notification = parseJsonRpcMessage('{"jsonrpc":"2.0","method":"notifications/initialized"}');
    expect("id" in notification).toBe(false);
    expect(notification.method).toBe("notifications/initialized");
  });

  test("parseJsonRpcMessage rejects malformed and invalid messages", () => {
    expect(() => parseJsonRpcMessage("{oops")).toThrow(/Parse error/);
    expect(() => parseJsonRpcMessage('{"jsonrpc":"1.0","id":1,"method":"ping"}')).toThrow(
      /Invalid Request/,
    );
    expect(() => parseJsonRpcMessage('{"jsonrpc":"2.0","id":{},"method":"ping"}')).toThrow(
      /Invalid Request/,
    );
  });

  test("serializeJsonRpc emits newline-delimited JSON", () => {
    const line = serializeJsonRpc(jsonRpcSuccess(7, { ok: true }));
    expect(line.endsWith("\n")).toBe(true);
    expect(line.trim().split("\n").length).toBe(1);
    expect(JSON.parse(line.trim())).toEqual({
      jsonrpc: "2.0",
      id: 7,
      result: { ok: true },
    });
  });
});

describe("McpServer protocol methods", () => {
  test("initialize returns protocol version, tools capability, and server info", async () => {
    const server = makeServer();
    const response = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", clientInfo: { name: "test" } },
    });
    expect(response).not.toBeNull();
    if (!response || "error" in response) throw new Error("expected success response");
    expect(response.id).toBe(1);
    const result = response.result as {
      protocolVersion: string;
      capabilities: { tools: { listChanged: boolean } };
      serverInfo: { name: string; version: string };
    };
    expect(result.protocolVersion).toBe("2025-06-18");
    expect(result.capabilities.tools).toEqual({ listChanged: false });
    expect(result.serverInfo.name).toBe("libre-computer-use-mcp");
    expect(typeof result.serverInfo.version).toBe("string");
    expect(server.isInitialized).toBe(true);
  });

  test("notifications/initialized returns null and ping returns empty object", async () => {
    const server = makeServer();
    const notification = await server.handleMessage({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notification).toBeNull();
    const ping = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "ping" });
    expect(ping).toEqual({ jsonrpc: "2.0", id: 2, result: {} });
  });

  test("tools/list returns definitions for every ToolName", async () => {
    const server = makeServer();
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    if (!response || "error" in response) throw new Error("expected success response");
    const result = response.result as { tools: { name: string }[] };
    expect(result.tools.map((tool) => tool.name)).toEqual(TOOL_DEFINITIONS.map((tool) => tool.name));
    expect(result.tools.length).toBe(20);
  });

  test("unknown method returns -32601 with the request id", async () => {
    const server = makeServer();
    const response = await server.handleMessage({
      jsonrpc: "2.0",
      id: "abc",
      method: "no/such/method",
    });
    expect(response).not.toBeNull();
    if (!response || !("error" in response)) throw new Error("expected error response");
    expect(response.id).toBe("abc");
    expect(response.error.code).toBe(JSON_RPC_METHOD_NOT_FOUND);
  });

  test("malformed JSON line returns -32700 parse error with null id", async () => {
    const server = makeServer();
    const response = await server.handleLine("{broken");
    expect(response).not.toBeNull();
    if (!response || !("error" in response)) throw new Error("expected error response");
    expect(response.id).toBeNull();
    expect(response.error.code).toBe(JSON_RPC_PARSE_ERROR);
  });

  test("invalid tools/call params return -32602", async () => {
    const server = makeServer();
    const missingName = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {},
    });
    if (!missingName || !("error" in missingName)) throw new Error("expected error response");
    expect(missingName.error.code).toBe(-32602);

    const unknownTool = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "definitely_not_a_tool", arguments: {} },
    });
    if (!unknownTool || !("error" in unknownTool)) throw new Error("expected error response");
    expect(unknownTool.error.code).toBe(-32602);
  });

  test("invalid request shape returns -32600", async () => {
    const server = makeServer();
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 6 });
    if (!response || !("error" in response)) throw new Error("expected error response");
    expect(response.error.code).toBe(-32600);
    expect(response.id).toBe(6);
  });

  test("tools/call list_windows returns JSON text content", async () => {
    const server = makeServer();
    const response = await server.handleMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "list_windows", arguments: {} },
    });
    if (!response || !("result" in response)) throw new Error("expected success response");
    const result = response.result as {
      content: { type: string; text?: string }[];
      isError: boolean;
    };
    expect(result.isError).toBe(false);
    expect(result.content.length).toBe(1);
    expect(result.content[0]?.type).toBe("text");
    const windows = JSON.parse(result.content[0]?.text ?? "null") as { app: string; id: number }[];
    expect(windows.length).toBe(1);
    expect(windows[0]?.id).toBe(1001);
  });

  test("tools/call get_window_state emits text JSON plus one image block per screenshot", async () => {
    const server = makeServer();
    const response = await server.handleMessage({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "get_window_state",
        arguments: { window: { app: "C:\\Windows\\System32\\notepad.exe", id: 1001 } },
      },
    });
    if (!response || !("result" in response)) throw new Error("expected success response");
    const result = response.result as {
      content: { type: string; text?: string; data?: string; mimeType?: string }[];
      structuredContent?: WindowState;
      isError: boolean;
    };
    expect(result.isError).toBe(false);
    expect(result.content.length).toBe(2);
    const state = JSON.parse(result.content[0]?.text ?? "null") as WindowState;
    expect(state.window.id).toBe(1001);
    expect(state.screenshots.length).toBe(1);
    expect(state.screenshots[0]?.url.startsWith("data:image/png;base64,")).toBe(true);
    expect(state.accessibility).toBeNull();
    expect(result.structuredContent).toEqual(state);
    const image = result.content[1];
    expect(image?.type).toBe("image");
    expect(image?.mimeType).toBe("image/png");
    expect(image?.data).toBe(state.screenshots[0]?.url.split(",", 2)[1]);
  });

  test("tools/call get_window_state with include_screenshot false emits only text", async () => {
    const server = makeServer();
    const response = await server.handleMessage({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "get_window_state",
        arguments: {
          window: { app: "C:\\Windows\\System32\\notepad.exe", id: 1001 },
          include_screenshot: false,
          include_text: true,
        },
      },
    });
    if (!response || !("result" in response)) throw new Error("expected success response");
    const result = response.result as {
      content: { type: string; text?: string }[];
      structuredContent?: WindowState;
      isError: boolean;
    };
    expect(result.content.length).toBe(1);
    expect(result.structuredContent?.screenshots).toEqual([]);
    expect(result.structuredContent?.accessibility?.tree).toContain("window");
  });
});

describe("stdio transport", () => {
  test("runStdio reads newline-delimited requests and writes newline-delimited responses", async () => {
    const server = makeServer();
    const input = readableFrom([
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n',
      '{"jsonrpc":"2.0","method":"notifications/initialized"}\n',
      '{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n',
      "{malformed\n",
      '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_apps","arguments":{}}}',
    ]);
    const output = collectingWritable();
    await runStdio(server, input, output);
    const lines = output.output();
    expect(lines.length).toBe(4);
    const parsed = lines.map((line) => JSON.parse(line) as { id: number | null; error?: { code: number } });
    expect(parsed[0]?.id).toBe(1);
    expect(parsed[1]?.id).toBe(2);
    expect(parsed[2]?.id).toBeNull();
    expect(parsed[2]?.error?.code).toBe(JSON_RPC_PARSE_ERROR);
    expect(parsed[3]?.id).toBe(3);
  });

  test("runStdio reassembles requests split across chunks and handles CRLF", async () => {
    const server = makeServer();
    const chunks = ['{"jsonrpc":"2.0","id":1,"method":"pi', 'ng"}\r\n'];
    const input: TextReadable = {
      async *[Symbol.asyncIterator]() {
        for (const chunk of chunks) yield new TextEncoder().encode(chunk);
      },
    };
    const output = collectingWritable();
    await serveStdio(server, input, output);
    const lines = output.output();
    expect(lines.length).toBe(1);
    expect(JSON.parse(lines[0] ?? "null")).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  });
});
