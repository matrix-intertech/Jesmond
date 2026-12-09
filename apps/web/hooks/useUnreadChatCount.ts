"use client";
import { getApiUrl } from "@/utils/api";

import { useState, useEffect, useCallback } from "react";
import {
  getAccessToken,
  getCurrentUser,
  buildAuthHeaders,
  hasBrowserAuth,
} from "@/utils/auth";
import {
  countUnreadConversations,
  resolveUnreadChatUserId,
} from "./unread-chat-utils";

const apiBase = getApiUrl();

export function useUnreadChatCount() {
  const [unreadCount, setUnreadCount] = useState(0);

  const fetchUnreadCount = useCallback(async () => {
    if (!hasBrowserAuth()) {
      setUnreadCount(0);
      return;
    }

    const token = getAccessToken();
    const currentUser = getCurrentUser();
    const userId = resolveUnreadChatUserId(token, currentUser?.id);
    if (!userId) {
      setUnreadCount(0);
      return;
    }

    try {
      const res = await fetch(`${apiBase}/api/v1/chat/conversations`, {
        headers: buildAuthHeaders(),
        credentials: "include",
      });

      if (res.ok) {
        const conversations = await res.json();
        setUnreadCount(countUnreadConversations(conversations, userId));
      }
    } catch (e) {
      console.error("Failed to fetch unread chat count", e);
    }
  }, []);

  useEffect(() => {
    fetchUnreadCount();
    const interval = setInterval(fetchUnreadCount, 60000); // poll every minute

    // Listen for custom event to update immediately
    window.addEventListener("chatUpdated", fetchUnreadCount);

    return () => {
      clearInterval(interval);
      window.removeEventListener("chatUpdated", fetchUnreadCount);
    };
  }, [fetchUnreadCount]);

  return unreadCount;
}
