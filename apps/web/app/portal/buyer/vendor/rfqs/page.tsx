"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";
type Rfq = {
  id: string;
  title: string;
  rfqNumber: string;
  status: string;
  buyerBranch?: { name: string } | null;
  _count?: { quotations: number };
};
export default function BuyerRfqsPage() {
  const [items, setItems] = useState<Rfq[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  useEffect(() => {
    setLoading(true);
    fetch(`${getApiUrl()}/api/v1/buyer/vendor/rfqs?page=${page}`, {
      headers: buildAuthHeaders(),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Unable to load RFQs.");
        setItems(data.items || []);
        setPages(data.pagination?.totalPages || 1);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [page]);
  return (
    <main className="space-y-4 p-4">
      <h1 className="text-2xl font-semibold">RFQs & quotations</h1>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {loading ? (
        <p>Loading RFQs...</p>
      ) : items.length ? (
        items.map((r) => (
          <div key={r.id} className="rounded border bg-white p-4">
            <Link
              href={`/buyer/vendor/rfqs/${r.id}`}
              className="font-semibold text-indigo-700 underline"
            >
              {r.title}
            </Link>
            <p>
              {r.rfqNumber} - {r.status} - {r._count?.quotations ?? 0}{" "}
              quotations
            </p>
            <p>Buyer branch: {r.buyerBranch?.name || 'Organization-wide (legacy)'}</p>
          </div>
        ))
      ) : (
        <p>No RFQs found.</p>
      )}
      <div className="flex gap-4">
        <button
          disabled={page <= 1}
          onClick={() => {
            setError("");
            setPage(page - 1);
          }}
        >
          Previous
        </button>
        <span>
          Page {page} of {pages}
        </span>
        <button
          disabled={page >= pages}
          onClick={() => {
            setError("");
            setPage(page + 1);
          }}
        >
          Next
        </button>
      </div>
    </main>
  );
}
