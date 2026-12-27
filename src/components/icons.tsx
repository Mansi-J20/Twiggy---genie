import Image from "next/image";

/** Our own dish drawings in public/food, one for each cuisine in the dataset. */
const DISHES: Record<string, string> = {
  Biryani: "biryani",
  Chinese: "noodles",
  Desserts: "dessert",
  Healthy: "salad",
  "North Indian": "curry",
  Seafood: "seafood",
  "South Indian": "dosa",
  "Street Food": "samosa",
};

/** A picture of the cuisine, not of a particular dish. It is decoration, so screen readers skip it. */
export function Dish({ cuisine, size }: { cuisine: string; size: number }) {
  return <Image className="dish" src={`/food/${DISHES[cuisine] ?? "thali"}.svg`} width={size} height={size} alt="" unoptimized />;
}

/** The stamp on a restaurant bill. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 64 64" aria-hidden="true">
      <g transform="rotate(-8 32 32)" stroke="#c8230f" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="10" width="56" height="44" rx="5" fill="#fff" strokeWidth="4" />
        <rect x="9.500" y="15.500" width="45" height="33" rx="2" fill="none" strokeWidth="1.500" />
        <path d="M16 24h13M22.500 24v17M47 27c-7-7-14-1-14 5.500S41 45 47 39v-5h-6" fill="none" strokeWidth="5" />
      </g>
    </svg>
  );
}
