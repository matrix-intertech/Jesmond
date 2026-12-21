'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { getAccessToken, clearAuth, getCurrentUser, buildAuthHeaders, hasBrowserAuth } from '@/utils/auth';
import { getApiUrl, handleApiError } from '@/utils/api';
import PageHeader from '@/components/ui/PageHeader';
import StatusBadge from '@/components/ui/StatusBadge';
import EmptyState from '@/components/ui/EmptyState';
import { SafeImage } from '@/components/ui/SafeImage';
import { Search, Users } from 'lucide-react';
import {
  filterPortalProperties,
  getPropertyStatusCounts,
  paginatePortalProperties,
  type PropertyStatusFilter,
} from './my-properties-utils';

const PAGE_SIZE = 10;

export default function PortalPropertiesPage() {
 const router = useRouter();
 const [properties, setProperties] = useState<any[]>([]);
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState('');
 const [statusFilter, setStatusFilter] = useState<PropertyStatusFilter>('ALL');
 const [searchQuery, setSearchQuery] = useState('');
 const [currentPage, setCurrentPage] = useState(1);

 const [currentUser, setCurrentUser] = useState<any>(null);
 const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
 const [selectedProperty, setSelectedProperty] = useState<any>(null);
 const [teamMembers, setTeamMembers] = useState<any[]>([]);
 const [teamLoading, setTeamLoading] = useState(false);
 const [assignments, setAssignments] = useState<{orgStaffId: string, permission: 'VIEW' | 'MANAGE'}[]>([]);
 const [savingAssignments, setSavingAssignments] = useState(false);
 const [assignError, setAssignError] = useState('');
 const [assignSuccess, setAssignSuccess] = useState('');

 const fetchProperties = async () => {
 const token = getAccessToken();
 if (!hasBrowserAuth()) return;

 setLoading(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my`, {
 headers: buildAuthHeaders(),
 });
 const status = await handleApiError(res, () => { clearAuth(); router.replace('/login'); });
 if (status === 'ok') {
 const data = await res.json();
 setProperties(data);
 } else {
 setError('Failed to fetch properties');
 }
 } catch (err: any) {
 setError(err.message || 'Error fetching properties');
 } finally {
 setLoading(false);
 }
 };

 useEffect(() => {
 setCurrentUser(getCurrentUser());
 fetchProperties();
 }, [router]);

 const isAdmin = currentUser?.role === 'ADMIN' || currentUser?.role === 'SUPER_ADMIN' || currentUser?.orgRole === 'ADMIN' || currentUser?.agencyRole === 'AGENCY_ADMIN';

 const openAssignModal = async (property: any) => {
 setSelectedProperty(property);
 setIsAssignModalOpen(true);
 setTeamLoading(true);
 setAssignError('');
 setAssignSuccess('');
 setAssignments([]);

 try {
 const token = getAccessToken();
 const res = await fetch(`${getApiUrl()}/api/v1/agency/my/members`, {
 headers: buildAuthHeaders()
 });
 if (res.ok) {
 const members = await res.json();
 setTeamMembers(members);

 // Populate current assignments for this property
 const initialAssignments = members.flatMap((m: any) => {
 const matched = m.managedProperties.find((mp: any) => mp.propertyId === property.id);
 return matched ? [{ orgStaffId: m.id, permission: matched.permission }] : [];
 });
 setAssignments(initialAssignments);
 } else {
 setAssignError('Failed to load team members');
 }
 } catch (e: any) {
 setAssignError(e.message || 'Error loading team members');
 } finally {
 setTeamLoading(false);
 }
 };

 const handleAssignmentChange = (orgStaffId: string, permission: 'VIEW' | 'MANAGE' | 'NONE') => {
 if (permission === 'NONE') {
 setAssignments(assignments.filter(a => a.orgStaffId !== orgStaffId));
 } else {
 const existing = assignments.find(a => a.orgStaffId === orgStaffId);
 if (existing) {
 setAssignments(assignments.map(a => a.orgStaffId === orgStaffId ? { ...a, permission } : a));
 } else {
 setAssignments([...assignments, { orgStaffId, permission }]);
 }
 }
 };

 const saveAssignments = async () => {
 if (!selectedProperty) return;
 setSavingAssignments(true);
 setAssignError('');
 setAssignSuccess('');

 try {
 const token = getAccessToken();
 const res = await fetch(`${getApiUrl()}/api/v1/agency/properties/${selectedProperty.id}/team`, {
 method: 'PUT',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify({ assignments })
 });

 if (res.ok) {
 setAssignSuccess('Team members updated successfully.');
 setTimeout(() => {
 setIsAssignModalOpen(false);
 }, 1500);
 } else {
 const err = await res.text();
 setAssignError(err || 'Failed to update assignments');
 }
 } catch (e: any) {
 setAssignError(e.message || 'Error updating assignments');
 } finally {
 setSavingAssignments(false);
 }
 };

 const statusCounts = getPropertyStatusCounts(properties);
 const filteredProperties = filterPortalProperties(properties, statusFilter, searchQuery);
 const paginated = paginatePortalProperties(filteredProperties, currentPage, PAGE_SIZE);
 const filterTabs: Array<{ key: PropertyStatusFilter; label: string; count: number }> = [
 { key: 'ALL', label: 'All', count: statusCounts.ALL },
 { key: 'PUBLISHED', label: 'Published', count: statusCounts.PUBLISHED },
 { key: 'UNLISTED', label: 'Unpublished', count: statusCounts.UNLISTED },
 { key: 'DRAFT', label: 'Draft', count: statusCounts.DRAFT },
 { key: 'PENDING_APPROVAL', label: 'Pending Review', count: statusCounts.PENDING_APPROVAL },
 ];

 return (
 <>
 <PageHeader
 title="My Properties"
 description="Manage your accommodation listings"
 primaryAction={{ label: 'Create Accommodation', href: '/portal/create' }}
 />

 {loading ? (
 <div className="p-12 text-center text-text-secondary">Loading...</div>
 ) : error ? (
 <div className="p-12 text-center text-red-600">{error}</div>
 ) : properties.length === 0 ? (
 <EmptyState title="No properties found." description="Get started by creating your first listing." />
 ) : (
 <>
 <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
 <div className="flex flex-wrap gap-2" data-tutorial="provider-properties-filters" role="tablist" aria-label="Filter properties by status">
 {filterTabs.map((tab) => {
 const isActive = statusFilter === tab.key;
 return (
 <button
 key={tab.key}
 type="button"
 role="tab"
 aria-selected={isActive}
 onClick={() => {
 setStatusFilter(tab.key);
 setCurrentPage(1);
 }}
 className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-medium transition-colors ${
 isActive
 ? 'bg-primary text-white'
 : 'bg-surface border border-border-strong text-text-secondary hover:bg-surface-muted'
 }`}
 >
 <span>{tab.label}</span>
 <span
 className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
 isActive ? 'bg-white/20 text-white' : 'bg-surface-muted text-text-primary'
 }`}
 >
 {tab.count}
 </span>
 </button>
 );
 })}
 </div>

 <div className="relative w-full lg:w-72">
 <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
 <input
 type="search"
 value={searchQuery}
 onChange={(e) => {
 setSearchQuery(e.target.value);
 setCurrentPage(1);
 }}
 placeholder="Search name, address, suburb..."
 aria-label="Search properties"
 className="w-full rounded-lg border border-border-strong bg-surface py-2 pl-9 pr-3 text-sm text-text-primary focus:border-accent focus:outline-none"
 />
 </div>
 </div>

 {filteredProperties.length === 0 ? (
 <EmptyState
 title="No matching properties"
 description="Try clearing your search or selecting a different status filter."
 />
 ) : (
 <>
 <div className="space-y-3 md:hidden">
 {paginated.items.map(p => (
 <div key={p.id} className="rounded-xl border bg-surface p-4 shadow-sm">
 <div className="flex items-start gap-3">
 <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-lg bg-surface-muted">
 <SafeImage
 src={p.media?.[0]?.url || '/assets/property-placeholder.png'}
 alt={p.name}
 fill
 sizes="80px"
 className="object-cover"
 />
 </div>
 <div className="min-w-0 flex-1">
 <div className="flex items-start justify-between gap-2">
 <Link href={`/portal/properties/${p.id}`} className="font-semibold text-accent hover:underline truncate">
 {p.name}
 </Link>
 <StatusBadge status={p.status} />
 </div>
 <p className="mt-1 text-sm text-text-secondary truncate">
 {p.address ? `${p.address}, ` : ''}{p.suburb?.name || 'N/A'}
 </p>
 </div>
 </div>
 <div className="mt-4 flex gap-2">
 <Link href={`/portal/properties/${p.id}`} className="flex-1 inline-flex min-h-11 items-center justify-center rounded-lg border border-accent px-4 py-2 text-sm font-semibold text-accent">
 Manage
 </Link>
 {p.status === 'PUBLISHED' && (
 <Link href={`/property/${p.id}`} target="_blank" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border-strong px-3 py-2 text-sm font-medium text-text-primary">
 View
 </Link>
 )}
 {isAdmin && (
 <button
 onClick={() => openAssignModal(p)}
 className="flex-1 inline-flex min-h-11 items-center justify-center rounded-lg bg-secondary text-text-secondary px-4 py-2 text-sm font-semibold"
 >
 <Users className="mr-1 h-4 w-4" /> Team
 </button>
 )}
 </div>
 </div>
 ))}
 </div>

 <div className="hidden overflow-hidden rounded-xl border border-border-strong bg-surface shadow-sm md:block">
 <table className="w-full text-left">
 <thead className="bg-surface-muted border-b border-border-strong">
 <tr>
 <th className="px-6 py-4 text-sm font-medium text-primary">Property</th>
 <th className="px-6 py-4 text-sm font-medium text-primary">Location</th>
 <th className="px-6 py-4 text-sm font-medium text-primary">Status</th>
 <th className="px-6 py-4 text-sm font-medium text-primary text-right">Action</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-gray-200">
 {paginated.items.map(p => (
 <tr key={p.id} className="hover:bg-surface-lavender transition">
 <td className="px-6 py-4">
 <div className="flex items-center gap-3">
 <div className="relative h-12 w-16 shrink-0 overflow-hidden rounded-lg bg-surface-muted border border-border-strong">
 <SafeImage
 src={p.media?.[0]?.url || '/assets/property-placeholder.png'}
 alt={p.name}
 fill
 sizes="64px"
 className="object-cover"
 />
 </div>
 <Link href={`/portal/properties/${p.id}`} className="font-medium text-accent hover:underline">
 {p.name}
 </Link>
 </div>
 </td>
 <td className="px-6 py-4 text-sm text-primary">
 {p.address ? `${p.address}, ` : ''}{p.suburb?.name || 'N/A'}
 </td>
 <td className="px-6 py-4 text-sm">
 <StatusBadge status={p.status} />
 </td>
 <td className="px-6 py-4 text-right">
 <div className="flex items-center justify-end gap-3">
 {p.status === 'PUBLISHED' && (
 <Link href={`/property/${p.id}`} target="_blank" className="text-sm font-medium text-text-secondary hover:text-primary">
 View
 </Link>
 )}
 {isAdmin && (
 <button
 onClick={() => openAssignModal(p)}
 className="text-sm font-medium text-text-secondary hover:text-accent flex items-center"
 >
 <Users className="mr-1 h-4 w-4" /> Assign
 </button>
 )}
 <Link href={`/portal/properties/${p.id}`} className="text-sm font-medium text-accent hover:underline">
 Manage →
 </Link>
 </div>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>

 {paginated.totalPages > 1 && (
 <div className="mt-6 flex items-center justify-between border-t border-border-strong pt-4">
 <p className="text-sm text-text-secondary">
 Page {paginated.currentPage} of {paginated.totalPages} ({filteredProperties.length} properties)
 </p>
 <div className="flex gap-2">
 <button
 type="button"
 disabled={paginated.currentPage <= 1}
 onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
 className="rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-sm font-medium text-text-primary disabled:opacity-50"
 >
 Previous
 </button>
 <button
 type="button"
 disabled={paginated.currentPage >= paginated.totalPages}
 onClick={() => setCurrentPage((prev) => Math.min(paginated.totalPages, prev + 1))}
 className="rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-sm font-medium text-text-primary disabled:opacity-50"
 >
 Next
 </button>
 </div>
 </div>
 )}
 </>
 )}
 </>
 )}

 {/* Assignment Modal */}
 {isAssignModalOpen && selectedProperty && (
 <div className="relative z-10" aria-labelledby="assign-modal-title" role="dialog" aria-modal="true">
 <div className="fixed inset-0 bg-text-muted bg-opacity-75 transition-opacity" />
 <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
 <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
 <div className="relative transform overflow-hidden rounded-lg bg-surface px-4 pb-4 pt-5 text-left shadow-xl transition-all sm:my-8 sm:w-full sm:max-w-2xl sm:p-6">
 <h3 className="text-lg font-semibold leading-6 text-text-primary mb-1" id="assign-modal-title">
 Assign Team Members
 </h3>
 <p className="text-sm text-text-secondary mb-4">
 Property: <span className="font-semibold text-text-primary">{selectedProperty.name}</span>
 </p>

 {assignError && (
 <div className="mb-4 p-3 rounded bg-red-50 text-red-700 text-sm">{assignError}</div>
 )}
 {assignSuccess && (
 <div className="mb-4 p-3 rounded bg-green-50 text-green-700 text-sm">{assignSuccess}</div>
 )}

 {teamLoading ? (
 <div className="py-8 text-center text-text-secondary">Loading team members...</div>
 ) : teamMembers.length === 0 ? (
 <div className="py-8 text-center text-text-secondary">No team members found in your agency.</div>
 ) : (
 <div className="max-h-[50vh] overflow-y-auto border rounded-md divide-y">
 {teamMembers.map(member => {
 const isAgencyAdmin = member.agencyRole === 'AGENCY_ADMIN';
 const assignment = assignments.find(a => a.orgStaffId === member.id);
 const permission = assignment ? assignment.permission : 'NONE';

 return (
 <div key={member.id} className="flex items-center justify-between p-4">
 <div>
 <p className="font-medium text-text-primary">{member.user.firstName} {member.user.lastName}</p>
 <p className="text-xs text-text-secondary">{member.user.email}</p>
 {isAgencyAdmin ? (
 <span className="mt-1 inline-flex items-center rounded-md bg-surface-pink px-2 py-1 text-xs font-medium text-brand-purple ring-1 ring-inset ring-purple-700/10">
 Agency Admin (Full Access)
 </span>
 ) : (
 <span className="mt-1 inline-flex items-center rounded-md bg-green-50 px-2 py-1 text-xs font-medium text-green-700 ring-1 ring-inset ring-green-600/20">
 Team Member
 </span>
 )}
 </div>
 <div>
 {isAgencyAdmin ? (
 <span className="text-sm font-medium text-text-secondary">Always MANAGE</span>
 ) : (
 <select
 value={permission}
 onChange={(e) => handleAssignmentChange(member.id, e.target.value as any)}
 className="block w-32 rounded-md border border-border-strong px-3 py-1.5 text-sm focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
 >
 <option value="NONE">Not Assigned</option>
 <option value="VIEW">VIEW</option>
 <option value="MANAGE">MANAGE</option>
 </select>
 )}
 </div>
 </div>
 );
 })}
 </div>
 )}

 <div className="mt-5 sm:mt-6 sm:grid sm:grid-flow-row-dense sm:grid-cols-2 sm:gap-3">
 <button
 type="button"
 disabled={savingAssignments || teamLoading}
 onClick={saveAssignments}
 className="inline-flex w-full justify-center rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-brand-orange disabled:opacity-50 sm:col-start-2"
 >
 {savingAssignments ? 'Saving...' : 'Save Assignments'}
 </button>
 <button
 type="button"
 disabled={savingAssignments}
 onClick={() => setIsAssignModalOpen(false)}
 className="mt-3 inline-flex w-full justify-center rounded-md bg-surface px-3 py-2 text-sm font-semibold text-text-primary shadow-sm ring-1 ring-inset ring-gray-300 hover:bg-surface-lavender sm:col-start-1 sm:mt-0"
 >
 Cancel
 </button>
 </div>
 </div>
 </div>
 </div>
 </div>
 )}
 </>
 );
}
