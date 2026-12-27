import { redirect } from "next/navigation";
import { Header } from "@/components/header";
import { RestaurantList } from "@/components/restaurant-list";
import { listRestaurants } from "@/lib/commerce/search";
import { pageUser } from "@/lib/http/page-user";

export const dynamic = "force-dynamic";

export default async function RestaurantsPage() {
  const user = await pageUser();
  if (!user) redirect("/");
  if (!user.profile) redirect("/profile");
  return (
    <div className="app">
      <Header name={user.name} />
      <main className="page wide">
        <h1>Restaurants in {user.profile.city}</h1>
        <RestaurantList restaurants={await listRestaurants(user.profile)} />
      </main>
    </div>
  );
}
