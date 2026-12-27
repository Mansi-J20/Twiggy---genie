const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;

/**
 * The choices a message leaves open: the entries of its list, when it has several and ends with a
 * question. "Shall I add the Masala Dosa?" names one known dish, so it leaves nothing open.
 */
export function openOptions(message: string, known: { name: string }[] = []): string[] {
  const lines = message.trim().split("\n");
  const question = lines.at(-1)!.trim();
  if (!question.endsWith("?") || known.some((dish) => question.includes(dish.name))) return [];
  const options = lines.flatMap((line) => LIST_ITEM.exec(line)?.[1]?.trim() || []);
  return options.length > 1 ? options : [];
}

/** The part of an option that names it: "**Idli** at Dosa Hub 4: ₹90" becomes "Idli at Dosa Hub 4". */
export const optionName = (option: string) => option.replaceAll("**", "").split(/:|₹|,| [-–—] /)[0]!.trim().slice(0, 100);
