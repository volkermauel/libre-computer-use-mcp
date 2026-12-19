#!/usr/bin/env bun
import { createBackend } from "./backend/index.ts";
import { loadConfig, type BackendChoice } from "./core/config.ts";
import { GuardedBackend } from "./core/guarded-backend.ts";
import { TurnSession } from "./core/session.ts";
import { McpServer } from "./mcp/server.ts";
import { runStdio } from "./mcp/stdio.ts";

export const VERSION = "0.1.0";
export const SERVER_NAME = "libre-computer-use-mcp";

interface CliOptions {
  backend?: BackendChoice;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { help: false, version: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--version" || arg === "-v") {
      options.version = true;
    } else if (arg === "--backend") {
      const value = argv[++i];
      if (value === "auto" || value === "mock" || value === "windows") {
        options.backend = value;
      } else {
        throw new Error("--backend requires auto, mock, or windows");
      }
    } else if (arg.startsWith("--backend=")) {
      const value = arg.slice("--backend=".length);
      if (value === "auto" || value === "mock" || value === "windows") {
        options.backend = value;
      } else {
        throw new Error("--backend requires auto, mock, or windows");
      }
    }
  }
  return options;
}

const HELP = `${SERVER_NAME} ${VERSION}

Local Computer Use MCP server over stdio (newline-delimited JSON-RPC 2.0).

Usage:
  ${SERVER_NAME} [--backend auto|mock|windows]
  ${SERVER_NAME} --version
  ${SERVER_NAME} --help

Environment:
  LIBRE_CUA_BACKEND=auto|mock|windows
  LIBRE_CUA_OVERLAY=1|0
  LIBRE_CUA_GLOBAL_ESCAPE=1|0
  LIBRE_CUA_ENABLE_AUDIO=1|0
  LIBRE_CUA_HOME=~/.libre-computer-use
`;

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let cli: CliOptions;
  try {
    cli = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (cli.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (cli.version) {
    process.stdout.write(`${SERVER_NAME} ${VERSION}\n`);
    return 0;
  }

  const config = loadConfig();
  if (cli.backend) config.backend = cli.backend;
  const session = new TurnSession();
  const rawBackend = await createBackend(config, {
    onPhysicalEscape: () => {
      if (session.state.active) {
        session.interrupt("physical_escape");
      }
    },
  });
  const backend = new GuardedBackend(rawBackend, config, { session });
  const server = new McpServer(backend, { name: SERVER_NAME, version: VERSION });

  const cleanup = async (): Promise<void> => {
    try {
      await backend.close();
    } catch {
      // best-effort shutdown
    }
  };
  process.once("SIGINT", () => {
    void cleanup().finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    void cleanup().finally(() => process.exit(0));
  });

  await runStdio(server);
  await cleanup();
  return 0;
}

if (import.meta.main) {
  const code = await main();
  process.exit(code);
}
