export function resolveUnreadChatUserId(
  token: string | null | undefined,
  currentUserId?: string | null,
): string | null {
  if (typeof token === "string" && token.trim().length > 0) {
    const parts = token.trim().split(".");
    if (parts.length !== 3 || !parts[1]) {
      return null;
    }

    try {
      const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const padded = normalized.padEnd(
        normalized.length + ((4 - (normalized.length % 4)) % 4),
        "=",
      );
      const decoded =
        typeof atob === "function"
          ? atob(padded)
          : Buffer.from(padded, "base64").toString("utf8");
      const payload = JSON.parse(decoded);
      return typeof payload?.sub === "string" && payload.sub.length > 0
        ? payload.sub
        : null;
    } catch {
      return null;
    }
  }

  if (typeof currentUserId === "string" && currentUserId.trim().length > 0) {
    return currentUserId.trim();
  }

  return null;
}

export function countUnreadConversations(
  conversations: unknown,
  userId: string,
): number {
  if (!Array.isArray(conversations) || !userId) {
    return 0;
  }

  let count = 0;
  for (const conv of conversations) {
    const myParticipant = conv?.participants?.find(
      (p: any) => p?.userId === userId,
    );
    const messages = Array.isArray(conv?.messages) ? conv.messages : [];
    if (messages.length === 0) continue;

    const sortedMessages = [...messages].sort(
      (a: any, b: any) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    const latestMessage = sortedMessages[0];

    if (latestMessage && myParticipant && latestMessage.senderId !== userId) {
      if (
        !myParticipant.lastReadAt ||
        new Date(latestMessage.createdAt) > new Date(myParticipant.lastReadAt)
      ) {
        count++;
      }
    }
  }

  return count;
}
