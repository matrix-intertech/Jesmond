"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, isBusinessHost } from "@/utils/auth";

export type ChatWithVendorPayload =
  | {
      contextType: "GENERAL";
      vendorAccountId: string;
      profileId: string;
      locationId?: string;
    }
  | {
      contextType: "ORDER";
      orderId: string;
    }
  | {
      contextType: "RFQ";
      rfqId: string;
      rfqRecipientId?: string;
      vendorAccountId?: string;
    };

interface ChatWithVendorButtonProps {
  payload: ChatWithVendorPayload;
  label?: string;
  className?: string;
  variant?: "secondary" | "primary" | "ghost";
  testId?: string;
}

export default function ChatWithVendorButton({
  payload,
  label = "Chat with Vendor",
  className = "",
  variant = "secondary",
  testId,
}: ChatWithVendorButtonProps) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOpenChat = async () => {
    if (opening) return;
    setOpening(true);
    setError(null);
    try {
      const res = await fetch(`${getApiUrl()}/api/v1/buyer/vendor/conversations`, {
        method: "POST",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.message || "Unable to open conversation with this vendor.",
        );
      }
      if (!data?.id) {
        throw new Error("Conversation could not be opened.");
      }
      const messagesPath = isBusinessHost() ? "/buyer/messages" : "/portal/buyer/messages";
      router.push(`${messagesPath}?conversationId=${encodeURIComponent(data.id)}`);
    } catch (err: any) {
      setError(
        err?.message || "Unable to open conversation with this vendor.",
      );
    } finally {
      setOpening(false);
    }
  };

  const baseCls =
    variant === "primary"
      ? "bg-indigo-600 text-white hover:bg-indigo-700 border border-indigo-600"
      : variant === "ghost"
        ? "bg-transparent text-indigo-700 hover:bg-indigo-50 border border-transparent"
        : "bg-white text-indigo-700 hover:bg-indigo-50 border border-indigo-200";

  return (
    <div className="inline-flex flex-col items-stretch">
      <button
        type="button"
        onClick={handleOpenChat}
        disabled={opening}
        data-testid={testId || "chat-with-vendor-btn"}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${baseCls} ${className}`}
      >
        <MessageCircle className="h-4 w-4 shrink-0" />
        <span>{opening ? "Opening..." : label}</span>
      </button>
      {error ? (
        <span
          role="alert"
          className="mt-1 text-xs text-red-600"
        >
          {error}
        </span>
      ) : null}
    </div>
  );
}
