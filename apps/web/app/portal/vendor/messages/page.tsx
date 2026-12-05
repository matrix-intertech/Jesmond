"use client";

import { Suspense } from "react";
import VendorMessagingWorkspace from "@/components/vendor/VendorMessagingWorkspace";

export default function VendorMessagesPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading messages...</div>}>
      <VendorMessagingWorkspace mode="VENDOR" />
    </Suspense>
  );
}
