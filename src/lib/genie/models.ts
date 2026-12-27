import { createGoogle } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

/** Tried in order. The next one is used when a model is rate limited or unavailable. */
const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"];

export function modelIds(): string[] {
  const configured = (process.env.GEMINI_MODEL ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  return configured.length > 0 ? configured : DEFAULT_MODELS;
}

export function loadModels(): { id: string; model: LanguageModel }[] {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) return [];
  const google = createGoogle({ apiKey });
  return modelIds().map((id) => ({ id, model: google(id) }));
}
