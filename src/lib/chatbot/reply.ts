import { MAX_REPLY_LENGTH } from "@/lib/chatbot/constants";
import { plainText } from "@/lib/security/plain-text";

function stripMarkdown(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/\*\*([\s\S]+?)\*\*/g, "$1")
    .replace(/__([\s\S]+?)__/g, "$1")
    .replace(/(?<!\*)\*(?!\s)([\s\S]+?)(?<!\s)\*(?!\*)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "");
}

/** Plain text only. Tags and markdown links cannot become HTML in the widget. */
export function publicChatReply(text: string) {
  const clean = plainText(stripMarkdown(text)).replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= MAX_REPLY_LENGTH) return clean;
  return `${clean.slice(0, MAX_REPLY_LENGTH).trimEnd()}…`;
}
