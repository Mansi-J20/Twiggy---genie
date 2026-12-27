import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { issueToken, revokeToken } from "@/lib/auth/tokens";
import { requireProfile } from "@/lib/commerce/profile";
import { latestChat, loadChat, saveChat } from "@/lib/genie/chat-store";
import { loadModels } from "@/lib/genie/models";
import { openToolbox } from "@/lib/genie/tools";
import { runTurn } from "@/lib/genie/turn";
import { readJson, requireUser, route } from "@/lib/http/api";
import { appUrl } from "@/lib/http/app-url";
import { clientIp, limitRate } from "@/lib/http/rate-limit";

export const maxDuration = 120;

const body = z.object({ id: z.uuid(), text: z.string().trim().min(1).max(1000) });

/** The browser sends only the new message. History and the pending order live on the server. */
export const POST = route(async (request) => {
  const userId = await requireUser(request);
  await limitRate(`chat:${userId}`, 30);
  await limitRate(`chat-ip:${clientIp(request)}`, 60); // eval tokens are free to create, model calls are not
  const { id, text } = await readJson(request, body);
  const { diet, allergens, city, budget } = await requireProfile(userId);
  const chat = await loadChat(userId, id);

  const token = await issueToken(userId, "genie", 10 * 60_000);
  const toolbox = await openToolbox(`${appUrl()}/mcp`, token);
  const stream = runTurn({
    text,
    history: chat.messages,
    state: chat.state,
    profile: { diet, allergens, city, budget },
    toolbox,
    models: loadModels(),
    onSave: async (messages, state) => {
      await saveChat(userId, { id, messages, state });
      await toolbox.close();
      await revokeToken(token);
    },
  });
  return createUIMessageStreamResponse({
    stream,
    // Finish and save the turn even if the browser disconnects halfway.
    consumeSseStream: async ({ stream: copy }) => {
      const reader = copy.getReader();
      while (!(await reader.read()).done);
    },
  });
});

export const GET = route(async (request) => {
  const chat = await latestChat(await requireUser(request));
  return Response.json({ chat: chat ? { id: chat.id, messages: chat.messages } : null });
});
