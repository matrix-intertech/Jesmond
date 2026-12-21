"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";
import ChatWithVendorButton from "@/components/buyer/ChatWithVendorButton";
type Quote = {
  id: string;
  recipientId?: string;
  vendorAccountId?: string;
  quoteNumber: string;
  status: string;
  version: number;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  validUntil: string;
  vendorNotes?: string;
  profile?: { name: string };
  vendorAccount?: { organization?: { name: string } };
  items: {
    id: string;
    itemName: string;
    quantity: number;
    unitOfMeasure: string;
    unitPriceMinor: number;
    lineTotalMinor: number;
    notes?: string;
  }[];
};
type Rfq = {
  title: string;
  rfqNumber: string;
  status: string;
  description?: string;
  buyerBranch?: { name: string } | null;
};
const money = (amount: number, currency: string) =>
  currency === "AUD"
    ? `AUD ${(amount / 100).toFixed(2)}`
    : `${currency} ${amount} minor units (unsupported currency)`;
export default function BuyerRfqPage() {
  const { rfqId, quotationId } = useParams<{
    rfqId: string;
    quotationId?: string;
  }>();
  const [rfq, setRfq] = useState<Rfq | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [selected, setSelected] = useState<Quote | null>(null);
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [assignBranchId, setAssignBranchId] = useState("");
  const base = `${getApiUrl()}/api/v1/buyer/vendor/rfqs/${rfqId}`;
  const openQuotationPdf = async (
    id: string,
    quoteNumber: string,
    disposition: "inline" | "attachment",
  ) => {
    setError("");
    try {
      const res = await fetch(
        `${base}/quotations/${id}/pdf?disposition=${disposition}`,
        { headers: buildAuthHeaders(), credentials: "include" },
      );
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.message || "Unable to load quotation PDF.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (disposition === "inline") {
        window.open(url, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = `${quoteNumber || "quotation"}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load quotation PDF.");
    }
  };
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [a, b, meRes, branchesRes] = await Promise.all([
        fetch(base, { headers: buildAuthHeaders(), credentials: "include" }),
        fetch(`${base}/quotations`, { headers: buildAuthHeaders(), credentials: "include" }),
        fetch(`${getApiUrl()}/api/v1/buyer/me`, { headers: buildAuthHeaders(), credentials: "include" }).catch((): Response | null => null),
        fetch(`${getApiUrl()}/api/v1/buyer/vendor/rfqs/buyer-branches`, { headers: buildAuthHeaders(), credentials: "include" }).catch((): Response | null => null),
      ]);
      const [r, q] = await Promise.all([a.json(), b.json()]);
      if (!a.ok || !b.ok)
        throw new Error(
          r.message || q.message || "Unable to load RFQ and quotations.",
        );
      setRfq(r);
      setQuotes(q);
      if (meRes?.ok) {
        const me = await meRes.json().catch((): null => null);
        const perms: string[] = Array.isArray(me?.user?.permissions) ? me.user.permissions : [];
        setIsAdmin(me?.user?.orgRole === "ADMIN" || perms.includes("*"));
      }
      if (branchesRes?.ok) {
        const br = await branchesRes.json().catch((): { id: string; name: string }[] => []);
        if (Array.isArray(br)) {
          setBranches(br);
          setAssignBranchId((prev) => prev || br[0]?.id || "");
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load RFQ.");
    } finally {
      setLoading(false);
    }
  }, [base]);
  const view = useCallback(
    async (id: string) => {
      setError("");
      try {
        const res = await fetch(`${base}/quotations/${id}`, {
          headers: buildAuthHeaders(),
        });
        const data = await res.json();
        if (!res.ok)
          throw new Error(data.message || "Unable to load quotation.");
        setSelected(data);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Unable to load quotation.");
      }
    },
    [base],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (quotationId) void view(quotationId);
  }, [quotationId, view]);
  async function act(action: "reject" | "accept-and-create-order") {
    if (!selected) return;
    if (action === "reject" && !reason.trim()) {
      setError("Enter a reason for rejecting this quotation.");
      return;
    }
    if (
      action === "accept-and-create-order" &&
      !window.confirm("Accept this quotation and create a procurement order?")
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`${base}/quotations/${selected.id}/${action}`, {
        method: "POST",
        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(
          action === "reject"
            ? { reason: reason.trim() }
            : { buyerNotes: notes.trim() || undefined },
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Quotation action failed.");
      setNotice(
        action === "reject"
          ? "Quotation rejected."
          : `Quotation accepted and order created${data.order?.orderNumber ? `: ${data.order.orderNumber}` : "."}`,
      );
      setSelected(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Quotation action failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="space-y-5 p-4">
      <Link
        href="/buyer/vendor/rfqs"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-purple-300 transition-colors hover:text-amber-300"
      >
        <span>&larr; Back to RFQs &amp; Quotations</span>
      </Link>
      {loading && <p>Loading RFQ...</p>}
      {error && (
        <p role="alert" className="rounded bg-red-50 p-3 text-red-700">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded bg-green-50 p-3 text-green-800">
          {notice}
        </p>
      )}
      {rfq && (
        <header>
          <h1 className="text-2xl font-semibold">{rfq.title}</h1>
          <p>
            {rfq.rfqNumber} - {rfq.status}
          </p>
          <p>{rfq.description}</p>
          <p>Buyer branch: {rfq.buyerBranch?.name || 'Organization-wide (legacy)'}</p>
          {isAdmin &&
            !rfq.buyerBranch &&
            ["DRAFT", "OPEN", "QUOTED"].includes(rfq.status) &&
            branches.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select
                  aria-label="Assign buyer branch"
                  value={assignBranchId}
                  onChange={(e) => setAssignBranchId(e.target.value)}
                  className="rounded border px-2 py-1 text-sm"
                >
                  {branches.map((br) => (
                    <option key={br.id} value={br.id}>
                      {br.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy || !assignBranchId}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    setNotice("");
                    try {
                      const res = await fetch(`${base}/buyer-branch`, {
                        method: "PATCH",
                        headers: buildAuthHeaders({ "Content-Type": "application/json" }),
                        credentials: "include",
                        body: JSON.stringify({ buyerBranchId: assignBranchId }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data.message || "Failed to assign buyer branch.");
                      setNotice("Buyer branch assigned.");
                      await load();
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Failed to assign buyer branch.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="rounded bg-indigo-600 px-3 py-1 text-sm text-white disabled:opacity-50"
                >
                  Assign Buyer Branch
                </button>
              </div>
            )}
        </header>
      )}
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Received quotations</h2>
        {!loading && !quotes.length && <p>No quotations received yet.</p>}
        {quotes.map((q) => (
          <div key={q.id} className="rounded border bg-white p-4">
            <p className="font-semibold">
              {q.quoteNumber} - v{q.version} - {q.status}
            </p>
            <p>
              {q.profile?.name || q.vendorAccount?.organization?.name} -{" "}
              {money(q.totalMinor, q.currency)}
            </p>
            <div className="mt-2 flex flex-wrap gap-3">
              <button
                onClick={() => void view(q.id)}
                className="text-indigo-700 underline"
              >
                Review quotation
              </button>
              <button
                type="button"
                onClick={() => void openQuotationPdf(q.id, q.quoteNumber, "inline")}
                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                View PDF
              </button>
              <button
                type="button"
                onClick={() => void openQuotationPdf(q.id, q.quoteNumber, "attachment")}
                className="rounded border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
              >
                Download PDF
              </button>
              {(q.recipientId || q.vendorAccountId) && (
                <ChatWithVendorButton
                  payload={{
                    contextType: "RFQ",
                    rfqId,
                    ...(q.recipientId ? { rfqRecipientId: q.recipientId } : {}),
                    ...(q.vendorAccountId ? { vendorAccountId: q.vendorAccountId } : {}),
                  }}
                  className="rounded-lg px-2.5 py-1 text-xs"
                  testId={`chat-vendor-rfq-quote-${q.id}`}
                />
              )}
            </div>
          </div>
        ))}
      </section>
      {selected && (
        <section className="space-y-3 rounded border bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">
              {selected.quoteNumber} - {selected.status}
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  void openQuotationPdf(selected.id, selected.quoteNumber, "inline")
                }
                className="rounded border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                View PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  void openQuotationPdf(
                    selected.id,
                    selected.quoteNumber,
                    "attachment",
                  )
                }
                className="rounded border border-indigo-300 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
              >
                Download PDF
              </button>
              {(selected.recipientId || selected.vendorAccountId) && (
                <ChatWithVendorButton
                  payload={{
                    contextType: "RFQ",
                    rfqId,
                    ...(selected.recipientId ? { rfqRecipientId: selected.recipientId } : {}),
                    ...(selected.vendorAccountId ? { vendorAccountId: selected.vendorAccountId } : {}),
                  }}
                  className="rounded-lg px-3 py-1 text-xs"
                  testId="chat-vendor-rfq-selected"
                />
              )}
            </div>
          </div>
          <p>
            Vendor: {selected.profile?.name}{" "}
            {selected.vendorAccount?.organization?.name &&
              `(${selected.vendorAccount.organization.name})`}
          </p>
          <p>Valid until: {new Date(selected.validUntil).toLocaleString()}</p>
          <p>Notes: {selected.vendorNotes || "None"}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Quantity</th>
                  <th>Unit price</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {selected.items.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {i.itemName}
                      {i.notes && <p>{i.notes}</p>}
                    </td>
                    <td>
                      {i.quantity} {i.unitOfMeasure}
                    </td>
                    <td>{money(i.unitPriceMinor, selected.currency)}</td>
                    <td>{money(i.lineTotalMinor, selected.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Subtotal: {money(selected.subtotalMinor, selected.currency)} - Tax:{" "}
            {money(selected.taxMinor, selected.currency)} -{" "}
            <strong>
              Total: {money(selected.totalMinor, selected.currency)}
            </strong>
          </p>
          {["SUBMITTED", "VIEWED"].includes(selected.status) &&
            selected.currency === "AUD" && (
              <div className="space-y-3">
                <label className="block">
                  Buyer notes{" "}
                  <textarea
                    value={notes}
                    maxLength={2000}
                    onChange={(e) => setNotes(e.target.value)}
                    className="block w-full rounded border p-2"
                  />
                </label>
                <button
                  disabled={busy}
                  onClick={() => void act("accept-and-create-order")}
                  className="rounded bg-indigo-700 px-4 py-2 text-white"
                >
                  Accept quotation and create order
                </button>
                <label className="block">
                  Rejection reason{" "}
                  <textarea
                    value={reason}
                    maxLength={1000}
                    onChange={(e) => setReason(e.target.value)}
                    className="block w-full rounded border p-2"
                  />
                </label>
                <button
                  disabled={busy}
                  onClick={() => void act("reject")}
                  className="rounded border border-red-600 px-4 py-2 text-red-700"
                >
                  Reject quotation
                </button>
              </div>
            )}
        </section>
      )}
    </main>
  );
}
