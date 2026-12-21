"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAccessToken, clearAuth, getCurrentUser, User, buildAuthHeaders, hasBrowserAuth } from '@/utils/auth';
import { getApiUrl, fetchFeatureFlag, handleApiError } from '@/utils/api';
import { useBetaFeedback } from '@/components/beta/BetaFeedbackProvider';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import PageHeader from '@/components/ui/PageHeader';
import StatusBadge from '@/components/ui/StatusBadge';
import Link from 'next/link';

export default function AdminDashboardPage() {
 const router = useRouter();
 const { refreshBetaMode } = useBetaFeedback();

 const [user, setUser] = useState<User | null>(null);
 const [paymentsEnabled, setPaymentsEnabled] = useState<boolean | null>(null);
 const [betaModeEnabled, setBetaModeEnabled] = useState<boolean | null>(null);
 const [betaSubmitting, setBetaSubmitting] = useState(false);
 const [pendingProperties, setPendingProperties] = useState<any[]>([]);
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState('');
 const [toast, setToast] = useState('');
 const [showConfirm, setShowConfirm] = useState(false);
 const [pendingAction, setPendingAction] = useState<"enable" | "disable" | null>(null);

 useEffect(() => {
 const init = async () => {
 try {
 const token = getAccessToken();
 if (!hasBrowserAuth()) return;
 setUser(getCurrentUser());

 // Load pending properties with unified error handling
 const pendingRes = await fetch(`${getApiUrl()}/api/v1/admin/properties/pending`, {
 headers: buildAuthHeaders(),
 });
 const pendingStatus = await handleApiError(pendingRes, () => { clearAuth(); router.replace('/login'); });
 if (pendingStatus === 'ok') {
 const data = await pendingRes.json();
 setPendingProperties(Array.isArray(data) ? data : data.properties || []);
 } else if (pendingStatus === 'forbidden') {
 setError('You do not have permission to view pending properties.');
 } else {
 setError('Failed to load pending properties.');
 }

 // Try load feature flags silently
 const [flag, betaFlag] = await Promise.all([
 fetchFeatureFlag('PAYMENTS_BOOKING', token, () => { clearAuth(); router.replace('/login'); }),
 fetchFeatureFlag('BETA_MODE', token, () => { clearAuth(); router.replace('/login'); }),
 ]);
 if (flag) setPaymentsEnabled(flag.enabled);
 if (betaFlag) setBetaModeEnabled(betaFlag.enabled);

 } catch (e) {
 setError('An unexpected error occurred while loading the dashboard.');
 } finally {
 setLoading(false);
 }
 };
 init();
 }, []);

 const confirmToggle = (action: "enable" | "disable") => {
 setPendingAction(action);
 setShowConfirm(true);
 };

 const performToggle = async () => {
 if (!pendingAction) return;
 const enable = pendingAction === 'enable';
 try {
 const token = getAccessToken();
 if (!hasBrowserAuth()) return;
 setUser(getCurrentUser());
 const res = await fetch(`${getApiUrl()}/api/v1/admin/features/PAYMENTS_BOOKING`, {
 method: 'PATCH',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify({ enabled: enable }),
 });
 const status = await handleApiError(res, () => { clearAuth(); router.push('/login'); });
 if (status === 'ok') {
 const data = await res.json();
 setPaymentsEnabled(data.enabled);
 setToast(`Payments & Booking ${data.enabled ? 'enabled' : 'disabled'}.`);
 setTimeout(() => setToast(''), 3000);
 } else if (status === 'forbidden') {
 setError('You do not have permission to modify this feature.');
 } else {
 setError('Unable to update feature status.');
 }
 } catch (e) {
 setError('Unable to update feature status.');
 } finally {
 setShowConfirm(false);
 setPendingAction(null);
 }
 };

 const toggleBetaMode = async () => {
 if (betaSubmitting) return;
 const nextEnabled = !betaModeEnabled;
 setBetaSubmitting(true);
 try {
 if (!hasBrowserAuth()) return;
 const res = await fetch(`${getApiUrl()}/api/v1/admin/features/BETA_MODE`, {
 method: 'PATCH',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify({ enabled: nextEnabled }),
 });
 const status = await handleApiError(res, () => { clearAuth(); router.push('/login'); });
 if (status === 'ok') {
 const data = await res.json();
 setBetaModeEnabled(Boolean(data.enabled));
 await refreshBetaMode();
 setToast(`Beta Mode ${data.enabled ? 'enabled' : 'disabled'}.`);
 setTimeout(() => setToast(''), 3000);
 } else if (status === 'forbidden') {
 setError('You do not have permission to modify Beta Mode.');
 } else {
 setError('Unable to update Beta Mode.');
 }
 } catch {
 setError('Unable to update Beta Mode.');
 } finally {
 setBetaSubmitting(false);
 }
 };

 if (loading) {
 return <div className="p-10 text-center">Loading dashboard...</div>;
 }

 return (
 <>
 <PageHeader
 title={user?.role === 'SUPER_ADMIN' ? 'Super Admin Dashboard' : 'Admin Dashboard'}
 description="Manage accommodation listings, review submissions and oversee marketplace activity."
 primaryAction={{ label: 'View All Properties', href: '/admin/properties', onClick: () => router.push('/admin/properties') }}
 />

 {error && <div className="bg-rose-100 text-rose-700 p-4 rounded-xl mb-6 font-semibold">{error}</div>}
 {toast && <div className="bg-emerald-100 text-emerald-700 p-4 rounded-xl mb-6 font-semibold">{toast}</div>}

 {/* Needs Your Attention Section */}
 <section data-tutorial="admin-page-content" className="mb-12">
 <h2 className="text-2xl font-bold text-primary mb-4">Needs Your Attention</h2>
 {pendingProperties.length === 0 ? (
 <div className="bg-surface-muted p-6 rounded-xl text-center">
 <p className="font-medium text-primary">You're all caught up</p>
 <p className="text-text-secondary">No properties are currently waiting for review.</p>
 </div>
 ) : (
 <div className="overflow-x-auto">
 {/* Desktop Table */}
 <table className="min-w-full table-auto hidden md:table">
 <thead className="bg-surface-muted">
 <tr>
 <th className="px-4 py-2 text-left font-medium text-primary">Property</th>
 <th className="px-4 py-2 text-left font-medium text-primary">Location</th>
 <th className="px-4 py-2 text-left font-medium text-primary">Provider</th>
 <th className="px-4 py-2 text-left font-medium text-primary">Status</th>
 <th className="px-4 py-2 text-left font-medium text-primary">Action</th>
 </tr>
 </thead>
 <tbody>
 {pendingProperties.map((prop) => (
 <tr key={prop.id} className="border-b border-border-strong">
 <td className="px-4 py-2 text-primary">{prop.name}</td>
 <td className="px-4 py-2 text-primary">{prop.suburb?.name}, {prop.suburb?.city?.name}</td>
 <td className="px-4 py-2 text-primary">{prop.organization?.name}</td>
 <td className="px-4 py-2"><StatusBadge status="PENDING_APPROVAL" /></td>
 <td className="px-4 py-2 text-primary">
 <Link href={`/admin/properties/${prop.id}`} className="text-accent hover:underline">Review</Link>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 {/* Mobile Cards */}
 <div className="grid gap-4 md:hidden mt-4">
 {pendingProperties.map((prop) => (
 <div key={prop.id} className="bg-surface rounded-xl shadow-sm p-4 border">
 <h3 className="font-semibold text-primary mb-1">{prop.name}</h3>
 <p className="text-sm text-text-secondary mb-1">{prop.suburb?.name}, {prop.suburb?.city?.name}</p>
 <p className="text-sm text-text-secondary mb-1">Provider: {prop.organization?.name}</p>
 <StatusBadge status="PENDING_APPROVAL" />
 <div className="mt-2">
 <Link href={`/admin/properties/${prop.id}`} className="text-accent hover:underline text-sm">Review</Link>
 </div>
 </div>
 ))}
 </div>
 </div>
 )}
 </section>

 {/* Platform Beta Mode Control – visible to both ADMIN and SUPER_ADMIN */}
 <section className="bg-surface rounded-2xl shadow-sm border p-6 sm:p-8 mb-8" data-testid="admin-beta-mode-section">
 <h2 className="text-xl sm:text-2xl font-bold text-primary mb-5 pb-4 border-b">Platform Beta Mode</h2>
 <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-surface-muted p-5 sm:p-6 rounded-xl border gap-4">
 <div className="max-w-lg">
 <h3 className="font-bold text-lg text-primary mb-1.5">Beta Mode Announcement</h3>
 <p className="text-sm text-text-secondary mb-3">
 When enabled, visitors and logged-in users across the platform see the Beta Mode announcement popup with a direct Report a Bug option.
 </p>
 <div className="flex items-center gap-2">
 <span className="text-sm font-semibold text-text-secondary">Status:</span>
 {betaModeEnabled ? (
 <span className="flex items-center gap-1 text-emerald-700 font-bold bg-emerald-100 px-2 py-1 rounded-md text-xs tracking-wider">
 <span className="w-2 h-2 rounded-full bg-emerald-500"></span> ENABLED
 </span>
 ) : (
 <span className="flex items-center gap-1 text-text-secondary font-bold bg-secondary px-2 py-1 rounded-md text-xs tracking-wider">
 <span className="w-2 h-2 rounded-full border-2 border-slate-400"></span> DISABLED
 </span>
 )}
 </div>
 </div>
 <button
 type="button"
 onClick={toggleBetaMode}
 disabled={betaSubmitting}
 data-testid="toggle-beta-mode-button"
 className={`font-bold py-3 px-6 rounded-xl transition min-w-[140px] disabled:opacity-50 ${betaModeEnabled ? 'bg-rose-100 text-rose-700 hover:bg-rose-200' : 'bg-primary text-white hover:bg-primary-hover'}`}
 >
 {betaSubmitting ? 'Updating...' : betaModeEnabled ? 'Disable Beta Mode' : 'Enable Beta Mode'}
 </button>
 </div>
 </section>

 {/* Feature Controls – only for SUPER_ADMIN */}
 {user?.role === 'SUPER_ADMIN' && (
 <section className="bg-surface rounded-2xl shadow-sm border p-8">
 <h2 className="text-2xl font-bold text-primary mb-6 pb-4 border-b">Feature Controls</h2>
 <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-surface-muted p-6 rounded-xl border">
 <div className="mb-4 md:mb-0 max-w-lg">
 <h3 className="font-bold text-lg text-primary mb-2">Payments &amp; Booking</h3>
 <p className="text-text-secondary mb-3">Allow customers to make payments and activate accommodation bookings.</p>
 <div className="flex items-center gap-2">
 <span className="text-sm font-semibold text-text-secondary">Status:</span>
 {paymentsEnabled ? (
 <span className="flex items-center gap-1 text-emerald-700 font-bold bg-emerald-100 px-2 py-1 rounded-md text-xs tracking-wider">
 <span className="w-2 h-2 rounded-full bg-emerald-500"></span> ENABLED
 </span>
 ) : (
 <span className="flex items-center gap-1 text-text-secondary font-bold bg-secondary px-2 py-1 rounded-md text-xs tracking-wider">
 <span className="w-2 h-2 rounded-full border-2 border-slate-400"></span> DISABLED
 </span>
 )}
 </div>
 </div>
 <button
 onClick={() => confirmToggle(paymentsEnabled ? 'disable' : 'enable')}
 className={`font-bold py-3 px-6 rounded-xl transition min-w-[120px] ${paymentsEnabled ? 'bg-rose-100 text-rose-700 hover:bg-rose-200' : 'bg-emerald-600 text-white hover:emerald-700'}`}
 >
 {paymentsEnabled ? 'Disable' : 'Enable'}
 </button>
 </div>
 </section>
 )}

 <ConfirmationDialog
 open={showConfirm}
 title={pendingAction === 'enable' ? 'Enable Payments & Booking' : 'Disable Payments & Booking'}
 message={pendingAction === 'enable' ? 'Enable Payments & Booking? Customers will be able to make payments and activate bookings.' : 'Are you sure you want to disable Payments & Booking? Customers will no longer be able to start new payments or activate bookings.'}
 onConfirm={performToggle}
 onCancel={() => setShowConfirm(false)}
 />
 </>
 );
}
