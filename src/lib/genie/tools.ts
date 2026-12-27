import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { contracts, type ToolName, type ToolOutput } from "@/lib/mcp/contracts";

export type ToolError = { code: string; message: string; details?: Record<string, unknown> };
export type ToolResult<T extends ToolName = ToolName> =
  | { ok: true; data: ToolOutput<T> }
  | { ok: false; error: ToolError };
export type McpFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type Toolbox = {
  definitions: { name: ToolName; description: string; inputSchema: Record<string, unknown> }[];
  call: <T extends ToolName>(name: T, args: Record<string, unknown>) => Promise<ToolResult<T>>;
  close: () => Promise<void>;
};

/** Genie reaches Twiggy the way any outside assistant does: as an MCP client with a user's token. */
export async function openToolbox(url: string, token: string, fetch?: McpFetch): Promise<Toolbox> {
  const client = new Client(
    { name: "genie", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch,
    }),
  );
  const { tools } = await client.listTools();
  return {
    definitions: tools
      .filter((tool) => tool.name in contracts)
      .map((tool) => ({
        name: tool.name as ToolName,
        description: tool.description ?? "",
        inputSchema: tool.inputSchema as Record<string, unknown>,
      })),
    async call(name, args) {
      const result = await client.callTool({ name, arguments: args });
      if (!result.isError) return { ok: true, data: result.structuredContent as never };
      const text = (result.content?.[0] as { text?: string } | undefined)?.text ?? "";
      const error: ToolError = text.startsWith("{")
        ? (JSON.parse(text) as { error: ToolError }).error
        : { code: "INVALID_INPUT", message: text };
      return { ok: false, error };
    },
    close: () => client.close(),
  };
}
