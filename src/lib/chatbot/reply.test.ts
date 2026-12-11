import { describe, expect, it } from "vitest";
import { publicChatReply } from "@/lib/chatbot/reply";

describe("publicChatReply", () => {
  it("retire le HTML et les liens markdown", () => {
    expect(publicChatReply("Bonjour <script>alert(1)</script> [site](javascript:alert(1)).")).toBe(
      "Bonjour alert(1) site.",
    );
  });

  it("borne la longueur", () => {
    expect(publicChatReply("a".repeat(2000)).endsWith("…")).toBe(true);
    expect(publicChatReply("a".repeat(2000)).length).toBeLessThanOrEqual(1201);
  });
});
