import { redirect } from "next/navigation";
import { ConnectPanel } from "@/components/connect-panel";
import { Header } from "@/components/header";
import { appUrl } from "@/lib/http/app-url";
import { pageUser } from "@/lib/http/page-user";

export const dynamic = "force-dynamic";

export default async function ConnectPage() {
  const user = await pageUser();
  if (!user) redirect("/");
  if (!user.profile) redirect("/profile");
  return (
    <div className="app">
      <Header name={user.name} />
      <main className="page">
        <h1>Order from your own AI assistant</h1>
        <p className="lead">
          Twiggy works with any assistant that supports MCP over HTTP. It signs in with a token that belongs to you.
        </p>
        <ConnectPanel url={`${appUrl()}/mcp`} />
      </main>
    </div>
  );
}
