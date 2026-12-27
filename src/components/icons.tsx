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

/** A genie lamp with a swirl of steam. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="31" fill="#ffcf33" />
      <g transform="translate(3 7) scale(.9)" fill="#1b1b1b">
        <path d="M5 27c9 0 13 6 20 6h22c2 0 2 2 1 4-3 7-9 9-15 9h-3c-9 0-13-5-16-11-2-4-5-6-9-8z" />
        <path d="M47 35c7-8 13 0 7 5-3 2-6 2-9 2" fill="none" stroke="#1b1b1b" strokeWidth="3" />
        <path d="M28 30c2-5 14-5 16 0z" />
        <path d="M28 46h9l5 8H23z" />
        <path d="M8 21c-3-7 5-10 11-7s12 0 10-6-9-4-7 0" fill="none" stroke="#c8230f" strokeWidth="4" strokeLinecap="round" />
      </g>
    </svg>
  );
}
