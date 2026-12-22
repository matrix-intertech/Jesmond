import { Suspense } from 'react';
import VendorInviteAcceptForm from '@/components/vendor/VendorInviteAcceptForm';

export default function BusinessVendorInvitePage() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-sm text-slate-500">Loading invitation...</div>}>
      <VendorInviteAcceptForm />
    </Suspense>
  );
}
