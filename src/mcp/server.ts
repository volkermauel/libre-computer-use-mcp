import type { ComputerUseBackend } from "../core/types.ts";
import { errorMessage } from "../core/types.ts";
import { TOOL_DEFINITIONS, toolDefinition } from "../tools/definitions.ts";
import type { CallToolResult } from "../tools/handlers.ts";
import { createToolHandlers } from "../tools/handlers.ts";
import {
  JSON_RPC_INTERNAL_ERROR,
  JSON_RPC_INVALID_PARAMS,
  JSON_RPC_INVALID_REQUEST,
  JSON_RPC_METHOD_NOT_FOUND,
  JSON_RPC_PARSE_ERROR,
  JsonRpcError,
  jsonRpcFailure,
  jsonRpcSuccess,
  parseJsonRpcMessage,
} from "./protocol.ts";
import type { JsonRpcId, JsonRpcIncoming, JsonRpcRequest, JsonRpcResponse } from "./protocol.ts";

export interface McpServerOptions {
  name?: string;
  version?: string;
}

export interface InitializeResult {
  protocolVersion: string;
  capabilities: { tools: { listChanged: boolean } };
  serverInfo: { name: string; version: string };
}

export const SUPPORTED_PROTOCOL_VERSIONS = ["2024-11-05", "2025-03-26", "2025-06-18"] as const;
export const LATEST_PROTOCOL_VERSION = "2025-06-18";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalParamsRecord(params: unknown): Record<string, unknown> | undefined {
  if (params === undefined) return undefined;
  if (!isRecord(params)) {
    throw new JsonRpcError(JSON_RPC_INVALID_PARAMS, "Invalid params: params must be an object");
  }
  return params;
}

function negotiateProtocolVersion(params: Record<string, unknown> | undefined): string {
  const requested = params?.["protocolVersion"];
  if (
    typeof requested === "string" &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested;
  }
  return LATEST_PROTOCOL_VERSION;
}

export class McpServer {
  private readonly backend: ComputerUseBackend;
  private readonly handlers;
  private readonly serverName: string;
  private readonly serverVersion: string;
  private initialized = false;

  constructor(backend: ComputerUseBackend, options: McpServerOptions = {}) {
    this.backend = backend;
    this.handlers = createToolHandlers(backend);
    this.serverName = options.name ?? "libre-computer-use-mcp";
    this.serverVersion = options.version ?? "0.1.0";
  }

  get backendName(): string {
    return this.backend.name;
  }

  get isInitialized(): boolean {
    return this.initialized;
  }

  async handleLine(line: string): Promise<JsonRpcResponse | null> {
    let message: ReturnType<typeof parseJsonRpcMessage>;
    try {
      message = parseJsonRpcMessage(line);
    } catch (error) {
      if (error instanceof JsonRpcError) {
        return jsonRpcFailure(null, error.code, error.message, error.data);
      }
      return jsonRpcFailure(null, JSON_RPC_PARSE_ERROR, "Parse error");
    }
    return this.handleRequest(message);
  }

  async handleRequest(request: JsonRpcIncoming): Promise<JsonRpcResponse | null> {
    const id = "id" in request ? request.id : undefined;
    const isNotification = id === undefined;
    try {
      const result = await this.dispatch(request.method, request.params);
      if (isNotification) return null;
      return jsonRpcSuccess(id, result);
    } catch (error) {
      if (isNotification) return null;
      if (error instanceof JsonRpcError) {
        return jsonRpcFailure(id, error.code, error.message, error.data);
      }
      return jsonRpcFailure(id, JSON_RPC_INTERNAL_ERROR, errorMessage(error));
    }
  }

  /**
   * Handle any already-parsed JSON-RPC value (used by transports/tests).
   */
  async handleMessage(raw: unknown): Promise<JsonRpcResponse | null> {
    if (!isRecord(raw)) {
      return jsonRpcFailure(null, JSON_RPC_INVALID_REQUEST, "Invalid Request");
    }
    const rawId = raw["id"];
    const hasId = Object.prototype.hasOwnProperty.call(raw, "id") && rawId !== undefined;
    const validId =
      rawId === undefined ||
      rawId === null ||
      typeof rawId === "string" ||
      typeof rawId === "number";
    if (!validId) {
      return jsonRpcFailure(null, JSON_RPC_INVALID_REQUEST, "Invalid Request");
    }
    const id: JsonRpcId | undefined = hasId ? (rawId as JsonRpcId) : undefined;
    if (raw["jsonrpc"] !== "2.0" || typeof raw["method"] !== "string" || raw["method"].length === 0) {
      const responseId: JsonRpcId = id === undefined ? null : id;
      return jsonRpcFailure(responseId, JSON_RPC_INVALID_REQUEST, "Invalid Request");
    }
    const request: JsonRpcRequest = {
      jsonrpc: "2.0",
      id: id === undefined ? null : id,
      method: raw["method"],
    };
    if (raw["params"] !== undefined) request.params = raw["params"];
    if (id === undefined) {
      // Notification: dispatch for side effects, never respond.
      try {
        await this.dispatch(request.method, request.params);
      } catch {
        // Notifications never produce responses.
      }
      return null;
    }
    return this.handleRequest(request);
  }

  private async dispatch(method: string, params: unknown): Promise<object | null> {
    switch (method) {
      case "initialize": {
        const record = optionalParamsRecord(params);
        this.initialized = true;
        const result: InitializeResult = {
          protocolVersion: negotiateProtocolVersion(record),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.serverName, version: this.serverVersion },
        };
        return result;
      }
      case "notifications/initialized":
        optionalParamsRecord(params);
        return null;
      case "ping":
        optionalParamsRecord(params);
        return {};
      case "tools/list":
        optionalParamsRecord(params);
        return { tools: TOOL_DEFINITIONS };
      case "tools/call": {
        const record = optionalParamsRecord(params);
        if (!record) {
          throw new JsonRpcError(JSON_RPC_INVALID_PARAMS, "Invalid params: missing tool call params");
        }
        const name = record["name"];
        if (typeof name !== "string" || name.length === 0) {
          throw new JsonRpcError(JSON_RPC_INVALID_PARAMS, "Invalid params: name must be a string");
        }
        if (!toolDefinition(name)) {
          throw new JsonRpcError(JSON_RPC_INVALID_PARAMS, `Invalid params: unknown tool ${name}`);
        }
        const args = record["arguments"];
        const result: CallToolResult = await this.handlers.call(name, args ?? {});
        return result;
      }
      default:
        if (method.startsWith("notifications/")) return null;
        throw new JsonRpcError(JSON_RPC_METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }
}
