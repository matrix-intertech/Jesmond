import {
  CredentialRequirementDto,
  RequirementsResponseDto,
} from "@/services/credentials.service";

export type AbnDisplayState =
  | "VERIFIED"
  | "EXEMPTION_APPROVED"
  | "EXEMPTION_PENDING"
  | "EXEMPTION_REJECTED"
  | "PENDING_REVIEW"
  | "REJECTED"
  | "NOT_PROVIDED";

export interface VerificationDisplayState {
  isBusinessVerified: boolean;
  abnDisplayState: AbnDisplayState;
  isAbnVerified: boolean;
  isAbnExemptApproved: boolean;
  hasStoredAbn: boolean;
  abnRequirement: CredentialRequirementDto | undefined;
  abnRejectionReason: string | null;
  abnReviewerNotes: string | null;
  abnSummaryLabel: string;
}

/**
 * Derives the UI display state strictly from authoritative backend fields.
 * Never infers verification from the mere presence of an ABN number, and
 * never treats an exemption as an actual ABN number.
 */
export function deriveVerificationDisplayState(
  data: RequirementsResponseDto,
): VerificationDisplayState {
  const abnRequirement = data.requirements.find(
    (r) => r.credentialCode === "ABN",
  );
  const abnCredStatus =
    abnRequirement?.currentCredential?.status || abnRequirement?.currentStatus;
  const hasStoredAbn = Boolean(data.abn && data.abn.trim().length > 0);
  const exemptionStatus = data.abnExemptionStatus || "NOT_REQUESTED";

  let abnDisplayState: AbnDisplayState;

  if (
    (data.abnStatus === "VERIFIED" || abnCredStatus === "VERIFIED") &&
    hasStoredAbn
  ) {
    abnDisplayState = "VERIFIED";
  } else if (
    data.abnStatus === "EXEMPTION_APPROVED" ||
    exemptionStatus === "APPROVED"
  ) {
    abnDisplayState = "EXEMPTION_APPROVED";
  } else if (exemptionStatus === "REJECTED" && !hasStoredAbn) {
    abnDisplayState = "EXEMPTION_REJECTED";
  } else if (abnCredStatus === "REJECTED") {
    abnDisplayState = "REJECTED";
  } else if (
    data.abnStatus === "EXEMPTION_PENDING" ||
    exemptionStatus === "PENDING_REVIEW"
  ) {
    abnDisplayState = "EXEMPTION_PENDING";
  } else if (
    data.abnStatus === "PENDING_REVIEW" ||
    abnCredStatus === "PENDING"
  ) {
    abnDisplayState = "PENDING_REVIEW";
  } else {
    abnDisplayState = "NOT_PROVIDED";
  }

  const abnSummaryLabelMap: Record<AbnDisplayState, string> = {
    VERIFIED: "ABN Verified",
    EXEMPTION_APPROVED: "Verified by Exemption",
    EXEMPTION_PENDING: "Exemption Pending Review",
    EXEMPTION_REJECTED: "Exemption Rejected",
    PENDING_REVIEW: "Pending Review",
    REJECTED: "ABN Verification Rejected",
    NOT_PROVIDED: "Not Provided",
  };

  return {
    isBusinessVerified: data.overallStatus === "VERIFIED",
    abnDisplayState,
    isAbnVerified: abnDisplayState === "VERIFIED",
    isAbnExemptApproved: abnDisplayState === "EXEMPTION_APPROVED",
    hasStoredAbn,
    abnRequirement,
    abnRejectionReason:
      abnRequirement?.currentCredential?.rejectionReason || null,
    abnReviewerNotes:
      abnRequirement?.currentCredential?.reviewerNotes || null,
    abnSummaryLabel: abnSummaryLabelMap[abnDisplayState],
  };
}
