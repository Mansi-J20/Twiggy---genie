"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "./api";
import { Logo } from "./icons";

const LINKS = [
  ["/", "Order"],
  ["/restaurants", "Restaurants"],
  ["/profile", "Profile"],
  ["/connect", "Connect an assistant"],
] as const;

export function Header({ name }: { name: string }) {
  const path = usePathname();
  const logOut = async () => {
    await api("/api/auth/sign-out", "POST", {});
    window.location.assign("/");
  };
  return (
    <header className="header">
      <Link href="/" className="brand"><Logo />Twiggy Genie</Link>
      <nav aria-label="Main">
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} aria-current={path === href || (href !== "/" && path.startsWith(`${href}/`)) ? "page" : undefined}>{label}</Link>
        ))}
      </nav>
      <button type="button" className="link" onClick={logOut} title={`Logged in as ${name}`}>Log out</button>
    </header>
  );
}
