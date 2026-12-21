"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders, hasBrowserAuth } from "@/utils/auth";

type MessagingMode = "BUYER" | "VENDOR";

interface ConversationItem {
  id: string;
  contextType: "GENERAL" | "ORDER" | "RFQ";
  status: "ACTIVE" | "ARCHIVED";
  lastMessageAt: string | null;
  unreadCount?: number;
  buyerOrganization?: { id: string; name: string };
  profile?: { id: string; name: string; slug: string };
  order?: { id: string; orderNumber: string; status: string } | null;
  rfq?: { id: string; rfqNumber: string; title: string; status: string } | null;
  lastMessage?: {
    id: string;
    body: string;
    createdAt: string;
    _count?: { attachments: number };
  } | null;
}

interface MessageAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

interface MessageItem {
  id: string;
  body: string;
  senderUserId: string;
  senderOrganizationId: string;
  createdAt: string;
  senderUser?: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string;
  };
  attachments?: MessageAttachment[];
}

export default function VendorMessagingWorkspace({
  mode,
}: {
  mode: MessagingMode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialConversationId = searchParams?.get("conversationId") ?? "";

  const apiBase = getApiUrl();
  const endpointBase =
    mode === "VENDOR"
      ? `${apiBase}/api/v1/vendor/conversations`
      : `${apiBase}/api/v1/buyer/vendor/conversations`;

  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>(initialConversationId);
  const [showMobileThread, setShowMobileThread] = useState<boolean>(
    Boolean(initialConversationId),
  );
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [contextFilter, setContextFilter] = useState<string>("ALL");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [draftBody, setDraftBody] = useState<string>("");
  const [files, setFiles] = useState<File[]>([]);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [loadingMessages, setLoadingMessages] = useState<boolean>(false);
  const [sending, setSending] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  useEffect(() => {
    if (initialConversationId) {
      setSelectedId(initialConversationId);
      setShowMobileThread(true);
    }
  }, [initialConversationId]);

  const fetchConversations = useCallback(async () => {
    if (!hasBrowserAuth()) {
      router.push("/login");
      return;
    }
    try {
      const params = new URLSearchParams();
      if (contextFilter !== "ALL") params.set("contextType", contextFilter);
      if (searchTerm.trim()) params.set("search", searchTerm.trim());
      const qs = params.toString();
      const res = await fetch(`${endpointBase}${qs ? `?${qs}` : ""}`, {
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || "Failed to load conversations");
      }
      const data = await res.json();
      const items: ConversationItem[] = Array.isArray(data.items)
        ? data.items
        : [];
      setConversations(items);
      if (!selectedId && items.length > 0) {
        setSelectedId(items[0].id);
      }
      setError("");
    } catch (err: any) {
      setError(err?.message || "Unable to load conversations");
    } finally {
      setLoadingList(false);
    }
  }, [contextFilter, endpointBase, router, searchTerm, selectedId]);

  const fetchMessages = useCallback(
    async (convId: string, silent = false): Promise<void> => {
      if (!convId || !hasBrowserAuth()) return;
      if (!silent) setLoadingMessages(true);
      try {
        const res = await fetch(`${endpointBase}/${convId}/messages`, {
          headers: buildAuthHeaders(),
          credentials: "include",
        });
        if (!res.ok) {
          throw new Error("Failed to load messages");
        }
        const data = await res.json();
        const items: MessageItem[] = Array.isArray(data.items)
          ? data.items
          : [];
        setMessages(items);

        await fetch(`${endpointBase}/${convId}/read`, {
          method: "POST",
          credentials: "include",
          headers: {
            ...buildAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            lastReadMessageId:
              items.length > 0 ? items[items.length - 1].id : undefined,
          }),
        }).catch((): void => undefined);
      } catch (err: any) {
        if (!silent) {
          setError(err?.message || "Unable to load messages");
        }
      } finally {
        if (!silent) setLoadingMessages(false);
      }
    },
    [endpointBase],
  );

  useEffect(() => {
    fetchConversations();
  }, [fetchConversations]);

  useEffect(() => {
    if (!selectedId) return;
    fetchMessages(selectedId);
    const timer = setInterval(() => {
      fetchMessages(selectedId, true);
      fetchConversations();
    }, 8000);
    return () => clearInterval(timer);
  }, [selectedId, fetchMessages, fetchConversations]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    if (!draftBody.trim() && files.length === 0) return;

    setSending(true);
    setError("");
    try {
      const formData = new FormData();
      if (draftBody.trim()) {
        formData.append("body", draftBody.trim());
      }
      for (const file of files) {
        formData.append("attachments", file);
      }

      const headers = buildAuthHeaders();
      delete (headers as Record<string, string>)["Content-Type"];

      const res = await fetch(`${endpointBase}/${selectedId}/messages`, {
        method: "POST",
        headers,
        credentials: "include",
        body: formData,
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || "Failed to send message");
      }

      setDraftBody("");
      setFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await Promise.all([fetchMessages(selectedId, true), fetchConversations()]);
    } catch (err: any) {
      setError(err?.message || "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  const handleArchive = async () => {
    if (!selectedId) return;
    try {
      const res = await fetch(`${endpointBase}/${selectedId}/archive`, {
        method: "POST",
        headers: buildAuthHeaders(),
        credentials: "include",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || "Failed to archive conversation");
      }
      await fetchConversations();
    } catch (err: any) {
      setError(err?.message || "Unable to archive conversation");
    }
  };

  const handleDownloadAttachment = async (attachmentId: string) => {
    if (!selectedId) return;
    try {
      const res = await fetch(
        `${endpointBase}/${selectedId}/attachments/${attachmentId}/download`,
        { headers: buildAuthHeaders(), credentials: "include" },
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || "Failed to generate download link");
      }
      const data = await res.json();
      if (data.downloadUrl && typeof window !== "undefined") {
        window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err: any) {
      setError(err?.message || "Unable to download attachment");
    }
  };

  const counterpartLabel = (conv: ConversationItem) =>
    mode === "VENDOR"
      ? conv.buyerOrganization?.name || "Buyer Organization"
      : conv.profile?.name || "Vendor Profile";

  const contextSubtitle = (conv: ConversationItem) => {
    if (conv.contextType === "ORDER" && conv.order) {
      return `Order #${conv.order.orderNumber}`;
    }
    if (conv.contextType === "RFQ" && conv.rfq) {
      return `RFQ #${conv.rfq.rfqNumber}: ${conv.rfq.title}`;
    }
    return "General Inquiry";
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <PageHeader
          title={
            mode === "VENDOR"
              ? "Vendor B2B Messages"
              : "Supplier & Procurement Messages"
          }
          description="Direct B2B threads scoped to vendor profiles, RFQs, and procurement orders."
        />

        {error ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Conversation Sidebar */}
          <aside
            className={`rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-4 ${
              showMobileThread ? "hidden lg:block" : "block"
            }`}
          >
            <div className="border-b border-slate-200 p-4 space-y-3">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search threads, orders, RFQs..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
              />
              <div className="flex flex-wrap gap-2">
                {["ALL", "GENERAL", "RFQ", "ORDER"].map((ctx) => (
                  <button
                    key={ctx}
                    type="button"
                    onClick={() => setContextFilter(ctx)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      contextFilter === ctx
                        ? "bg-indigo-600 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {ctx}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[600px] divide-y divide-slate-100 overflow-y-auto">
              {loadingList ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  Loading conversations...
                </div>
              ) : conversations.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  No B2B conversations found.
                </div>
              ) : (
                conversations.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    data-testid={`conversation-item-${conv.id}`}
                    onClick={() => {
                      setSelectedId(conv.id);
                      setShowMobileThread(true);
                    }}
                    className={`w-full p-4 text-left transition hover:bg-slate-50 ${
                      selectedId === conv.id ? "bg-indigo-50/70" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-slate-900 text-sm">
                        {counterpartLabel(conv)}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {conv.lastMessageAt ? (
                          <span className="text-[11px] text-slate-400">
                            {new Date(conv.lastMessageAt).toLocaleDateString()}
                          </span>
                        ) : null}
                        {conv.unreadCount && conv.unreadCount > 0 ? (
                          <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white">
                            {conv.unreadCount}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                        {conv.contextType}
                      </span>
                      <span className="truncate">{contextSubtitle(conv)}</span>
                    </div>
                    {conv.lastMessage ? (
                      <p className="mt-2 truncate text-xs text-slate-600">
                        {conv.lastMessage.body ||
                          `${conv.lastMessage._count?.attachments ?? 1} attachment(s)`}
                      </p>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </aside>

          {/* Active Thread */}
          <section
            className={`flex h-[680px] flex-col rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-8 ${
              showMobileThread ? "flex" : "hidden lg:flex"
            }`}
          >
            {selectedConversation ? (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setShowMobileThread(false)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 lg:hidden"
                    >
                      Back
                    </button>
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold text-slate-900">
                        {counterpartLabel(selectedConversation)}
                      </h2>
                      <p className="truncate text-xs text-slate-500">
                        {contextSubtitle(selectedConversation)} · Status:{" "}
                        {selectedConversation.status}
                      </p>
                    </div>
                  </div>
                  {selectedConversation.status === "ACTIVE" ? (
                    <button
                      type="button"
                      onClick={handleArchive}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Archive Thread
                    </button>
                  ) : null}
                </div>

                <div className="flex-1 space-y-4 overflow-y-auto p-5">
                  {loadingMessages ? (
                    <div className="text-center text-sm text-slate-500">
                      Loading messages...
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="text-center text-sm text-slate-500">
                      No messages yet. Start the conversation below.
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const senderName =
                        [msg.senderUser?.firstName, msg.senderUser?.lastName]
                          .filter(Boolean)
                          .join(" ") ||
                        msg.senderUser?.email ||
                        "Staff";
                      return (
                        <div
                          key={msg.id}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                        >
                          <div className="flex items-center justify-between text-xs text-slate-500">
                            <span className="font-medium text-slate-800">
                              {senderName}
                            </span>
                            <span>
                              {new Date(msg.createdAt).toLocaleString()}
                            </span>
                          </div>
                          {msg.body ? (
                            <p className="mt-1.5 whitespace-pre-wrap text-sm text-slate-800">
                              {msg.body}
                            </p>
                          ) : null}
                          {msg.attachments && msg.attachments.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {msg.attachments.map((att) => (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => handleDownloadAttachment(att.id)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-indigo-700 hover:bg-indigo-50"
                                >
                                  {att.fileName} (
                                  {Math.max(1, Math.round(att.sizeBytes / 1024))}{" "}
                                  KB)
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>

                <form
                  onSubmit={handleSend}
                  className="border-t border-slate-200 p-4 space-y-3"
                >
                  <textarea
                    rows={3}
                    value={draftBody}
                    onChange={(e) => setDraftBody(e.target.value)}
                    disabled={
                      selectedConversation.status === "ARCHIVED" || sending
                    }
                    placeholder={
                      selectedConversation.status === "ARCHIVED"
                        ? "This conversation is archived."
                        : "Write a message..."
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none disabled:bg-slate-100"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      disabled={
                        selectedConversation.status === "ARCHIVED" || sending
                      }
                      onChange={(e) =>
                        setFiles(
                          Array.from(e.target.files ?? []).slice(0, 5),
                        )
                      }
                      className="text-xs text-slate-600"
                    />
                    <button
                      type="submit"
                      disabled={
                        selectedConversation.status === "ARCHIVED" ||
                        sending ||
                        (!draftBody.trim() && files.length === 0)
                      }
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {sending ? "Sending..." : "Send Message"}
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500">
                Select a conversation to view messages.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
