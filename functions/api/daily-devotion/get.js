// Cloudflare Pages Function: /api/daily-devotion/get
import { handleDailyDevotionRequest } from "./today.js";

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const requestedDate = url.searchParams.get("date") || "";
  return handleDailyDevotionRequest(context, requestedDate);
}
