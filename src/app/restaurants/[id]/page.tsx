import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Header } from "@/components/header";
import { Dish } from "@/components/icons";
import { Menu } from "@/components/menu";
import { CommerceError } from "@/lib/commerce/errors";
import { getMenu } from "@/lib/commerce/search";
import { pageUser } from "@/lib/http/page-user";

export const dynamic = "force-dynamic";

const CLOSED: Record<string, string> = {
  WRONG_CITY: "This restaurant is in another city, so you can read the menu but not order.",
  RESTAURANT_CLOSED: "This restaurant is closed and not taking orders.",
  OUTSIDE_HOURS: "This restaurant is outside its opening hours right now.",
};

export default async function MenuPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser();
  if (!user) redirect("/");
  if (!user.profile) redirect("/profile");
  const { id } = await params;
  const menu = await getMenu(user.profile, id).catch((error: unknown) => {
    if (error instanceof CommerceError) notFound();
    throw error;
  });
  return (
    <div className="app">
      <Header name={user.name} />
      <main className="page wide">
        <Link href="/restaurants">All restaurants</Link>
        <div className="place-title">
          <Dish cuisine={menu.cuisine} size={96} />
          <div>
            <h1>{menu.name}</h1>
            <p className="muted">{menu.cuisine}, rated {menu.rating}, open {menu.open_hours}</p>
          </div>
        </div>
        {menu.not_orderable_reason && <p className="notice">{CLOSED[menu.not_orderable_reason]}</p>}
        <Menu dishes={menu.dishes} />
      </main>
    </div>
  );
}
