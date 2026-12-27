import Image from "next/image";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { Chat } from "@/components/chat";
import { Header } from "@/components/header";
import { Logo } from "@/components/icons";
import { pageUser } from "@/lib/http/page-user";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await pageUser();
  if (user && !user.profile) redirect("/profile");
  if (user?.profile) {
    return (
      <div className="app">
        <Header name={user.name} />
        <Chat city={user.profile.city} />
      </div>
    );
  }
  return (
    <main className="welcome">
      <section className="welcome-pitch">
        <p className="brand"><Logo />Twiggy Genie</p>
        <h1>Say what you feel like eating.</h1>
        <p className="lead">
          Genie finds it nearby, keeps to your diet, allergies and budget, and orders only after you say yes.
        </p>
        <blockquote>
          “Something spicy under ₹300 that arrives in 30 minutes, no peanuts, I’m vegetarian.”
        </blockquote>
        <Image className="scooter" src="/food/scooter.svg" width={300} height={157} alt="" unoptimized />
      </section>
      <AuthForm />
    </main>
  );
}
