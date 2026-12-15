"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import VendorPortalGuard from "@/components/vendor/VendorPortalGuard";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

type Item = {
  id: string;
  title: string;
  description?: string;
  specifications?: string;
  quantity: number;
  unitOfMeasure: string;
  referenceOfferingId?: string | null;
};
type Invitation = {
  id: string;
  status: string;
  profile?: { name: string };
  location?: { name: string };
  rfq: {
    id: string;
    title: string;
    rfqNumber: string;
    status: string;
    currency: string;
    description?: string;
    deliveryNotes?: string;
    expiresAt?: string;
    items: Item[];
    attachments: { id: string; fileName: string }[];
  };
};
const inputClass = "rounded border border-slate-300 px-3 py-2";
function minor(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, cents = ""] = value.split(".");
  const amount = Number(whole) * 100 + Number(cents.padEnd(2, "0"));
  return Number.isSafeInteger(amount) && amount <= 2147483647 ? amount : null;
}

export default function VendorRfqDetailPage() {
  return (
    <Suspense fallback={<p>Loading RFQ...</p>}>
      <RecipientRoute />
    </Suspense>
  );
}
function RecipientRoute() {
  const recipientId = useSearchParams().get("recipientId") || "";
  return <VendorRfqDetail key={recipientId} recipientId={recipientId} />;
}
function VendorRfqDetail({ recipientId }: { recipientId: string }) {
  const { rfqId } = useParams<{ rfqId: string }>();
  const [choices, setChoices] = useState<Invitation[]>([]);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [customItems, setCustomItems] = useState<Record<string, boolean>>({});
  const [validUntil, setValidUntil] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const base = getApiUrl();
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (!recipientId) {
        let page = 1;
        let totalPages = 1;
        const found: Invitation[] = [];
        do {
          const res = await fetch(
            `${base}/api/v1/vendor/rfqs?limit=100&page=${page}`,
            { headers: buildAuthHeaders() },
          );
          if (!res.ok) throw new Error("Could not load invitations.");
          const data = await res.json();
          found.push(
            ...(data.items || []).filter((i: Invitation) => i.rfq.id === rfqId),
          );
          totalPages = data.pagination?.totalPages || 1;
          page++;
        } while (page <= totalPages);
        setChoices(found);
        return;
      }
      const res = await fetch(
        `${base}/api/v1/vendor/rfqs/${rfqId}?recipientId=${encodeURIComponent(recipientId)}`,
        { headers: buildAuthHeaders() },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(data.message || "Could not load RFQ details.");
      setInvitation(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load RFQ.");
    } finally {
      setLoading(false);
    }
  }, [base, recipientId, rfqId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function action(name: "accept" | "decline") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `${base}/api/v1/vendor/rfqs/invitations/${recipientId}/${name}`,
        {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(
            name === "decline" ? { reason: "Declined by vendor" } : {},
          ),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Invitation action failed.");
      await load();
      setNotice(
        name === "accept"
          ? "Invitation accepted. You can now prepare a quotation."
          : "Invitation declined.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invitation action failed.");
    } finally {
      setBusy(false);
    }
  }
  async function download(id: string) {
    try {
      const res = await fetch(
        `${base}/api/v1/vendor/rfqs/${rfqId}/attachments/${id}/download?recipientId=${encodeURIComponent(recipientId)}`,
        { headers: buildAuthHeaders() },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Download failed.");
      window.location.assign(data.downloadUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Download failed.");
    }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!invitation || invitation.id !== recipientId) return;
    setError("");
    setNotice("");
    const items = invitation.rfq.items.filter(
      (i) => (prices[i.id] || "").trim() !== "",
    );
    if (invitation.rfq.currency !== "AUD") {
      setError("Only AUD quotations are supported.");
      return;
    }
    if (!items.length) {
      setError("Enter a price for at least one item.");
      return;
    }
    if (
      !validUntil ||
      !Number.isFinite(new Date(validUntil).getTime()) ||
      new Date(validUntil).getTime() <= Date.now()
    ) {
      setError("Choose a future validity date and time.");
      return;
    }
    let total = 0;
    for (const item of items) {
      const amount = minor(prices[item.id]);
      if (
        amount === null ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        amount * item.quantity > 2147483647
      ) {
        setError(`Enter a valid price for ${item.title}.`);
        return;
      }
      total += amount * item.quantity;
    }
    if (total > 2147483647) {
      setError("Quotation total is too large.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(
        `${base}/api/v1/vendor/rfqs/invitations/${recipientId}/quotations`,
        {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            validUntil: new Date(validUntil).toISOString(),
            vendorNotes: notes.trim() || undefined,
            items: items.map((i) => ({
              rfqItemId: i.id,
              isCustomItem: !i.referenceOfferingId || !!customItems[i.id],
              ...(i.referenceOfferingId && !customItems[i.id]
                ? { offeringId: i.referenceOfferingId }
                : {}),
              itemName: i.title,
              unitOfMeasure: i.unitOfMeasure,
              quantity: i.quantity,
              unitPriceMinor: minor(prices[i.id]),
            })),
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(
          Array.isArray(data.message)
            ? data.message.join(", ")
            : data.message || "Quotation submission failed.",
        );
      setNotice(
        `Quotation ${data.quoteNumber} submitted. The buyer can now review it.`,
      );
      await load();
      setPrices({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Quotation submission failed.");
    } finally {
      setBusy(false);
    }
  }
  const total =
    invitation?.rfq.items.reduce((sum, i) => {
      const n = minor(prices[i.id] || "");
      return sum + (n === null ? 0 : n * i.quantity);
    }, 0) || 0;
  return (
    <VendorPortalGuard>
      <main className="space-y-5 p-4">
        <Link href="/vendor/rfqs" className="text-indigo-700 underline">
          Back to RFQs & quotations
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
        {!loading && !recipientId && (
          <section>
            <h1 className="text-xl font-semibold">Choose an invitation</h1>
            <p>Select the vendor profile for this RFQ.</p>
            {choices.length ? (
              choices.map((c) => (
                <p key={c.id}>
                  <Link
                    className="text-indigo-700 underline"
                    href={`/vendor/rfqs/${rfqId}?recipientId=${encodeURIComponent(c.id)}`}
                  >
                    {c.profile?.name || "Vendor profile"}{" "}
                    {c.location?.name ? `- ${c.location.name}` : ""} ({c.status}
                    )
                  </Link>
                </p>
              ))
            ) : (
              <p>No accessible invitations found.</p>
            )}
          </section>
        )}
        {invitation && (
          <>
            <section className="space-y-2 rounded border bg-white p-5">
              <h1 className="text-2xl font-semibold">{invitation.rfq.title}</h1>
              <p>
                {invitation.rfq.rfqNumber} - {invitation.profile?.name}{" "}
                {invitation.location?.name && `- ${invitation.location.name}`} -{" "}
                {invitation.status}
              </p>
              <p>{invitation.rfq.description}</p>
              <p>{invitation.rfq.deliveryNotes}</p>
              <p>
                RFQ status: {invitation.rfq.status}
                {invitation.rfq.expiresAt &&
                  ` - Expires ${new Date(invitation.rfq.expiresAt).toLocaleString()}`}
              </p>
              {["INVITED", "VIEWED"].includes(invitation.status) && (
                <div className="flex gap-2">
                  <button
                    disabled={busy}
                    onClick={() => void action("accept")}
                    className="rounded bg-indigo-700 px-3 py-2 text-white"
                  >
                    Accept to quote
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void action("decline")}
                    className={inputClass}
                  >
                    Decline
                  </button>
                </div>
              )}
              <h2 className="font-semibold">Attachments</h2>
              {invitation.rfq.attachments.length ? (
                invitation.rfq.attachments.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => void download(a.id)}
                    className="mr-3 text-indigo-700 underline"
                  >
                    {a.fileName}
                  </button>
                ))
              ) : (
                <p>None</p>
              )}
            </section>
            <form
              onSubmit={submit}
              className="space-y-4 rounded border bg-white p-5"
            >
              <h2 className="text-lg font-semibold">Requested items</h2>
              {invitation.rfq.currency !== "AUD" && (
                <p role="alert">Only AUD quotations are supported.</p>
              )}
              <p>
                Leave a price blank to omit an item. Prices are in{" "}
                {invitation.rfq.currency}; tax is not included.
              </p>
              {invitation.rfq.items.map((i) => {
                const amount = minor(prices[i.id] || "");
                return (
                  <div
                    key={i.id}
                    className="grid gap-2 border-t py-3 sm:grid-cols-2"
                  >
                    <div>
                      <strong>{i.title}</strong>
                      <p>
                        {i.description} {i.specifications}
                      </p>
                      <p>
                        Quantity: {i.quantity} {i.unitOfMeasure}
                      </p>
                      {i.referenceOfferingId && (
                        <label>
                          <input
                            type="checkbox"
                            checked={!!customItems[i.id]}
                            onChange={(e) =>
                              setCustomItems({
                                ...customItems,
                                [i.id]: e.target.checked,
                              })
                            }
                          />{" "}
                          Quote as a custom item (select if the requested
                          catalogue item is not in this profile)
                        </label>
                      )}
                    </div>
                    <div>
                      <label className="block">
                        Unit price{" "}
                        <input
                          aria-label={`Unit price for ${i.title}`}
                          inputMode="decimal"
                          className={inputClass}
                          value={prices[i.id] || ""}
                          onChange={(e) =>
                            setPrices({ ...prices, [i.id]: e.target.value })
                          }
                          disabled={
                            !(
                              ["ACCEPTED_TO_QUOTE", "QUOTED"].includes(
                                invitation.status,
                              ) &&
                              ["OPEN", "QUOTED"].includes(
                                invitation.rfq.status,
                              ) &&
                              invitation.rfq.currency === "AUD"
                            ) || busy
                          }
                        />
                      </label>
                      <p>
                        Line total: {invitation.rfq.currency}{" "}
                        {amount === null
                          ? "-"
                          : ((amount * i.quantity) / 100).toFixed(2)}
                      </p>
                    </div>
                  </div>
                );
              })}
              {["ACCEPTED_TO_QUOTE", "QUOTED"].includes(invitation.status) &&
                ["OPEN", "QUOTED"].includes(invitation.rfq.status) &&
                invitation.rfq.currency === "AUD" && (
                  <>
                    <p className="font-semibold">
                      Total: {invitation.rfq.currency}{" "}
                      {(total / 100).toFixed(2)}
                    </p>
                    <label className="block">
                      Valid until{" "}
                      <input
                        required
                        type="datetime-local"
                        value={validUntil}
                        onChange={(e) => setValidUntil(e.target.value)}
                        className={inputClass}
                      />
                    </label>
                    <label className="block">
                      Quotation notes{" "}
                      <textarea
                        maxLength={2000}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className={`${inputClass} block w-full`}
                      />
                    </label>
                    <button
                      disabled={busy}
                      className="rounded bg-indigo-700 px-4 py-2 text-white"
                    >
                      {busy
                        ? "Submitting..."
                        : invitation.status === "QUOTED"
                          ? "Submit revised quotation"
                          : "Submit quotation"}
                    </button>
                  </>
                )}
            </form>
          </>
        )}
      </main>
    </VendorPortalGuard>
  );
}
