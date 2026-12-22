"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getAccessToken, clearAuth, buildAuthHeaders, hasBrowserAuth } from "@/utils/auth";
import { getApiUrl, handleApiError } from '@/utils/api';
import PageHeader from "@/components/ui/PageHeader";
import EmptyState from "@/components/ui/EmptyState";
import ErrorState from "@/components/ui/ErrorState";

interface SuburbSummary {
 id: string;
 name: string;
 postcode: string;
 state?: { id: string; code: string; name: string };
}

interface Branch {
 id: string;
 name: string;
 address?: string;
 phone?: string;
 suburbId?: string | null;
 suburb?: SuburbSummary | null;
 isActive: boolean;
 createdAt: string;
}

function formatSuburbLabel(s: SuburbSummary) {
 const pc = /^\d{3}$/.test((s.postcode || '').trim()) ? s.postcode.trim().padStart(4, '0') : (s.postcode || '').trim();
 const code = s.state?.code ? `, ${s.state.code}` : '';
 return pc ? `${s.name}${code} — ${pc}` : `${s.name}${code}`;
}

export default function BranchesPage() {
 const router = useRouter();
 const [branches, setBranches] = useState<Branch[]>([]);
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState("");

 const [isModalOpen, setIsModalOpen] = useState(false);
 const [editingBranch, setEditingBranch] = useState<Branch | null>(null);

 const [formData, setFormData] = useState({
 name: '',
 address: '',
 phone: '',
 suburbId: '' as string,
 isActive: true
 });
 const [selectedSuburb, setSelectedSuburb] = useState<SuburbSummary | null>(null);
 const [suburbQuery, setSuburbQuery] = useState('');
 const [suburbResults, setSuburbResults] = useState<SuburbSummary[]>([]);
 const [suburbSearching, setSuburbSearching] = useState(false);

 useEffect(() => {
 if (!isModalOpen) return;
 const q = suburbQuery.trim();
 if (q.length < 2) {
 setSuburbResults([]);
 return;
 }
 const timer = setTimeout(async () => {
 setSuburbSearching(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/locations/suburbs?search=${encodeURIComponent(q)}`);
 if (res.ok) {
 const list = await res.json();
 setSuburbResults(Array.isArray(list) ? list.slice(0, 15) : []);
 }
 } finally {
 setSuburbSearching(false);
 }
 }, 250);
 return () => clearTimeout(timer);
 }, [isModalOpen, suburbQuery]);

 const [formLoading, setFormLoading] = useState(false);
 const [formError, setFormError] = useState("");

 const fetchBranches = async () => {
 setLoading(true);
 const token = getAccessToken();
 if (!hasBrowserAuth()) return;
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/retail/branches`, {
 headers: buildAuthHeaders(),
 });
 const status = await handleApiError(res, () => { clearAuth(); router.replace('/login'); });
 if (status === 'ok') {
 const json = await res.json();
 setBranches(json);
 } else {
 setError('Failed to load branches');
 }
 } catch (e: any) {
 setError(e.message);
 } finally {
 setLoading(false);
 }
 };

 useEffect(() => {
 fetchBranches();
 }, []);

 const openCreateModal = () => {
 setEditingBranch(null);
 setFormData({ name: '', address: '', phone: '', suburbId: '', isActive: true });
 setSelectedSuburb(null);
 setSuburbQuery('');
 setSuburbResults([]);
 setFormError("");
 setIsModalOpen(true);
 };

 const openEditModal = (branch: Branch) => {
 setEditingBranch(branch);
 setFormData({
 name: branch.name,
 address: branch.address || '',
 phone: branch.phone || '',
 suburbId: branch.suburbId || '',
 isActive: branch.isActive
 });
 setSelectedSuburb(branch.suburb || null);
 setSuburbQuery('');
 setSuburbResults([]);
 setFormError("");
 setIsModalOpen(true);
 };

 const handleSubmit = async (e: React.FormEvent) => {
 e.preventDefault();
 setFormLoading(true);
 setFormError("");
 const token = getAccessToken();
 try {
 const isEdit = !!editingBranch;
 const url = `${getApiUrl()}/api/v1/retail/branches${isEdit ? `/${editingBranch.id}` : ''}`;

 const payload: any = {
 name: formData.name,
 address: formData.address || undefined,
 phone: formData.phone || undefined,
 suburbId: formData.suburbId || null,
 isActive: formData.isActive,
 };

 const res = await fetch(url, {
 method: isEdit ? 'PATCH' : 'POST',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify(payload)
 });

 if (res.ok) {
 setIsModalOpen(false);
 fetchBranches();
 } else {
 const errJson = await res.json().catch(() => ({}));
 setFormError(errJson.message || 'Operation failed');
 }
 } catch (err: any) {
 setFormError(err.message || 'Network error');
 } finally {
 setFormLoading(false);
 }
 };

 return (
 <div className="space-y-6">
 <div className="flex justify-between items-center">
 <PageHeader title="Retail Branches" description="Manage your retail store locations." />
 <button onClick={openCreateModal} className="bg-primary hover:bg-surface-muted text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors">
 Add Branch
 </button>
 </div>

 {error ? (
 <ErrorState title="Failed to load branches" description={error} onRetry={fetchBranches} />
 ) : loading ? (
 <div className="bg-surface rounded-xl shadow-sm border border-border-strong overflow-hidden min-h-[300px] animate-pulse" />
 ) : branches.length === 0 ? (
 <div className="text-center pb-8">
 <EmptyState title="No branches found" description="Get started by adding your first retail branch." />
 <button onClick={openCreateModal} className="mt-4 px-4 py-2 rounded-md bg-primary text-white hover:bg-primary/90 transition">
 Add Branch
 </button>
 </div>
 ) : (
 <div className="bg-surface rounded-xl shadow-sm border border-border-strong overflow-hidden">
 <table className="w-full text-sm text-left">
 <thead className="bg-surface-lavender border-b border-border-strong text-text-secondary">
 <tr>
 <th className="px-6 py-4 font-medium">Branch Name</th>
 <th className="px-6 py-4 font-medium">Contact & Address</th>
 <th className="px-6 py-4 font-medium">Suburb</th>
 <th className="px-6 py-4 font-medium">Status</th>
 <th className="px-6 py-4 font-medium text-right">Actions</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-slate-100">
 {branches.map(branch => (
 <tr key={branch.id} className="hover:bg-surface-lavender transition-colors">
 <td className="px-6 py-4 font-medium text-primary">
 {branch.name}
 </td>
 <td className="px-6 py-4 text-text-secondary">
 <div className="flex flex-col">
 <span>{branch.phone || '-'}</span>
 <span className="text-xs text-text-muted">{branch.address}</span>
 </div>
 </td>
 <td className="px-6 py-4">
 {branch.suburb ? (
 <span className="text-xs font-medium text-primary">
 {formatSuburbLabel(branch.suburb)}
 </span>
 ) : (
 <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
 Suburb not assigned
 </span>
 )}
 </td>
 <td className="px-6 py-4">
 <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${branch.isActive ? 'bg-success/10 text-success' : 'bg-surface-muted text-text-primary'}`}>
 {branch.isActive ? 'Active' : 'Inactive'}
 </span>
 </td>
 <td className="px-6 py-4 text-right">
 <button onClick={() => openEditModal(branch)} className="text-accent hover:text-accent font-medium text-sm">Edit</button>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 )}

 {isModalOpen && (
 <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-surface-muted/50 backdrop-blur-sm">
 <div className="bg-surface rounded-xl shadow-xl w-full max-w-lg overflow-hidden max-h-[90vh] flex flex-col">
 <div className="px-6 py-4 border-b border-border-subtle flex justify-between items-center shrink-0">
 <h3 className="font-semibold text-lg text-primary">{editingBranch ? 'Edit Branch' : 'Add Branch'}</h3>
 <button onClick={() => setIsModalOpen(false)} className="text-text-muted hover:text-text-secondary">&times;</button>
 </div>

 <div className="overflow-y-auto p-6">
 <form id="branch-form" onSubmit={handleSubmit} className="space-y-4">
 {formError && <div className="p-3 bg-rose-50 text-rose-700 rounded text-sm">{formError}</div>}

 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">Branch Name</label>
 <input required type="text" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} className="w-full rounded-md border-border-strong shadow-sm focus:border-accent focus:ring-accent sm:text-sm" />
 </div>

 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">Phone</label>
 <input type="text" value={formData.phone} onChange={e => setFormData({...formData, phone: e.target.value})} className="w-full rounded-md border-border-strong shadow-sm focus:border-accent focus:ring-accent sm:text-sm" />
 </div>

 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">Address</label>
 <textarea rows={3} value={formData.address} onChange={e => setFormData({...formData, address: e.target.value})} className="w-full rounded-md border-border-strong shadow-sm focus:border-accent focus:ring-accent sm:text-sm" />
 </div>

 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">Suburb (Location Discovery)</label>
 {selectedSuburb ? (
 <div className="flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 mb-2">
 <span className="font-semibold">{formatSuburbLabel(selectedSuburb)}</span>
 <button
 type="button"
 onClick={() => { setSelectedSuburb(null); setFormData({ ...formData, suburbId: '' }); }}
 className="text-emerald-800 hover:underline font-medium"
 >
 Remove
 </button>
 </div>
 ) : (
 <p className="text-xs text-amber-700 mb-1.5">
 No suburb assigned. Assign a suburb so customers can discover this branch when location filtering is enabled.
 </p>
 )}
 <input
 type="text"
 value={suburbQuery}
 onChange={e => setSuburbQuery(e.target.value)}
 placeholder="Search suburb or postcode (e.g. Richmond or 3121)..."
 className="w-full rounded-md border-border-strong shadow-sm focus:border-accent focus:ring-accent sm:text-sm"
 />
 {suburbSearching && <p className="text-xs text-text-muted mt-1">Searching...</p>}
 {suburbResults.length > 0 && (
 <ul className="mt-1 max-h-40 overflow-y-auto rounded-md border border-border-strong bg-white shadow-sm divide-y divide-border-subtle">
 {suburbResults.map(s => (
 <li key={s.id}>
 <button
 type="button"
 onClick={() => {
 setSelectedSuburb(s);
 setFormData({ ...formData, suburbId: s.id });
 setSuburbQuery('');
 setSuburbResults([]);
 }}
 className="w-full px-3 py-2 text-left text-xs hover:bg-surface-muted font-medium text-primary"
 >
 {formatSuburbLabel(s)}
 </button>
 </li>
 ))}
 </ul>
 )}
 </div>

 <div className="flex items-center mt-2">
 <input id="isActive" type="checkbox" checked={formData.isActive} onChange={e => setFormData({...formData, isActive: e.target.checked})} className="h-4 w-4 text-accent focus:ring-accent border-border-strong rounded" />
 <label htmlFor="isActive" className="ml-2 block text-sm text-text-primary">
 Branch is Active
 </label>
 </div>
 </form>
 </div>

 <div className="px-6 py-4 border-t border-border-subtle flex justify-end gap-3 shrink-0">
 <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-sm font-medium text-text-primary hover:bg-surface-muted rounded-md">Cancel</button>
 <button form="branch-form" type="submit" disabled={formLoading} className="px-4 py-2 text-sm font-medium text-white bg-accent hover:bg-accent rounded-md disabled:opacity-50">
 {formLoading ? 'Saving...' : 'Save'}
 </button>
 </div>
 </div>
 </div>
 )}
 </div>
 );
}
