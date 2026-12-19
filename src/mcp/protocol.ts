export const JSON_RPC_VERSION = "2.0" as const;

export const JSON_RPC_PARSE_ERROR = -32700;
export const JSON_RPC_INVALID_REQUEST = -32600;
export const JSON_RPC_METHOD_NOT_FOUND = -32601;
export const JSON_RPC_INVALID_PARAMS = -32602;
export const JSON_RPC_INTERNAL_ERROR = -32603;

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: typeof JSON_RPC_VERSION;
  id: JsonRpcId;
  method: string;
  params?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: typeof JSON_RPC_VERSION;
  method: string;
  params?: unknown;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: typeof JSON_RPC_VERSION;
  id: JsonRpcId;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: typeof JSON_RPC_VERSION;
  id: JsonRpcId;
  error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;
export type JsonRpcIncoming = JsonRpcRequest | JsonRpcNotification;
export type JsonRpcValue =
  | string
  | number
  | boolean
  | null
  | JsonRpcValue[]
  | { [key: string]: JsonRpcValue };

export class JsonRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "JsonRpcError";
    this.code = code;
    this.data = data;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseJsonRpc(text: string): JsonRpcValue {
  return JSON.parse(text) as JsonRpcValue;
}

export function parseJsonRpcMessage(text: string): JsonRpcIncoming {
  let value: JsonRpcValue;
  try {
    value = parseJsonRpc(text);
  } catch {
    throw new JsonRpcError(JSON_RPC_PARSE_ERROR, "Parse error");
  }
  if (!isRecord(value) || value["jsonrpc"] !== JSON_RPC_VERSION) {
    throw new JsonRpcError(JSON_RPC_INVALID_REQUEST, "Invalid Request");
  }
  const method = value["method"];
  if (typeof method !== "string" || method.length === 0) {
    throw new JsonRpcError(JSON_RPC_INVALID_REQUEST, "Invalid Request");
  }
  const params = value["params"];
  const id = value["id"];
  if (id === undefined) {
    const notification: JsonRpcNotification = {
      jsonrpc: JSON_RPC_VERSION,
      method,
    };
    if (params !== undefined) notification.params = params;
    return notification;
  }
  if (id !== null && typeof id !== "string" && typeof id !== "number") {
    throw new JsonRpcError(JSON_RPC_INVALID_REQUEST, "Invalid Request");
  }
  const request: JsonRpcRequest = {
    jsonrpc: JSON_RPC_VERSION,
    id,
    method,
  };
  if (params !== undefined) request.params = params;
  return request;
}

export function serializeJsonRpc(message: JsonRpcResponse | JsonRpcNotification): string {
  return `${JSON.stringify(message)}\n`;
}

export function jsonRpcSuccess(id: JsonRpcId, result: unknown): JsonRpcSuccessResponse {
  return { jsonrpc: JSON_RPC_VERSION, id, result };
}

export function jsonRpcFailure(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  const error: JsonRpcErrorObject = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: JSON_RPC_VERSION, id, error };
}
