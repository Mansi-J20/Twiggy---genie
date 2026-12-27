"use client";

import { useState } from "react";
import { api, messageOf } from "./api";

export function ConnectPanel({ url }: { url: string }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const shown = token || "YOUR_TOKEN";

  const create = async () => {
    setError("");
    try {
      setToken((await api<{ token: string }>("/api/token", "POST", {})).token);
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const cursor = JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2);
  const desktop = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          command: "npx",
          args: ["-y", "mcp-remote", url, "--header", "Authorization:${TWIGGY_AUTH}"],
          env: { TWIGGY_AUTH: `Bearer ${shown}` },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="connect">
      <section>
        <h2>Your token</h2>
        <p>Anyone with this token can order as you, so keep it private. A new token replaces the old one and lasts 90 days.</p>
        <button type="button" className="primary" onClick={create}>{token ? "Replace token" : "Create token"}</button>
        {token && <Snippet label="Copy it now. It is shown only once." text={token} />}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      <section>
        <h2>Server address</h2>
        <Snippet label="Streamable HTTP, with the token as a bearer token" text={url} />
      </section>
      <section>
        <h2>Cursor</h2>
        <Snippet label="Add to mcp.json" text={cursor} />
      </section>
      <section>
        <h2>Claude Desktop</h2>
        <Snippet label="Add to claude_desktop_config.json. Needs Node.js." text={desktop} />
      </section>
    </div>
  );
}

function Snippet({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <figure className="snippet">
      <figcaption>{label}<button type="button" className="link" onClick={copy}>{copied ? "Copied" : "Copy"}</button></figcaption>
      <pre>{text}</pre>
    </figure>
  );
}
