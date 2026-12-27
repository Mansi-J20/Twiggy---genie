import { redirect } from "next/navigation";
import { Header } from "@/components/header";
import { ProfileForm } from "@/components/profile-form";
import { pageUser } from "@/lib/http/page-user";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await pageUser();
  if (!user) redirect("/");
  return (
    <div className="app">
      <Header name={user.name} />
      <main className="page">
        <h1>{user.profile ? "Your profile" : "Tell Genie how you eat"}</h1>
        <p className="lead">Twiggy checks these on every search, cart and order. Chatting cannot change them.</p>
        <ProfileForm profile={user.profile} />
      </main>
    </div>
  );
}
