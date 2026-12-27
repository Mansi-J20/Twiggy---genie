import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { NEW_CHAT, type ChatState, type GenieMessage } from "./turn";

export type StoredChat = { id: string; messages: GenieMessage[]; state: ChatState };

const { chats } = schema;
const read = (row: typeof chats.$inferSelect): StoredChat => ({
  id: row.id,
  messages: row.messages as GenieMessage[],
  state: row.state as ChatState,
});

export async function loadChat(userId: string, id: string): Promise<StoredChat> {
  const [row] = await getDb().select().from(chats).where(and(eq(chats.id, id), eq(chats.userId, userId)));
  return row ? read(row) : { id, messages: [], state: NEW_CHAT };
}

export async function latestChat(userId: string): Promise<StoredChat | undefined> {
  const [row] = await getDb().select().from(chats).where(eq(chats.userId, userId)).orderBy(desc(chats.updatedAt)).limit(1);
  return row && read(row);
}

export async function saveChat(userId: string, { id, messages, state }: StoredChat): Promise<void> {
  const values = { messages, state, updatedAt: new Date() };
  await getDb()
    .insert(chats)
    .values({ id, userId, ...values })
    // Another user's chat id is left untouched.
    .onConflictDoUpdate({ target: chats.id, set: values, setWhere: eq(chats.userId, userId) });
}
