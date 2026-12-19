"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { getApiUrl } from "@/utils/api";
import { buildAuthHeaders } from "@/utils/auth";

type ImportMode = "STOCK_IN" | "STOCK_UPDATE";

interface PreviewRow {
  rowNumber: number;
  sku: string;
  productName: string;
  category: string;
  unit: string;
  branchId: string;
  branchName: string;
  productId: string | null;
  currentQty: number | null;
  reservedQty: number | null;
  importedQty: number | null;
  resultingQty: number | null;
  delta: number | null;
  reorderLevel: number | null;
  status: "VALID" | "INVALID" | "DUPLICATE" | "UNMATCHED";
  reason: string | null;
}

interface PreviewResult {
  importBatchId: string;
  fileName: string;
  mode: ImportMode;
  branchId: string;
  branchName: string;
  alreadyImported: boolean;
  summary: {
    totalRows: number;
    validCount: number;
    invalidCount: number;
    duplicateCount: number;
    unmatchedCount: number;
  };
  rows: PreviewRow[];
}

interface CommitResult {
  idempotencyKey: string;
  alreadyProcessed: boolean;
  mode: ImportMode;
  summary: {
    imported: number;
    updated: number;
    failed: number;
    skipped: number;
  };
  errors: Array<{ rowNumber: number; sku: string; reason: string }>;
}

interface StockImportModalProps {
  open: boolean;
  branchId: string;
  branchName: string;
  onClose: () => void;
  onImported: () => void;
}

const STATUS_BADGE: Record<PreviewRow["status"], string> = {
  VALID: "bg-emerald-100 text-emerald-800 border-emerald-200",
  INVALID: "bg-red-100 text-red-800 border-red-200",
  DUPLICATE: "bg-amber-100 text-amber-800 border-amber-200",
  UNMATCHED: "bg-slate-100 text-slate-700 border-slate-300",
};

