"use client";

import { useEffect, useState, useCallback } from "react";
import { getAccessToken, hasBrowserAuth } from "@/utils/auth";
import {
  getCredentialsRequirements,
  verifyAbn,
  requestAbnExemption,
  saveCredentialDraft,
  uploadCredentialDocument,
  getDocumentSignedUrl,
  submitCredentials,
  RequirementsResponseDto,
  CredentialRequirementDto,
} from "@/services/credentials.service";
import { cleanAbn, formatAbn, validateAbnChecksum } from "@/utils/abn";
import { deriveVerificationDisplayState } from "@/utils/verification-state";
import {
  Shield,
  ShieldCheck,
  ShieldAlert,
  CheckCircle,
  AlertTriangle,
  UploadCloud,
  FileText,
  ExternalLink,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Lock,
  Building,
  HelpCircle,
  Eye,
} from "lucide-react";

export default function BusinessVerificationPage() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<RequirementsResponseDto | null>(null);
  const [currentStep, setCurrentStep] = useState(1);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Step 1: ABN state
  const [abnInput, setAbnInput] = useState("");
  const [abnVerifying, setAbnVerifying] = useState(false);
  const [abnResult, setAbnResult] = useState<{
    verified: boolean;
    entityName?: string;
    status?: string;
    gstRegistered?: boolean;
  } | null>(null);
  const [showExemptionForm, setShowExemptionForm] = useState(false);
  const [exemptionReason, setExemptionReason] = useState("");
  const [submittingExemption, setSubmittingExemption] = useState(false);
  const [showUpdateAbnForm, setShowUpdateAbnForm] = useState(false);
  const [updateAbnInput, setUpdateAbnInput] = useState("");
  const [updateAbnPending, setUpdateAbnPending] = useState(false);
  const [updateAbnError, setUpdateAbnError] = useState<string | null>(null);
  const [updateAbnSuccess, setUpdateAbnSuccess] = useState<string | null>(null);

  // Step 3: Licences state (keyed by credentialCode)
  const [licenceForms, setLicenceForms] = useState<
    Record<
      string,
      { licenceNumber: string; licenceName: string; expiresAt: string }
    >
  >({});

  // Step 4: Document upload state
  const [uploadingDoc, setUploadingDoc] = useState<string | null>(null);

  const loadRequirements = useCallback(async () => {
    const token = getAccessToken();
    if (!hasBrowserAuth()) return;

    try {
      setLoading(true);
      setErrorMsg(null);
      const res = await getCredentialsRequirements(token);
      setData(res);

      if (res.abn) {
        setAbnInput(formatAbn(res.abn));
        setAbnResult({
          verified: res.abnStatus === "VERIFIED",
        });
      } else {
        setAbnInput("");
        setAbnResult(null);
      }

      // Initialize licence form inputs from current credentials
      const initialForms: Record<string, any> = {};
      res.requirements.forEach((req) => {
        initialForms[req.credentialCode] = {
          licenceNumber: req.currentCredential?.licenceNumber || "",
          licenceName: req.currentCredential?.licenceName || "",
          expiresAt: req.currentCredential?.expiresAt
            ? req.currentCredential.expiresAt.split("T")[0]
            : "",
        };
      });
      setLicenceForms(initialForms);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to load credential requirements");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRequirements();
  }, [loadRequirements]);

  // ABN Verification Handler
  const handleVerifyAbn = async () => {
    if (data) {
      const currentState = deriveVerificationDisplayState(data);
      if (
        currentState.isBusinessVerified ||
        currentState.isAbnVerified ||
        currentState.isAbnExemptApproved
      ) {
        return;
      }
    }

    const clean = cleanAbn(abnInput);
    if (!validateAbnChecksum(clean)) {
      setErrorMsg("Invalid Australian Business Number (Modulus 89 checksum failed).");
      return;
    }

    const token = getAccessToken();
    if (!hasBrowserAuth()) return;

    try {
      setAbnVerifying(true);
      setErrorMsg(null);
      const res = await verifyAbn(token, clean);
      setAbnResult({
        verified: Boolean(res.verified),
        entityName: res.entityName,
        status: res.status,
        gstRegistered: res.gstRegistered,
      });
      setSuccessMsg(
        res.verified
          ? `ABN successfully verified for ${res.entityName}!`
          : "ABN recorded and submitted for compliance verification.",
      );
      // Reload requirements to update overall ABN status
      await loadRequirements();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to verify ABN with ABR registry");
    } finally {
      setAbnVerifying(false);
    }
  };

  // ABN Exemption-to-Actual-ABN Update Handler
  const handleUpdateAbn = async () => {
    if (!data) return;
    const currentState = deriveVerificationDisplayState(data);
    if (!currentState.isAbnExemptApproved) return;

    const clean = cleanAbn(updateAbnInput);
    if (!validateAbnChecksum(clean)) {
      setUpdateAbnError(
        "Invalid Australian Business Number (Modulus 89 checksum failed).",
      );
      setUpdateAbnSuccess(null);
      return;
    }

    const token = getAccessToken();
    if (!hasBrowserAuth()) return;

    try {
      setAbnVerifying(true);
      setUpdateAbnError(null);
      setUpdateAbnSuccess(null);
      const res = await verifyAbn(token, clean);
      if (res.verified) {
        setUpdateAbnPending(false);
        setUpdateAbnSuccess(
          `ABN successfully verified${res.entityName ? ` for ${res.entityName}` : ""}.`,
        );
        setShowUpdateAbnForm(false);
        setUpdateAbnInput("");
        await loadRequirements();
      } else {
        setUpdateAbnPending(true);
        setUpdateAbnSuccess(
          "Your ABN has been submitted for administrator verification.",
        );
        await loadRequirements();
      }
    } catch (e: any) {
      setUpdateAbnError(
        e.message ||
          "Failed to verify ABN. Your approved ABN exemption remains unchanged.",
      );
    } finally {
      setAbnVerifying(false);
    }
  };

  // ABN Exemption Request Handler
  const handleRequestExemption = async () => {
    if (!exemptionReason.trim()) {
      setErrorMsg("Please provide a legitimate reason for ABN exemption.");
      return;
    }

    const token = getAccessToken();
    if (!hasBrowserAuth()) return;

    try {
      setSubmittingExemption(true);
      setErrorMsg(null);
      await requestAbnExemption(token, exemptionReason.trim());
      setSuccessMsg("ABN exemption request submitted for compliance review.");
      setShowExemptionForm(false);
      await loadRequirements();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to submit exemption request");
    } finally {
      setSubmittingExemption(false);
    }
  };

  // Draft Saving on Step Transition or Blur
  const handleSaveDraft = async (code: string) => {
    const form = licenceForms[code];
    if (!form || !form.licenceNumber) return;

    const token = getAccessToken();
    if (!hasBrowserAuth()) return;

    try {
      setSavingDraft(true);
      await saveCredentialDraft(token, code, {
        licenceNumber: form.licenceNumber,
        licenceName: form.licenceName,
        expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : null,
      });
      await loadRequirements();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to save credential draft");
    } finally {
      setSavingDraft(false);
    }
  };

  // Document Upload Handler
  const handleFileUpload = async (
    credentialId: string,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const file = files[0];

    // Client-side validation: max 10MB and PDF/Image
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg("File size exceeds 10MB limit.");
      return;
    }

    const token = getAccessToken();
    if (!hasBrowserAuth()) return;

    try {
      setUploadingDoc(credentialId);
      setErrorMsg(null);
      await uploadCredentialDocument(token, credentialId, file);
      setSuccessMsg(`Document "${file.name}" securely uploaded.`);
      await loadRequirements();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to upload document");
    } finally {
      setUploadingDoc(null);
    }
  };

  // Open Signed Document URL
  const handleViewDocument = async (credentialId: string, docId: string) => {
    const token = getAccessToken();
    if (!hasBrowserAuth()) return;

    try {
      const res = await getDocumentSignedUrl(token, credentialId, docId);
      window.open(res.signedUrl, "_blank", "noopener,noreferrer");
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to generate secure document link");
    }
  };

  // Submit Credentials Handler
  const handleSubmit = async () => {
    if (data?.overallStatus === "VERIFIED") return;

    const token = getAccessToken();
    if (!hasBrowserAuth()) return;

    try {
      setSubmitting(true);
      setErrorMsg(null);
      await submitCredentials(token);
      setSuccessMsg("Credentials successfully submitted for compliance review!");
      await loadRequirements();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to submit credentials");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <Loader2 size={32} className="animate-spin text-accent" />
        <p className="text-sm text-text-secondary">Loading verification status...</p>
      </div>
    );
  }

  if (!data) return null;

  const verificationState = deriveVerificationDisplayState(data);

  const steps = [
    { num: 1, label: "Business Identity" },
    { num: 2, label: "Selected Services" },
    { num: 3, label: "Applicable Licences" },
    { num: 4, label: "Document Uploads" },
    { num: 5, label: "Review & Submit" },
  ];

  const renderAbnStatusBadge = () => {
    switch (verificationState.abnDisplayState) {
      case "VERIFIED":
        return (
          <span
            data-testid="abn-status-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"
          >
            <ShieldCheck size={14} /> ABN Verified
          </span>
        );
      case "EXEMPTION_APPROVED":
        return (
          <span
            data-testid="abn-status-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-[#0f766e] text-white border border-[#0f766e]"
          >
            <ShieldCheck size={14} /> Verified by Exemption
          </span>
        );
      case "EXEMPTION_PENDING":
        return (
          <span
            data-testid="abn-status-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200"
          >
            <Shield size={14} /> Exemption Pending Review
          </span>
        );
      case "PENDING_REVIEW":
        return (
          <span
            data-testid="abn-status-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200"
          >
            <Shield size={14} /> Pending Review
          </span>
        );
      case "EXEMPTION_REJECTED":
        return (
          <span
            data-testid="abn-status-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200"
          >
            <AlertTriangle size={14} /> Exemption Rejected
          </span>
        );
      case "REJECTED":
        return (
          <span
            data-testid="abn-status-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200"
          >
            <AlertTriangle size={14} /> ABN Verification Failed
          </span>
        );
      default:
        return (
          <span
            data-testid="abn-status-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200"
          >
            <ShieldAlert size={14} /> Not Provided
          </span>
        );
    }
  };

  return (
    <div className="max-w-4xl mx-auto py-8 px-4 sm:px-6">
      {/* Header */}
      <div className="mb-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold font-outfit text-primary tracking-tight">
              Business Credentials & Verification
            </h1>
            <p className="text-sm text-text-secondary mt-1">
              Statutory licensing, identity verification, and verified partner badge management
            </p>
          </div>
          <div className="shrink-0">
            {verificationState.isBusinessVerified ? (
              <span
                data-testid="overall-status-badge"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"
              >
                <ShieldCheck size={16} /> Verified
              </span>
            ) : data.overallStatus === "PARTIALLY_VERIFIED" ||
              data.overallStatus === "PENDING_REVIEW" ? (
              <span
                data-testid="overall-status-badge"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200"
              >
                <Shield size={16} /> Under Compliance Review
              </span>
            ) : data.overallStatus === "ACTION_REQUIRED" ? (
              <span
                data-testid="overall-status-badge"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200"
              >
                <AlertTriangle size={16} /> Action Required
              </span>
            ) : (
              <span
                data-testid="overall-status-badge"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200"
              >
                <ShieldAlert size={16} /> Verification Incomplete
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Alerts */}
      {errorMsg && (
        <div className="mb-6 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-start gap-3">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div className="flex-1">{errorMsg}</div>
        </div>
      )}
      {successMsg && (
        <div className="mb-6 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm flex items-start gap-3">
          <CheckCircle size={18} className="shrink-0 mt-0.5" />
          <div className="flex-1">{successMsg}</div>
        </div>
      )}

      {/* Minimal Already Verified View */}
      {verificationState.isBusinessVerified ? (
        <div
          data-testid="business-already-verified-card"
          className="bg-surface rounded-2xl border border-emerald-200 p-6 sm:p-8 shadow-sm space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                <ShieldCheck size={24} className="text-emerald-600" />
              </div>
              <div>
                <h2 className="text-xl font-bold font-outfit text-primary">
                  Business Already Verified
                </h2>
                <p className="text-sm text-text-secondary mt-1">
                  Your business has already been verified successfully.
                </p>
              </div>
            </div>
            <span
              data-testid="verified-status-badge"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0 self-start"
            >
              <CheckCircle size={14} /> Verified
            </span>
          </div>

          {verificationState.isAbnExemptApproved && (
            <div
              data-testid="abn-exemption-approved-notice"
              className="p-4 sm:p-5 rounded-xl bg-slate-100 border border-slate-300 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      ABN Verification
                    </h3>
                    <span
                      data-testid="abn-status-badge"
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#0f766e] text-white border border-[#0f766e]"
                    >
                      <ShieldCheck size={13} /> Verified by Exemption
                    </span>
                  </div>
                  <p className="text-sm text-slate-700">
                    Your ABN is verified by exemption.
                  </p>
                </div>

                {!showUpdateAbnForm && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUpdateAbnForm(true);
                      setUpdateAbnError(null);
                      setUpdateAbnSuccess(null);
                      setUpdateAbnPending(false);
                    }}
                    data-testid="update-abn-btn"
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white border border-slate-900 font-semibold text-xs hover:bg-slate-800 transition-colors shrink-0 self-start sm:self-center"
                  >
                    Update ABN
                  </button>
                )}
              </div>

              {updateAbnSuccess && (
                <div
                  data-testid="update-abn-status-msg"
                  className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                    updateAbnPending
                      ? "bg-[#eff6ff] border-[#93c5fd] text-[#1e40af]"
                      : "bg-[#ecfdf5] border-[#6ee7b7] text-[#065f46]"
                  }`}
                >
                  {updateAbnPending ? (
                    <Shield size={15} className="shrink-0 mt-0.5 text-[#1d4ed8]" />
                  ) : (
                    <CheckCircle size={15} className="shrink-0 mt-0.5 text-[#047857]" />
                  )}
                  <span>{updateAbnSuccess}</span>
                </div>
              )}

              {showUpdateAbnForm && (
                <div
                  data-testid="update-abn-form"
                  className="pt-3 border-t border-slate-300 space-y-3"
                >
                  <label
                    htmlFor="update-abn-input"
                    className="block text-xs font-semibold text-slate-900"
                  >
                    Enter your Australian Business Number (ABN)
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      id="update-abn-input"
                      type="text"
                      placeholder="51 824 753 556"
                      value={updateAbnInput}
                      onChange={(e) => {
                        setUpdateAbnInput(formatAbn(e.target.value));
                        if (updateAbnError) setUpdateAbnError(null);
                      }}
                      disabled={abnVerifying}
                      data-testid="update-abn-input"
                      className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-accent"
                    />
                    <button
                      type="button"
                      onClick={handleUpdateAbn}
                      disabled={abnVerifying || !updateAbnInput.trim()}
                      data-testid="submit-update-abn-btn"
                      className="px-4 py-2.5 rounded-xl bg-accent text-white font-semibold text-xs hover:bg-accent/90 disabled:opacity-50 transition-colors flex items-center justify-center gap-2 shrink-0"
                    >
                      {abnVerifying ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <CheckCircle size={15} />
                      )}
                      <span>{abnVerifying ? "Verifying..." : "Verify & Update ABN"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowUpdateAbnForm(false);
                        setUpdateAbnError(null);
                        setUpdateAbnInput("");
                      }}
                      disabled={abnVerifying}
                      data-testid="cancel-update-abn-btn"
                      className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold text-xs hover:bg-slate-200 disabled:opacity-50 transition-colors shrink-0"
                    >
                      Cancel
                    </button>
                  </div>

                  {updateAbnError && (
                    <div
                      data-testid="update-abn-error"
                      className="p-3 rounded-lg bg-[#fff1f2] border border-[#fda4af] text-[#9f1239] text-xs flex items-start gap-2"
                    >
                      <AlertTriangle size={15} className="shrink-0 mt-0.5 text-[#be123c]" />
                      <span>{updateAbnError}</span>
                    </div>
                  )}

                  <p className="text-[11px] text-slate-700">
                    Your existing exemption will only be replaced once the new ABN is successfully verified.
                  </p>
                </div>
              )}
            </div>
          )}

          {verificationState.isAbnVerified && (
            <div
              data-testid="abn-verified-notice"
              className="p-4 rounded-xl bg-slate-100 border border-slate-300 flex flex-wrap items-center justify-between gap-2"
            >
              <h3 className="text-sm font-bold text-slate-900">
                ABN Verification
              </h3>
              <span
                data-testid="abn-status-badge"
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#047857] text-white border border-[#047857]"
              >
                <ShieldCheck size={13} /> ABN Verified
              </span>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Stepper */}
          <div className="mb-8">
        <div className="flex items-center justify-between relative">
          <div className="absolute top-1/2 left-0 right-0 h-0.5 bg-border-strong -translate-y-1/2 z-0" />
          {steps.map((s) => {
            const isActive = currentStep === s.num;
            const isPassed = currentStep > s.num;
            return (
              <button
                key={s.num}
                type="button"
                onClick={() => setCurrentStep(s.num)}
                className={`relative z-10 flex flex-col items-center gap-2 group cursor-pointer focus:outline-none`}
              >
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm transition-all ${
                    isActive
                      ? "bg-primary text-white ring-4 ring-primary/20"
                      : isPassed
                      ? "bg-emerald-600 text-white"
                      : "bg-surface border border-border-strong text-text-secondary"
                  }`}
                >
                  {isPassed ? <CheckCircle size={18} /> : s.num}
                </div>
                <span
                  className={`text-xs font-medium hidden sm:block ${
                    isActive ? "text-primary font-bold" : "text-text-secondary"
                  }`}
                >
                  {s.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step Content Card */}
      <div className="bg-surface rounded-2xl border border-border-strong p-6 sm:p-8 shadow-sm mb-8">
        {/* Step 1: Business Identity & ABN */}
        {currentStep === 1 && (
          <div className="space-y-6">
            <div className="border-b border-border-strong pb-4">
              <h2 className="text-xl font-bold font-outfit text-primary">
                Step 1: Business Identity & ABN
              </h2>
              <p className="text-sm text-text-secondary mt-1">
                Confirm your business details and verify your Australian Business Number.
              </p>
            </div>

            {/* Read-only existing details */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-surface-muted p-4 rounded-xl border border-border-strong/60">
              <div>
                <div className="text-xs text-text-secondary font-medium uppercase">
                  Business Name
                </div>
                <div className="text-sm font-bold text-primary mt-0.5">
                  {data.organizationName}
                </div>
              </div>
              <div>
                <div className="text-xs text-text-secondary font-medium uppercase">
                  Category
                </div>
                <div className="text-sm font-semibold text-primary mt-0.5">
                  {data.businessCategory}
                </div>
              </div>
              <div>
                <div className="text-xs text-text-secondary font-medium uppercase">
                  Jurisdiction / State
                </div>
                <div className="text-sm font-semibold text-primary mt-0.5">
                  {data.state}
                </div>
              </div>
              {data.branchAddress && (
                <div className="sm:col-span-3 border-t border-border-strong/40 pt-2 mt-1">
                  <div className="text-xs text-text-secondary font-medium uppercase">
                    Operating Branch Address
                  </div>
                  <div className="text-sm text-text-primary mt-0.5">
                    {data.branchAddress}
                  </div>
                </div>
              )}
            </div>

            {/* ABN Verification / Exemption Section */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="abn-input"
                  className="block text-sm font-semibold text-text-primary"
                >
                  Australian Business Number (ABN)
                </label>
                {renderAbnStatusBadge()}
              </div>

              {verificationState.isAbnExemptApproved ? (
                <div
                  data-testid="abn-exemption-approved-notice"
                  className="p-4 bg-slate-100 rounded-xl border border-slate-300 text-sm text-slate-900 space-y-1.5"
                >
                  <div className="font-semibold flex items-center gap-2 text-slate-900">
                    <ShieldCheck size={18} className="text-[#0f766e] shrink-0" />
                    <span>Your ABN is verified by exemption.</span>
                  </div>
                  <p className="text-xs text-slate-700">
                    Your business meets the ABN verification requirement through an approved exemption.
                  </p>
                  {data.abnExemptionReason && (
                    <p className="text-xs text-slate-700 pt-1">
                      <strong>Exemption Reason:</strong> {data.abnExemptionReason}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex flex-col sm:flex-row gap-3">
                    <input
                      id="abn-input"
                      type="text"
                      placeholder="51 824 753 556"
                      value={abnInput}
                      onChange={(e) => setAbnInput(formatAbn(e.target.value))}
                      disabled={verificationState.isAbnVerified}
                      data-testid="abn-input"
                      className="flex-1 px-4 py-2.5 rounded-xl border border-border bg-surface text-text-primary disabled:opacity-80 focus:outline-none focus:ring-2 focus:ring-accent"
                    />
                    <button
                      type="button"
                      onClick={handleVerifyAbn}
                      disabled={
                        abnVerifying ||
                        !abnInput.trim() ||
                        verificationState.isAbnVerified
                      }
                      data-testid="verify-abn-btn"
                      className="px-5 py-2.5 rounded-xl bg-accent text-white font-medium text-sm hover:bg-accent/90 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                    >
                      {abnVerifying ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <CheckCircle size={16} />
                      )}
                      <span>
                        {verificationState.isAbnVerified
                          ? "ABN Verified"
                          : "Verify ABN"}
                      </span>
                    </button>
                  </div>

                  {verificationState.isAbnVerified && data.abn && (
                    <div
                      data-testid="abn-verified-notice"
                      className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2"
                    >
                      <ShieldCheck size={16} className="text-emerald-600 shrink-0" />
                      <span>
                        Official ABN ({formatAbn(data.abn)}) active and verified. ABN is securely stored on your business organization.
                      </span>
                    </div>
                  )}

                  {verificationState.abnDisplayState === "PENDING_REVIEW" && (
                    <div
                      data-testid="abn-pending-notice"
                      className="p-3 bg-blue-50 rounded-xl border border-blue-200 text-xs text-blue-800 flex items-center gap-2"
                    >
                      <Shield size={16} className="text-blue-600 shrink-0" />
                      <span>
                        Your ABN has been recorded and is pending administrator verification.
                      </span>
                    </div>
                  )}

                  {verificationState.abnDisplayState === "REJECTED" && (
                    <div
                      data-testid="abn-rejected-notice"
                      className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 flex items-start gap-2"
                    >
                      <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <div className="font-semibold">
                          ABN verification was rejected. Please review and resubmit a valid ABN.
                        </div>
                        {(verificationState.abnRejectionReason ||
                          verificationState.abnReviewerNotes) && (
                          <div>
                            {verificationState.abnRejectionReason ||
                              verificationState.abnReviewerNotes}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {verificationState.abnDisplayState === "EXEMPTION_PENDING" && (
                    <div
                      data-testid="abn-exemption-pending-notice"
                      className="p-3 bg-blue-50 rounded-xl border border-blue-200 text-xs text-blue-800 flex items-center gap-2"
                    >
                      <Shield size={16} className="text-blue-600 shrink-0" />
                      <span>
                        ABN exemption submitted and pending compliance review.
                        {data.abnExemptionReason
                          ? ` Reason: "${data.abnExemptionReason}"`
                          : ""}
                      </span>
                    </div>
                  )}

                  {verificationState.abnDisplayState === "EXEMPTION_REJECTED" && (
                    <div
                      data-testid="abn-exemption-rejected-notice"
                      className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 flex items-start gap-2"
                    >
                      <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <div className="font-semibold">
                          Your ABN exemption request was rejected. Please provide a valid ABN or submit a new exemption request.
                        </div>
                        {data.abnExemptionReason && (
                          <div>Previous reason: &quot;{data.abnExemptionReason}&quot;</div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Exemption Toggle */}
                  {!verificationState.isAbnVerified && (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => setShowExemptionForm(!showExemptionForm)}
                        data-testid="request-exemption-toggle"
                        className="text-xs text-text-secondary hover:text-accent font-medium inline-flex items-center gap-1.5"
                      >
                        <HelpCircle size={14} />
                        <span>
                          Do not have an ABN? Click here to request an exemption.
                        </span>
                      </button>

                      {showExemptionForm && (
                        <div className="mt-3 p-4 bg-surface-muted rounded-xl border border-border-strong/60 space-y-3">
                          <label
                            htmlFor="exemption-reason-input"
                            className="block text-xs font-semibold text-text-primary"
                          >
                            Reason for Exemption (Australian ATO criteria)
                          </label>
                          <textarea
                            id="exemption-reason-input"
                            rows={3}
                            value={exemptionReason}
                            onChange={(e) => setExemptionReason(e.target.value)}
                            placeholder="e.g. Activity conducted as a hobby without reasonable expectation of profit, or foreign entity operating without permanent Australian establishment."
                            data-testid="exemption-reason-input"
                            className="w-full px-3 py-2 rounded-lg border border-border text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                          />
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={handleRequestExemption}
                              disabled={submittingExemption || !exemptionReason.trim()}
                              data-testid="submit-exemption-btn"
                              className="px-4 py-2 bg-primary text-white text-xs font-semibold rounded-lg hover:bg-primary-hover disabled:opacity-50 transition-colors"
                            >
                              {submittingExemption ? "Submitting..." : "Submit Exemption Request"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Step 2: Selected Services */}
        {currentStep === 2 && (
          <div className="space-y-6">
            <div className="border-b border-border-strong pb-4">
              <h2 className="text-xl font-bold font-outfit text-primary">
                Step 2: Selected Services
              </h2>
              <p className="text-sm text-text-secondary mt-1">
                Licensing requirements are dynamically resolved according to your registered category, active services, and branch location.
              </p>
            </div>

            <div className="space-y-4">
              <div className="text-sm font-semibold text-text-primary">
                Active Category Services
              </div>
              {data.selectedServices && data.selectedServices.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {data.selectedServices.map((srv, idx) => (
                    <span
                      key={idx}
                      className="px-3 py-1.5 rounded-lg bg-surface-muted border border-border text-xs font-medium text-text-primary"
                    >
                      {srv}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="p-4 bg-surface-muted rounded-xl text-xs text-text-secondary">
                  General {data.businessCategory} operations. Standard statutory category requirements apply for {data.state}.
                </div>
              )}

              <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-100 text-xs text-blue-900 flex items-start gap-3 mt-4">
                <Lock size={16} className="text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Dynamic Resolution:</strong> If your services require specialized trade licensing (such as NSW Motor Vehicle Repairer Licence, Queensland Automotive Safety Certificate Approval, or QBCC Electrical/Plumbing licenses), they are automatically included in the next step. Non-trade services require no redundant documentation.
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Applicable Licences */}
        {currentStep === 3 && (
          <div className="space-y-6">
            <div className="border-b border-border-strong pb-4">
              <h2 className="text-xl font-bold font-outfit text-primary">
                Step 3: Applicable Licences & Registrations
              </h2>
              <p className="text-sm text-text-secondary mt-1">
                Enter your official licence numbers for statutory verification. Drafts auto-save.
              </p>
            </div>

            {data.requirements.length === 0 ? (
              <div className="p-6 text-center text-text-secondary text-sm">
                No statutory licences required for your business category and state.
              </div>
            ) : (
              <div className="space-y-6">
                {data.requirements.map((req) => {
                  const form = licenceForms[req.credentialCode] || {
                    licenceNumber: "",
                    licenceName: "",
                    expiresAt: "",
                  };
                  const current = req.currentCredential;

                  return (
                    <div
                      key={req.credentialCode}
                      className="p-5 rounded-2xl border border-border bg-surface-muted/40 space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-base font-bold text-primary font-outfit">
                              {req.name}
                            </h3>
                            {req.isMandatory && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                Mandatory
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-text-secondary mt-1">
                            {req.description}
                          </p>
                        </div>
                        <div className="shrink-0 flex items-center gap-2">
                          {current?.status === "VERIFIED" ? (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                              <ShieldCheck size={14} /> Verified
                            </span>
                          ) : current?.status === "PENDING_REVIEW" ? (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1">
                              <Shield size={14} /> Pending Review
                            </span>
                          ) : current?.status === "REJECTED" ? (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1">
                              <AlertTriangle size={14} /> Action Required
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              Draft
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Reviewer rejection or feedback notice */}
                      {current?.reviewerNotes && (
                        <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900">
                          <strong>Compliance Reviewer Feedback:</strong>{" "}
                          {current.reviewerNotes}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label
                            htmlFor={`licence-number-${req.credentialCode}`}
                            className="block text-xs font-semibold text-text-primary mb-1"
                          >
                            Licence / Registration Number
                          </label>
                          <input
                            id={`licence-number-${req.credentialCode}`}
                            type="text"
                            placeholder="e.g. MVRL12345"
                            value={form.licenceNumber}
                            onChange={(e) =>
                              setLicenceForms((prev) => ({
                                ...prev,
                                [req.credentialCode]: {
                                  ...prev[req.credentialCode],
                                  licenceNumber: e.target.value,
                                },
                              }))
                            }
                            onBlur={() => handleSaveDraft(req.credentialCode)}
                            data-testid={`licence-number-${req.credentialCode}`}
                            className="w-full px-3 py-2 rounded-xl border border-border bg-surface text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`licence-expiry-${req.credentialCode}`}
                            className="block text-xs font-semibold text-text-primary mb-1"
                          >
                            Expiry Date
                          </label>
                          <input
                            id={`licence-expiry-${req.credentialCode}`}
                            type="date"
                            value={form.expiresAt}
                            onChange={(e) =>
                              setLicenceForms((prev) => ({
                                ...prev,
                                [req.credentialCode]: {
                                  ...prev[req.credentialCode],
                                  expiresAt: e.target.value,
                                },
                              }))
                            }
                            onBlur={() => handleSaveDraft(req.credentialCode)}
                            data-testid={`licence-expiry-${req.credentialCode}`}
                            className="w-full px-3 py-2 rounded-xl border border-border bg-surface text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-text-secondary pt-1">
                        <div>
                          Regulator: <strong>{req.verificationAuthority}</strong>
                        </div>
                        {req.authorityUrl && (
                          <a
                            href={req.authorityUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-accent hover:underline"
                          >
                            <span>Official Registry Portal</span>
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Step 4: Document Uploads */}
        {currentStep === 4 && (
          <div className="space-y-6">
            <div className="border-b border-border-strong pb-4">
              <h2 className="text-xl font-bold font-outfit text-primary">
                Step 4: Private Supporting Documents
              </h2>
              <p className="text-sm text-text-secondary mt-1">
                Upload clear certificate copies or licence card scans (PDF, PNG, JPG up to 10MB).
              </p>
            </div>

            <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900 flex items-start gap-3">
              <Lock size={16} className="text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong>Strict Privacy Guarantee:</strong> Supporting documents are stored in encrypted private Cloudflare R2 storage, are accessible only by verified Jesmond compliance administrators through 15-minute temporary signed links, and will <strong>never</strong> be displayed on public storefronts or customer profiles.
              </div>
            </div>

            <div className="space-y-6">
              {data.requirements.map((req) => {
                const credentialId = req.currentCredential?.id;
                const docs = req.currentCredential?.documents || [];

                return (
                  <div
                    key={req.credentialCode}
                    className="p-5 rounded-2xl border border-border bg-surface-muted/30 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-bold text-primary font-outfit">
                        {req.name} Document
                      </div>
                      <span className="text-xs text-text-secondary">
                        {docs.length} uploaded
                      </span>
                    </div>

                    {docs.length > 0 && (
                      <div className="space-y-2">
                        {docs.map((doc) => (
                          <div
                            key={doc.id}
                            className="flex items-center justify-between p-3 rounded-xl bg-surface border border-border text-xs"
                          >
                            <div className="flex items-center gap-2 truncate">
                              <FileText size={16} className="text-accent shrink-0" />
                              <span className="font-medium text-text-primary truncate">
                                {doc.filename}
                              </span>
                              <span className="text-text-secondary shrink-0">
                                ({(doc.size / 1024).toFixed(1)} KB)
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                handleViewDocument(credentialId!, doc.id)
                              }
                              data-testid={`view-doc-${doc.id}`}
                              className="px-2.5 py-1 rounded-lg text-accent hover:bg-surface-muted font-medium inline-flex items-center gap-1 transition-colors"
                            >
                              <Eye size={14} />
                              <span>Preview</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {credentialId ? (
                      <div className="relative border-2 border-dashed border-border-strong rounded-xl p-4 text-center hover:bg-surface-muted transition-colors">
                        <input
                          type="file"
                          accept=".pdf,image/png,image/jpeg"
                          onChange={(e) => handleFileUpload(credentialId, e)}
                          disabled={uploadingDoc === credentialId}
                          data-testid={`file-upload-${req.credentialCode}`}
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        />
                        <div className="flex flex-col items-center gap-1.5 pointer-events-none">
                          {uploadingDoc === credentialId ? (
                            <Loader2 size={24} className="animate-spin text-accent" />
                          ) : (
                            <UploadCloud size={24} className="text-text-secondary" />
                          )}
                          <div className="text-xs font-semibold text-text-primary">
                            {uploadingDoc === credentialId
                              ? "Encrypting and uploading..."
                              : "Choose File or Drag & Drop"}
                          </div>
                          <div className="text-[11px] text-text-secondary">
                            PDF, PNG, JPG (max 10MB)
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 bg-surface-muted rounded-xl text-xs text-text-secondary italic">
                        Please save licence details in Step 3 before attaching supporting documents.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Step 5: Review & Submit */}
        {currentStep === 5 && (
          <div className="space-y-6">
            <div className="border-b border-border-strong pb-4">
              <h2 className="text-xl font-bold font-outfit text-primary">
                Step 5: Review & Submit
              </h2>
              <p className="text-sm text-text-secondary mt-1">
                Verify your submission summary. Submitting locks your drafts and delivers them to the Jesmond compliance verification queue.
              </p>
            </div>

            {/* Identity Summary */}
            <div className="bg-surface-muted p-4 rounded-xl border border-border-strong/60 space-y-2">
              <div className="text-xs font-bold text-text-primary uppercase tracking-wider">
                Identity & Registration
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-text-secondary">Entity Name</span>
                <span className="font-semibold text-text-primary">
                  {data.organizationName}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-text-secondary">Category & Jurisdiction</span>
                <span className="font-semibold text-text-primary">
                  {data.businessCategory} ({data.state})
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-text-secondary">ABN Status</span>
                <span
                  className={`font-semibold ${
                    verificationState.isAbnVerified
                      ? "text-emerald-600"
                      : verificationState.isAbnExemptApproved
                      ? "text-teal-700"
                      : verificationState.abnDisplayState === "REJECTED" ||
                        verificationState.abnDisplayState === "EXEMPTION_REJECTED"
                      ? "text-rose-600"
                      : "text-amber-600"
                  }`}
                >
                  {verificationState.abnSummaryLabel}
                </span>
              </div>
            </div>

            {/* Licences Summary Table */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-text-primary uppercase tracking-wider">
                Credential Requirements
              </div>
              <div className="divide-y divide-border border border-border rounded-xl overflow-hidden">
                {data.requirements.map((req) => (
                  <div
                    key={req.credentialCode}
                    className="p-3 bg-surface flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-semibold text-text-primary">
                        {req.name}
                      </div>
                      <div className="text-text-secondary text-[11px]">
                        Licence:{" "}
                        {req.currentCredential?.licenceNumber || "Not entered"}
                        {req.currentCredential?.documents?.length
                          ? ` • ${req.currentCredential.documents.length} doc(s)`
                          : ""}
                      </div>
                    </div>
                    <div>
                      {req.isSatisfied ? (
                        <span className="text-emerald-600 font-bold flex items-center gap-1">
                          <CheckCircle size={14} /> Ready
                        </span>
                      ) : req.isMandatory ? (
                        <span className="text-rose-600 font-bold flex items-center gap-1">
                          <AlertTriangle size={14} /> Incomplete
                        </span>
                      ) : (
                        <span className="text-text-secondary">Optional</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-4 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-border-strong">
              <div className="text-xs text-text-secondary">
                Submitting will not interrupt your ongoing POS, retail catalog, bookings, or orders.
              </div>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting}
                data-testid="submit-credentials-btn"
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-primary text-white font-bold text-sm hover:bg-primary-hover disabled:opacity-50 transition-colors flex items-center justify-center gap-2 shadow-md shadow-brand-navy/20"
              >
                {submitting ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <ShieldCheck size={16} />
                )}
                <span>Submit for Verification</span>
              </button>
            </div>
          </div>
        )}

        {/* Stepper Navigation Buttons */}
        <div className="mt-8 pt-6 border-t border-border-strong/60 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setCurrentStep((p) => Math.max(1, p - 1))}
            disabled={currentStep === 1}
            data-testid="prev-step-btn"
            className="px-4 py-2 rounded-xl border border-border text-text-secondary font-medium text-xs hover:bg-surface-muted disabled:opacity-30 transition-colors flex items-center gap-1.5"
          >
            <ArrowLeft size={14} />
            <span>Previous</span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentStep((p) => Math.min(5, p + 1))}
            disabled={currentStep === 5}
            data-testid="next-step-btn"
            className="px-4 py-2 rounded-xl bg-surface-muted hover:bg-border/60 text-primary font-semibold text-xs border border-border disabled:opacity-30 transition-colors flex items-center gap-1.5"
          >
            <span>Next</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
