/** Shows bold text and simple lists. Everything else stays plain text, so nothing can inject HTML. */
export function RichText({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) {
      blocks.push({ list: false, lines: [] });
      continue;
    }
    const item = /^(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    const last = blocks.at(-1);
    if (last && last.list === Boolean(item) && last.lines.length > 0) last.lines.push(item ? item[1]! : line);
    else blocks.push({ list: Boolean(item), lines: [item ? item[1]! : line] });
  }
  return (
    <>
      {blocks.filter((b) => b.lines.length > 0).map((block, i) =>
        block.list ? (
          <ul key={i}>{block.lines.map((line, j) => <li key={j}><Inline text={line} /></li>)}</ul>
        ) : (
          <p key={i}><Inline text={block.lines.join(" ")} /></p>
        ),
      )}
    </>
  );
}

function Inline({ text }: { text: string }) {
  return <>{text.split("**").map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</>;
}