export default function StockImportModal({
  open,
  branchId,
  branchName,
  onClose,
  onImported,
}: StockImportModalProps) {
  const apiBase = getApiUrl();
  const [mode, setMode] = useState<ImportMode>("STOCK_IN");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [commitResult, setCommitResult] = useState<CommitResult | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  const resetState = () => {
    setFile(null);
    setPreview(null);
    setCommitResult(null);
    setConfirmReplace(false);
    setError("");
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const downloadTemplate = async (format: "xlsx" | "csv") => {
    setError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/retail/inventory/${branchId}/import/template?format=${format}`,
        {
          headers: buildAuthHeaders(),
          credentials: "include",
        },
      );
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.message || "Failed to download template");
      }
      const blob = await res.blob();
      const cd = res.headers.get("content-disposition") || "";
      const match = cd.match(/filename="([^"]+)"/);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = match?.[1] || `stock-import-template.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.message || "Unable to download template");
    }
  };

  const downloadErrorReport = async (
    errors: Array<{ rowNumber: number; sku: string; reason: string }>,
  ) => {
    if (!errors.length) return;
    setError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/retail/inventory/${branchId}/import/error-report`,
        {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({ errors }),
        },
      );
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.message || "Failed to generate error report");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `stock-import-errors-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.message || "Unable to download error report");
    }
  };

  const handlePreview = async () => {
    if (!file) {
      setError("Please select an .xlsx or .csv file first.");
      return;
    }
    setBusy(true);
    setError("");
    setPreview(null);
    setCommitResult(null);
    setConfirmReplace(false);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("mode", mode);
      const res = await fetch(
        `${apiBase}/api/v1/retail/inventory/${branchId}/import/preview`,
        {
          method: "POST",
          headers: buildAuthHeaders(),
          credentials: "include",
          body: form,
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Failed to validate uploaded file");
      }
      setPreview(data);
    } catch (err: any) {
      setError(err?.message || "Unable to preview import file");
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!preview) return;
    if (preview.mode === "STOCK_UPDATE" && !confirmReplace) {
      setError(
        "Please confirm that you want to replace existing on-hand stock quantities.",
      );
      return;
    }
    const validRows = preview.rows.filter((r) => r.status === "VALID");
    if (validRows.length === 0) {
      setError("No valid rows are available to import.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `${apiBase}/api/v1/retail/inventory/${branchId}/import/commit`,
        {
          method: "POST",
          headers: buildAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({
            mode: preview.mode,
            idempotencyKey: preview.importBatchId,
            confirmReplace: preview.mode === "STOCK_UPDATE" ? confirmReplace : undefined,
            rows: validRows.map((r) => ({
              rowNumber: r.rowNumber,
              sku: r.sku,
              quantity: r.importedQty,
              unit: r.unit,
              reorderLevel: r.reorderLevel,
              branchId: r.branchId,
            })),
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Failed to process stock import");
      }
      const previewFailures = preview.rows
        .filter((r) => r.status !== "VALID")
        .map((r) => ({
          rowNumber: r.rowNumber,
          sku: r.sku,
          reason: r.reason || r.status,
        }));
      setCommitResult({
        ...data,
        summary: {
          imported: data.summary?.imported ?? 0,
          updated: data.summary?.updated ?? 0,
          failed: (data.summary?.failed ?? 0) + previewFailures.length,
          skipped: data.summary?.skipped ?? 0,
        },
        errors: [...previewFailures, ...(data.errors || [])],
      });
      onImported();
    } catch (err: any) {
      setError(err?.message || "Unable to complete stock import");
    } finally {
      setBusy(false);
    }
  };

  const previewErrors = (preview?.rows || [])
    .filter((r) => r.status !== "VALID")
    .map((r) => ({
      rowNumber: r.rowNumber,
      sku: r.sku,
      reason: r.reason || r.status,
    }));

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Import Stock"
    >
      <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
              <FileSpreadsheet size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Import Stock</h3>
              <p className="text-xs text-slate-500">
                Branch: {branchName || "Selected Branch"} · Supports .xlsx and .csv
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Close import modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {!commitResult ? (
            <>
              {/* Step 1: Template & Mode */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    1. Download Template
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Products are matched by SKU only. Unknown products are rejected.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void downloadTemplate("xlsx")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Download size={14} /> Excel (.xlsx)
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadTemplate("csv")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Download size={14} /> CSV (.csv)
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    2. Import Mode
                  </p>
                  <div className="mt-2 space-y-2">
                    <label className="flex cursor-pointer items-start gap-2 text-xs">
                      <input
                        type="radio"
                        name="importMode"
                        checked={mode === "STOCK_IN"}
                        onChange={() => {
                          setMode("STOCK_IN");
                          setPreview(null);
                        }}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="text-slate-900">Stock In (Default)</strong> — Add imported quantity to existing on-hand stock.
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-2 text-xs">
                      <input
                        type="radio"
                        name="importMode"
                        checked={mode === "STOCK_UPDATE"}
                        onChange={() => {
                          setMode("STOCK_UPDATE");
                          setPreview(null);
                        }}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="text-slate-900">Stock Update</strong> — Replace existing on-hand stock with imported quantity (requires confirmation).
                      </span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Step 2: File Upload */}
              <div className="rounded-xl border-2 border-dashed border-slate-300 bg-white p-5 text-center">
                <Upload size={22} className="mx-auto text-indigo-600" />
                <p className="mt-2 text-sm font-medium text-slate-800">
                  {file ? file.name : "Choose an Excel (.xlsx) or CSV (.csv) file"}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Maximum 5 MB · Up to 5,000 rows
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <label className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    Select File
                    <input
                      type="file"
                      accept=".xlsx,.csv"
                      className="hidden"
                      onChange={(e) => {
                        const selected = e.target.files?.[0] || null;
                        setFile(selected);
                        setPreview(null);
                        setError("");
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={!file || busy}
                    onClick={() => void handlePreview()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {busy ? <Loader2 size={14} className="animate-spin" /> : null}
                    Validate &amp; Preview
                  </button>
                </div>
              </div>

              {/* Step 3: Preview Table */}
              {preview ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-900">
                    <span>
                      Mode:{" "}
                      <strong>
                        {preview.mode === "STOCK_IN"
                          ? "STOCK IN (Adds to existing quantity)"
                          : "STOCK UPDATE (Replaces existing quantity)"}
                      </strong>
                    </span>
                    <div className="flex flex-wrap gap-3 font-semibold">
                      <span className="text-emerald-700">Valid: {preview.summary.validCount}</span>
                      <span className="text-red-700">Invalid: {preview.summary.invalidCount}</span>
                      <span className="text-amber-700">Duplicates: {preview.summary.duplicateCount}</span>
                      <span className="text-slate-600">Unmatched: {preview.summary.unmatchedCount}</span>
                    </div>
                  </div>

                  {preview.alreadyImported ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
                      This exact file and import mode has already been processed. Confirming again will not duplicate stock changes.
                    </div>
                  ) : null}

                  <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                      <thead className="sticky top-0 bg-slate-50 font-semibold uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Row</th>
                          <th className="px-3 py-2">SKU</th>
                          <th className="px-3 py-2">Product</th>
                          <th className="px-3 py-2">Current</th>
                          <th className="px-3 py-2">Reserved</th>
                          <th className="px-3 py-2">Import</th>
                          <th className="px-3 py-2">Result</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {preview.rows.map((row) => (
                          <tr key={`${row.rowNumber}-${row.sku}`}>
                            <td className="px-3 py-2 text-slate-500">{row.rowNumber}</td>
                            <td className="px-3 py-2 font-mono text-slate-800">{row.sku || "—"}</td>
                            <td className="px-3 py-2 text-slate-700">{row.productName || "—"}</td>
                            <td className="px-3 py-2 text-slate-600">{row.currentQty ?? "—"}</td>
                            <td className="px-3 py-2 text-slate-600">{row.reservedQty ?? "—"}</td>
                            <td className="px-3 py-2 font-semibold text-slate-900">{row.importedQty ?? "—"}</td>
                            <td className="px-3 py-2 font-semibold text-indigo-700">{row.resultingQty ?? "—"}</td>
                            <td className="px-3 py-2">
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[row.status]}`}
                              >
                                {row.status}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-600">{row.reason || "OK"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {previewErrors.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void downloadErrorReport(previewErrors)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Download size={14} /> Download Error Report ({previewErrors.length})
                    </button>
                  ) : null}

                  {preview.mode === "STOCK_UPDATE" && preview.summary.validCount > 0 ? (
                    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                      <input
                        type="checkbox"
                        checked={confirmReplace}
                        onChange={(e) => setConfirmReplace(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        I confirm that <strong>Stock Update</strong> will{" "}
                        <strong>replace existing on-hand quantities</strong> for{" "}
                        {preview.summary.validCount} valid product row(s) and record adjustment movements.
                      </span>
                    </label>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            /* Final Result Summary */
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-700" />
                <div>
                  <p className="text-sm font-bold text-emerald-900">
                    {commitResult.alreadyProcessed
                      ? "Import Already Processed (No Duplicate Changes Made)"
                      : "Stock Import Complete"}
                  </p>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    Mode: {commitResult.mode === "STOCK_IN" ? "Stock In" : "Stock Update"} · Reference: {commitResult.idempotencyKey}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                  <p className="text-2xl font-bold text-emerald-700">{commitResult.summary.imported}</p>
                  <p className="text-xs text-slate-600">Imported</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                  <p className="text-2xl font-bold text-indigo-700">{commitResult.summary.updated}</p>
                  <p className="text-xs text-slate-600">Updated</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                  <p className="text-2xl font-bold text-red-700">{commitResult.summary.failed}</p>
                  <p className="text-xs text-slate-600">Failed</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                  <p className="text-2xl font-bold text-amber-700">{commitResult.summary.skipped}</p>
                  <p className="text-xs text-slate-600">Skipped</p>
                </div>
              </div>

              {commitResult.errors.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void downloadErrorReport(commitResult.errors)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download size={14} /> Download Error Report ({commitResult.errors.length})
                </button>
              ) : null}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
          {!commitResult ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              {preview && preview.summary.validCount > 0 ? (
                <button
                  type="button"
                  disabled={busy || (preview.mode === "STOCK_UPDATE" && !confirmReplace)}
                  onClick={() => void handleCommit()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : null}
                  {preview.mode === "STOCK_IN"
                    ? `Confirm Stock In (${preview.summary.validCount} rows)`
                    : `Confirm Stock Update (${preview.summary.validCount} rows)`}
                </button>
              ) : null}
            </>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
