"use client";
import { getApiUrl } from '@/utils/api';

import { useEffect, useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Barcode, Scan, Plus, PackageCheck, PackagePlus, AlertCircle, CheckCircle2, Loader2, X, Upload, Download } from "lucide-react";
import StockImportModal from "@/components/retail/StockImportModal";
import { getAccessToken, clearAuth, buildAuthHeaders, hasBrowserAuth } from "@/utils/auth";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import { UniversalBarcodeScanner, ScannedProduct } from "@/components/barcode";

interface Category {
 id: string;
 name: string;
}

interface Product {
 id: string;
 name: string;
 sku: string;
 sellingPrice: number;
 category: Category | null;
 barcode: string | null;
}

interface InventoryItem {
 id: string;
 branchId: string;
 productId: string;
 quantity: number;
 product: Product;
 updatedAt: string;
}

import RetailGuard from "@/components/retail/RetailGuard";

function InventoryWorkspaceContent() {
 const router = useRouter();
 const [loading, setLoading] = useState(true);
 const [inventory, setInventory] = useState<InventoryItem[]>([]);

 // App context
 const [branchId, setBranchId] = useState("");
 const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
 const [error, setError] = useState("");

 // Filters & Search
 const [searchQuery, setSearchQuery] = useState("");
 const [stockFilter, setStockFilter] = useState<"ALL" | "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK">("ALL");

 // Drawer / Adjustment Modal
 const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
 const [movements, setMovements] = useState<any[]>([]);
 const [movementsLoading, setMovementsLoading] = useState(false);
 const [isAdjusting, setIsAdjusting] = useState(false);
 const [adjType, setAdjType] = useState<"ADD" | "REMOVE">("ADD");
 const [adjQty, setAdjQty] = useState("1");
 const [adjReason, setAdjReason] = useState("");
 const [adjLoading, setAdjLoading] = useState(false);
 const [adjError, setAdjError] = useState("");
 const [adjSuccess, setAdjSuccess] = useState("");

 const [scannerOpen, setScannerOpen] = useState(false);
 const [scannerMode, setScannerMode] = useState<"ADJUSTMENT" | "RECEIVING">("ADJUSTMENT");

 // Stock Receiving State
 const [receivingModalOpen, setReceivingModalOpen] = useState(false);
 const [receivingProduct, setReceivingProduct] = useState<ScannedProduct | null>(null);
 const [receivingQty, setReceivingQty] = useState("1");
 const [receivingRef, setReceivingRef] = useState("");
 const [receivingNotes, setReceivingNotes] = useState("");
 const [receivingLoading, setReceivingLoading] = useState(false);
 const [receivingError, setReceivingError] = useState("");
 const [receivingSuccess, setReceivingSuccess] = useState("");

 // Product Registration State
 const [registerModalOpen, setRegisterModalOpen] = useState(false);
 const [registerBarcode, setRegisterBarcode] = useState("");
 const [registerName, setRegisterName] = useState("");
 const [registerSku, setRegisterSku] = useState("");
 const [registerPrice, setRegisterPrice] = useState("");
 const [registerInitialStock, setRegisterInitialStock] = useState("10");
 const [registerLoading, setRegisterLoading] = useState(false);
 const [registerError, setRegisterError] = useState("");
 const [registerSuccess, setRegisterSuccess] = useState("");
 const [importModalOpen, setImportModalOpen] = useState(false);
 const [exportBusy, setExportBusy] = useState(false);

 const handleExportStock = async () => {
 if (!branchId) return;
 setExportBusy(true);
 setError("");
 try {
 const params = new URLSearchParams();
 if (searchQuery.trim()) params.set("search", searchQuery.trim());
 if (stockFilter && stockFilter !== "ALL") params.set("stockFilter", stockFilter);
 const res = await fetch(`${getApiUrl()}/api/v1/retail/inventory/${branchId}/export?${params.toString()}`, {
 headers: buildAuthHeaders(),
 credentials: "include",
 });
 if (!res.ok) {
 const j = await res.json().catch(() => ({}));
 throw new Error(j.message || "Failed to export inventory");
 }
 const blob = await res.blob();
 const cd = res.headers.get("content-disposition") || "";
 const match = cd.match(/filename="([^"]+)"/);
 const url = URL.createObjectURL(blob);
 const a = document.createElement("a");
 a.href = url;
 a.download = match?.[1] || `inventory-export-${new Date().toISOString().slice(0, 10)}.xlsx`;
 document.body.appendChild(a);
 a.click();
 a.remove();
 URL.revokeObjectURL(url);
 } catch (err: any) {
 setError(err?.message || "Unable to export inventory");
 } finally {
 setExportBusy(false);
 }
 };

 const handleProductScanned = (scannedProd: ScannedProduct) => {
 if (scannerMode === "RECEIVING") {
 setReceivingProduct(scannedProd);
 setReceivingQty("1");
 setReceivingRef("");
 setReceivingNotes("");
 setReceivingError("");
 setReceivingSuccess("");
 setScannerOpen(false);
 setReceivingModalOpen(true);
 } else {
 const match = inventory.find(i => i.productId === scannedProd.id);
 if (match) {
 setSelectedItem(match);
 } else {
 setSelectedItem({
 id: `temp-${scannedProd.id}`,
 branchId,
 productId: scannedProd.id,
 quantity: scannedProd.quantity,
 product: {
 id: scannedProd.id,
 name: scannedProd.name,
 sku: scannedProd.sku,
 sellingPrice: scannedProd.sellingPrice,
 category: scannedProd.category || null,
 barcode: scannedProd.barcode,
 },
 updatedAt: new Date().toISOString(),
 });
 }
 setIsAdjusting(true);
 setScannerOpen(false);
 }
 };

 const handleOpenRegister = (barcode: string) => {
 setRegisterBarcode(barcode);
 setRegisterSku(`SKU-${Math.floor(100000 + Math.random() * 900000)}`);
 setRegisterName("");
 setRegisterPrice("");
 setRegisterInitialStock("10");
 setRegisterError("");
 setRegisterSuccess("");
 setScannerOpen(false);
 setRegisterModalOpen(true);
 };

 const handleConfirmReceiving = async (e: React.FormEvent) => {
 e.preventDefault();
 if (!receivingProduct || !branchId) return;

 const qty = parseInt(receivingQty, 10);
 if (isNaN(qty) || qty <= 0) {
 setReceivingError("Received quantity must be a positive integer.");
 return;
 }

 setReceivingLoading(true);
 setReceivingError("");
 setReceivingSuccess("");

 const token = getAccessToken();
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/retail/inventory/${branchId}/receive`, {
 method: "POST",
 headers: buildAuthHeaders({ "Content-Type": "application/json", }),
 body: JSON.stringify({
 productId: receivingProduct.id,
 quantity: qty,
 referenceNumber: receivingRef || undefined,
 notes: receivingNotes || undefined,
 }),
 });

 if (res.ok) {
 const updated = await res.json();
 setReceivingSuccess(`Successfully received +${qty} units of ${receivingProduct.name}! New stock: ${updated.quantity}`);
 fetchInventory(branchId);
 setTimeout(() => {
 setReceivingModalOpen(false);
 setReceivingProduct(null);
 setReceivingSuccess("");
 }, 1500);
 } else {
 const errJson = await res.json().catch(() => ({}));
 setReceivingError(errJson.message || "Failed to receive stock");
 }
 } catch (err: any) {
 setReceivingError(err.message || "Network error");
 } finally {
 setReceivingLoading(false);
 }
 };

 const handleConfirmRegistration = async (e: React.FormEvent) => {
 e.preventDefault();
 if (!registerName.trim() || !registerSku.trim() || !registerPrice) {
 setRegisterError("Please fill in all required product fields.");
 return;
 }

 const priceCents = Math.round(parseFloat(registerPrice) * 100);
 if (isNaN(priceCents) || priceCents <= 0) {
 setRegisterError("Please enter a valid price.");
 return;
 }

 setRegisterLoading(true);
 setRegisterError("");
 setRegisterSuccess("");

 const token = getAccessToken();
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/retail/catalog/products`, {
 method: "POST",
 headers: buildAuthHeaders({ "Content-Type": "application/json", }),
 body: JSON.stringify({
 name: registerName.trim(),
 sku: registerSku.trim(),
 barcode: registerBarcode ? registerBarcode.trim() : null,
 sellingPrice: priceCents,
 imageUrl: "https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=400",
 }),
 });

 if (res.ok) {
 const newProd = await res.json();
 const initStock = parseInt(registerInitialStock, 10);
 if (!isNaN(initStock) && initStock > 0 && branchId) {
 await fetch(`${getApiUrl()}/api/v1/retail/inventory/${branchId}/receive`, {
 method: "POST",
 headers: buildAuthHeaders({ "Content-Type": "application/json", }),
 body: JSON.stringify({
 productId: newProd.id,
 quantity: initStock,
 notes: "Initial inventory registration",
 }),
 });
 }
 setRegisterSuccess(`Product "${newProd.name}" registered successfully with barcode ${newProd.barcode || 'N/A'}!`);
 fetchInventory(branchId);
 setTimeout(() => {
 setRegisterModalOpen(false);
 setRegisterSuccess("");
 }, 1500);
 } else {
 const errJson = await res.json().catch(() => ({}));
 setRegisterError(errJson.message || "Failed to register product");
 }
 } catch (err: any) {
 setRegisterError(err.message || "Network error");
 } finally {
 setRegisterLoading(false);
 }
 };

 const fetchMovements = async (branch: string, prodId: string) => {
 if (!branch || !prodId) return;
 setMovementsLoading(true);
 const token = getAccessToken();
 if (!hasBrowserAuth()) return;
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/retail/inventory/${branch}/movements?productId=${prodId}`, {
 headers: buildAuthHeaders()
 });
 if (res.ok) {
 setMovements(await res.json());
 }
 } catch (e) {
 console.error("Failed to fetch movements", e);
 } finally {
 setMovementsLoading(false);
 }
 };

 const fetchInventory = async (branch: string) => {
 if (!branch) return;
 setLoading(true);
 setError("");
 const token = getAccessToken();
 if (!hasBrowserAuth()) {
 router.replace('/login');
 return;
 }

 try {
 const res = await fetch(`${getApiUrl()}/api/v1/retail/inventory/${branch}`, {
 headers: buildAuthHeaders(),
 });

 if (res.ok) {
 const data = await res.json();
 setInventory(data);
 } else {
 const errJson = await res.json().catch(() => ({}));
 setError(errJson.message || 'Failed to fetch inventory');
 if (res.status === 401) {
 clearAuth();
 router.replace('/login');
 }
 }
 } catch (e: any) {
 setError(e.message || "Network error");
 } finally {
 setLoading(false);
 }
 };

 const fetchBranches = async () => {
 setLoading(true);
 setError("");
 const token = getAccessToken();
 if (!hasBrowserAuth()) {
 router.replace('/login');
 return;
 }
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/retail/branches`, {
 headers: buildAuthHeaders(),
 });
 if (res.ok) {
 const data = await res.json();
 setBranches(data);
 if (data.length > 0) {
 setBranchId(prev => (prev && data.some((b: any) => b.id === prev) ? prev : data[0].id));
 } else {
 setBranchId("");
 setInventory([]);
 setLoading(false);
 }
 } else {
 const errJson = await res.json().catch(() => ({}));
 setError(errJson.message || 'Failed to load retail branches');
 if (res.status === 401) {
 clearAuth();
 router.replace('/login');
 }
 setBranches([]);
 setBranchId("");
 setInventory([]);
 setLoading(false);
 }
 } catch (e: any) {
 console.error('Failed to load branches', e);
 setError(e.message || 'Network error while loading branches');
 setBranches([]);
 setBranchId("");
 setInventory([]);
 setLoading(false);
 }
 };

 useEffect(() => {
 fetchBranches();
 }, []);

 useEffect(() => {
 if (branchId) {
 fetchInventory(branchId);
 }
 }, [branchId]);

 useEffect(() => {
 if (selectedItem && branchId) {
 fetchMovements(branchId, selectedItem.productId);
 } else {
 setMovements([]);
 }
 }, [selectedItem, branchId]);

 // Derived KPI and filtered data
 const { totalUnits, lowStockCount, outOfStockCount, filteredItems } = useMemo(() => {
 let units = 0;
 let low = 0;
 let out = 0;

 inventory.forEach(item => {
 units += item.quantity;
 if (item.quantity === 0) out++;
 else if (item.quantity > 0 && item.quantity <= 10) low++; // Business rule assumption for UI: <= 10 is low
 });

 let filtered = inventory.filter(item => {
 // Search
 if (searchQuery) {
 const q = searchQuery.toLowerCase();
 if (!item.product.name.toLowerCase().includes(q) &&
 !item.product.sku.toLowerCase().includes(q) &&
 !(item.product.barcode && item.product.barcode.toLowerCase().includes(q))) {
 return false;
 }
 }
 // Stock Filter
 if (stockFilter === "IN_STOCK" && item.quantity <= 0) return false;
 if (stockFilter === "OUT_OF_STOCK" && item.quantity > 0) return false;
 if (stockFilter === "LOW_STOCK" && (item.quantity <= 0 || item.quantity > 10)) return false;

 return true;
 });

 return { totalUnits: units, lowStockCount: low, outOfStockCount: out, filteredItems: filtered };
 }, [inventory, searchQuery, stockFilter]);

 const handleAdjustSubmit = async (e: React.FormEvent) => {
 e.preventDefault();
 if (!selectedItem) return;
 const qty = parseInt(adjQty);
 if (isNaN(qty) || qty <= 0) return;

 const actualQty = adjType === "ADD" ? qty : -qty;

 setAdjLoading(true);
 setAdjError("");
 setAdjSuccess("");

 const token = getAccessToken();
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/retail/inventory/${branchId}/${selectedItem.productId}/adjust`, {
 method: 'POST',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify({ quantity: actualQty, reason: adjReason || "Manual Adjustment" })
 });

 if (res.ok) {
 const updatedItem = await res.json();
 setAdjSuccess(`Stock updated! Previous: ${selectedItem.quantity}, New: ${updatedItem.quantity}`);
 // Optimistic UI update
 setInventory(prev => prev.map(item => item.productId === selectedItem.productId ? { ...item, quantity: updatedItem.quantity, updatedAt: updatedItem.updatedAt } : item));

 setTimeout(() => {
 setIsAdjusting(false);
 setSelectedItem(null);
 setAdjSuccess("");
 }, 2000);
 } else {
 const errJson = await res.json().catch(() => ({}));
 setAdjError(errJson.message || 'Adjustment failed');
 }
 } catch (err: any) {
 setAdjError(err.message || 'Network error');
 } finally {
 setAdjLoading(false);
 }
 };

 const healthyPercentage = inventory.length > 0
 ? Math.round(((inventory.length - lowStockCount - outOfStockCount) / inventory.length) * 100)
 : 100;

 return (
 <div className="-m-2 min-h-[calc(100vh-80px)] space-y-4 bg-surface-lavender p-3 sm:space-y-6 sm:p-6">
 <div className="flex flex-col md:flex-row md:justify-between md:items-start gap-4">
 <PageHeader
 title="Inventory"
 description="Manage stock levels, track movements, and optimize retail operations."
 />
 <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
 <div className="flex w-full min-w-0 flex-col gap-1 rounded-lg border border-border-strong bg-surface px-3 py-2 shadow-sm sm:w-auto sm:flex-row sm:items-center sm:gap-2">
 <span className="text-sm font-medium text-text-secondary">Inventory for:</span>
 <select
 value={branchId}
 onChange={(e) => setBranchId(e.target.value)}
 disabled={branches.length === 0}
 className="min-w-0 text-sm font-semibold text-primary border-none bg-transparent p-0 focus:ring-0 cursor-pointer disabled:cursor-not-allowed disabled:text-text-muted"
 >
 {branches.length === 0 ? (
 <option value="">No branches found...</option>
 ) : (
 branches.map(b => (
 <option key={b.id} value={b.id}>{b.name}</option>
 ))
 )}
 </select>
 </div>
 <button onClick={() => { if (branchId) fetchInventory(branchId); else fetchBranches(); }} className="p-2 bg-surface border border-border-strong rounded-lg hover:bg-surface-lavender shadow-sm text-text-secondary transition" title="Refresh">
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
 </svg>
 </button>
 <button
 type="button"
 onClick={() => {
 setScannerMode("ADJUSTMENT");
 setScannerOpen(true);
 }}
 className="px-3 py-2 bg-surface border border-border-strong rounded-lg hover:bg-surface-lavender shadow-sm text-text-primary text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
 title="Open Universal Barcode Scanner for quick lookup or stock adjustment"
 >
 <Barcode size={16} className="text-accent" />
 <span>Scan Barcode</span>
 </button>
 <button
 type="button"
 onClick={() => {
 setScannerMode("RECEIVING");
 setScannerOpen(true);
 }}
 className="px-3.5 py-2 bg-accent hover:bg-accent/90 text-white rounded-lg shadow-sm text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
 title="Scan barcode to receive stock into current branch"
 >
 <PackageCheck size={16} />
 <span>Receive Stock</span>
 </button>
 <button
 type="button"
 onClick={() => setImportModalOpen(true)}
 disabled={!branchId}
 data-tutorial="retail-inventory-actions"
 className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
 >
 <Upload size={15} />
 <span>Import Stock</span>
 </button>
 <button
 type="button"
 onClick={() => void handleExportStock()}
 disabled={!branchId || exportBusy}
 className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
 >
 {exportBusy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
 <span>Export Stock</span>
 </button>
 </div>
 </div>

 {error ? (
 <div className="bg-rose-50 text-rose-700 p-4 rounded-xl border border-rose-100 flex items-center gap-3">
 <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
 </svg>
 <span>{error}</span>
 </div>
 ) : (
 <>
 <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
 <StatCard label="Total Products" value={loading ? "-" : inventory.length} loading={loading} />
 <StatCard label="Total Units" value={loading ? "-" : totalUnits} loading={loading} />
 <StatCard label="Low Stock" value={loading ? "-" : lowStockCount} loading={loading} />
 <StatCard label="Healthy" value={loading ? "-" : `${healthyPercentage}%`} loading={loading} />
 </div>

 <div className="bg-surface rounded-xl shadow-sm border border-border-strong overflow-hidden flex flex-col">
 <div className="p-4 border-b border-border-strong flex flex-col md:flex-row gap-4 items-center justify-between bg-surface-lavender/50">
 <div className="relative w-full md:w-96">
 <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
 <svg className="h-5 w-5 text-text-muted" viewBox="0 0 20 20" fill="currentColor">
 <path fillRule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clipRule="evenodd" />
 </svg>
 </div>
 <input
 type="text"
 placeholder="Search product, SKU or barcode..."
 value={searchQuery}
 onChange={(e) => setSearchQuery(e.target.value)}
 className="pl-10 w-full rounded-lg border-border-strong shadow-sm focus:border-accent focus:ring-accent sm:text-sm text-text-primary bg-surface"
 />
 </div>
 <div className="flex gap-2 w-full md:w-auto overflow-x-auto pb-1 md:pb-0">
 {(["ALL", "IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"] as const).map(filter => (
 <button
 key={filter}
 onClick={() => setStockFilter(filter)}
 className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
 stockFilter === filter
 ? 'bg-primary text-white'
 : 'bg-surface-muted text-text-secondary hover:bg-secondary'
 }`}
 >
 {filter.replace(/_/g, ' ')}
 </button>
 ))}
 </div>
 </div>

 <div className="overflow-x-auto min-h-[400px]">
 {loading ? (
 <div className="p-8 space-y-4">
 {[1,2,3,4,5].map(i => (
 <div key={i} className="animate-pulse flex space-x-4">
 <div className="h-4 bg-secondary rounded w-1/4"></div>
 <div className="h-4 bg-secondary rounded w-1/4"></div>
 <div className="h-4 bg-secondary rounded w-1/4"></div>
 <div className="h-4 bg-secondary rounded w-1/4"></div>
 </div>
 ))}
 </div>
 ) : branches.length === 0 ? (
 <div className="flex flex-col items-center justify-center p-12 text-center h-full">
 <div className="w-16 h-16 rounded-full bg-surface-muted flex items-center justify-center mb-4 text-text-muted">
 <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
 </svg>
 </div>
 <h3 className="text-lg font-semibold text-primary mb-1">No retail branches found</h3>
 <p className="text-text-secondary max-w-md mb-6">You need at least one active branch to manage inventory, track stock levels, and operate POS registers.</p>
 <button onClick={() => router.push('/portal/retail/branches')} className="px-4 py-2 bg-primary text-white font-medium rounded-lg hover:bg-surface-muted transition">
 Set Up Your First Branch
 </button>
 </div>
 ) : filteredItems.length === 0 ? (
 <div className="flex flex-col items-center justify-center p-12 text-center h-full">
 <div className="w-16 h-16 rounded-full bg-surface-muted flex items-center justify-center mb-4 text-text-muted">
 <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
 </svg>
 </div>
 <h3 className="text-lg font-semibold text-primary mb-1">Your inventory is empty</h3>
 <p className="text-text-secondary max-w-sm mb-6">Create products in Catalog to begin tracking stock, or adjust your search filters.</p>
 <button onClick={() => router.push('/portal/retail/catalog')} className="px-4 py-2 bg-primary text-white font-medium rounded-lg hover:bg-surface-muted transition">
 Go to Catalog
 </button>
 </div>
 ) : (
 <>
 {/* Desktop Table */}
 <table data-tutorial="retail-inventory-table" className="hidden md:table min-w-full divide-y divide-slate-200">
 <thead className="bg-surface-lavender">
 <tr>
 <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-text-secondary uppercase tracking-wider">Product</th>
 <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-text-secondary uppercase tracking-wider">Category</th>
 <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-text-secondary uppercase tracking-wider">Stock Level</th>
 <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-text-secondary uppercase tracking-wider">Status</th>
 <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-text-secondary uppercase tracking-wider">Actions</th>
 </tr>
 </thead>
 <tbody className="bg-surface divide-y divide-slate-100">
 {filteredItems.map((item) => {
 const isOutOfStock = item.quantity <= 0;
 const isLowStock = !isOutOfStock && item.quantity <= 10;

 return (
 <tr
 key={item.id}
 className={`hover:bg-surface-lavender transition-colors cursor-pointer ${isOutOfStock ? 'bg-rose-50/30' : ''}`}
 onClick={() => setSelectedItem(item)}
 >
 <td className="px-6 py-4 whitespace-nowrap">
 <div className="flex flex-col">
 <span className="font-semibold text-primary">{item.product.name}</span>
 <span className="text-xs font-mono text-text-secondary">{item.product.sku}</span>
 </div>
 </td>
 <td className="px-6 py-4 whitespace-nowrap">
 <span className="text-sm text-text-secondary">{item.product.category?.name || 'Uncategorized'}</span>
 </td>
 <td className="px-6 py-4 whitespace-nowrap">
 <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
 <span className={`text-lg font-bold w-8 text-right ${isOutOfStock ? 'text-rose-600' : isLowStock ? 'text-amber-600' : 'text-emerald-600'}`}>
 {item.quantity}
 </span>
 <div className="w-24 h-1.5 rounded-full bg-secondary overflow-hidden">
 <div
 className={`h-full ${isOutOfStock ? 'bg-rose-500' : isLowStock ? 'bg-amber-500' : 'bg-emerald-500'}`}
 style={{ width: `${Math.min(100, (item.quantity / 50) * 100)}%` }}
 ></div>
 </div>
 </div>
 </td>
 <td className="px-6 py-4 whitespace-nowrap">
 <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${
 isOutOfStock ? 'bg-rose-100 text-rose-800' :
 isLowStock ? 'bg-amber-100 text-amber-800' :
 'bg-emerald-100 text-emerald-800'
 }`}>
 {isOutOfStock ? 'Out of Stock' : isLowStock ? 'Low Stock' : 'In Stock'}
 </span>
 </td>
 <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
 <button
 onClick={(e) => { e.stopPropagation(); setSelectedItem(item); setIsAdjusting(true); }}
 className="text-accent hover:text-brand-orange bg-surface-orange hover:bg-surface-muted px-3 py-1.5 rounded-lg transition"
 >
 Adjust
 </button>
 </td>
 </tr>
 )
 })}
 </tbody>
 </table>

 {/* Mobile Stacked Cards */}
 <div className="md:hidden flex flex-col divide-y divide-slate-100">
 {filteredItems.map((item) => {
 const isOutOfStock = item.quantity <= 0;
 const isLowStock = !isOutOfStock && item.quantity <= 10;

 return (
 <div
 key={`mobile-${item.id}`}
 className={`p-4 hover:bg-surface-lavender transition-colors cursor-pointer ${isOutOfStock ? 'bg-rose-50/30' : ''}`}
 onClick={() => setSelectedItem(item)}
 >
 <div className="flex justify-between items-start mb-2">
 <div className="flex flex-col">
 <span className="font-semibold text-primary">{item.product.name}</span>
 <span className="text-xs font-mono text-text-secondary">{item.product.sku}</span>
 </div>
 <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium uppercase tracking-wider ${
 isOutOfStock ? 'bg-rose-100 text-rose-800' :
 isLowStock ? 'bg-amber-100 text-amber-800' :
 'bg-emerald-100 text-emerald-800'
 }`}>
 {isOutOfStock ? 'Out of Stock' : isLowStock ? 'Low Stock' : 'In Stock'}
 </span>
 </div>

 <div className="flex justify-between items-end mt-4">
 <div className="flex flex-col">
 <span className="text-xs text-text-secondary mb-1">Stock Level</span>
 <div className="flex items-center gap-2">
 <span className={`text-lg font-bold ${isOutOfStock ? 'text-rose-600' : isLowStock ? 'text-amber-600' : 'text-emerald-600'}`}>
 {item.quantity}
 </span>
 <div className="w-16 h-1.5 rounded-full bg-secondary overflow-hidden">
 <div
 className={`h-full ${isOutOfStock ? 'bg-rose-500' : isLowStock ? 'bg-amber-500' : 'bg-emerald-500'}`}
 style={{ width: `${Math.min(100, (item.quantity / 50) * 100)}%` }}
 ></div>
 </div>
 </div>
 </div>
 <button
 onClick={(e) => { e.stopPropagation(); setSelectedItem(item); setIsAdjusting(true); }}
 className="text-accent font-medium bg-surface-orange px-3 py-1.5 rounded-lg text-sm"
 >
 Adjust
 </button>
 </div>
 </div>
 )
 })}
 </div>
 </>
 )}
 </div>
 </div>
 </>
 )}

 {/* Detail / Adjust Drawer/Modal Overlay */}
 {selectedItem && (
 <div className="fixed inset-0 z-50 flex justify-end bg-surface-muted/50 backdrop-blur-sm transition-opacity">
 <div className="bg-surface w-full max-w-md h-full shadow-2xl flex flex-col animate-in slide-in-from-right duration-300">
 <div className="flex items-start justify-between gap-3 border-b border-border-subtle bg-surface-lavender p-4 sm:p-6">
 <div>
 <h2 className="text-xl font-bold text-primary mb-1">{selectedItem.product.name}</h2>
 <div className="flex items-center gap-2 text-sm text-text-secondary font-mono">
 <span>{selectedItem.product.sku}</span>
 {selectedItem.product.barcode && (
 <>
 <span>•</span>
 <span>{selectedItem.product.barcode}</span>
 </>
 )}
 </div>
 </div>
 <button
 onClick={() => { setSelectedItem(null); setIsAdjusting(false); setAdjSuccess(""); setAdjError(""); }}
 className="p-2 text-text-muted hover:text-text-secondary hover:bg-secondary rounded-full transition"
 >
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </div>

 <div className="flex-1 space-y-6 overflow-y-auto p-4 sm:space-y-8 sm:p-6">
 <div className="flex items-center justify-between p-4 bg-surface-lavender rounded-xl border border-border-strong">
 <span className="text-sm font-medium text-text-secondary">Current Stock</span>
 <span className={`text-3xl font-black ${selectedItem.quantity <= 0 ? 'text-rose-600' : selectedItem.quantity <= 10 ? 'text-amber-600' : 'text-emerald-600'}`}>
 {selectedItem.quantity}
 </span>
 </div>

 {!isAdjusting ? (
 <div className="space-y-6">
 <div>
 <h4 className="text-sm font-semibold text-primary mb-2 uppercase tracking-wider">Product Info</h4>
 <div className="space-y-3 text-sm">
 <div className="flex justify-between border-b border-border-subtle pb-2">
 <span className="text-text-secondary">Category</span>
 <span className="font-medium text-text-primary">{selectedItem.product.category?.name || 'Uncategorized'}</span>
 </div>
 <div className="flex justify-between border-b border-border-subtle pb-2">
 <span className="text-text-secondary">Selling Price</span>
 <span className="font-medium text-text-primary">${(selectedItem.product.sellingPrice / 100).toFixed(2)}</span>
 </div>
 <div className="flex justify-between border-b border-border-subtle pb-2">
 <span className="text-text-secondary">Last Updated</span>
 <span className="font-medium text-text-primary">{new Date(selectedItem.updatedAt).toLocaleString()}</span>
 </div>
 </div>
 </div>

 <div className="bg-surface-orange rounded-xl p-4 border border-brand-orange">
 <h4 className="text-sm font-semibold text-accent mb-1">Need to modify stock?</h4>
 <p className="text-xs text-brand-orange mb-3">Record a manual stock adjustment, return, or damage claim.</p>
 <button
 onClick={() => setIsAdjusting(true)}
 className="w-full py-2 bg-accent text-white font-medium rounded-lg hover:bg-accent transition shadow-sm"
 >
 Adjust Stock
 </button>
 </div>

 {/* Stock Movement Ledger History */}
 <div>
 <h4 className="text-sm font-semibold text-primary mb-3 uppercase tracking-wider">Movement History</h4>
 {movementsLoading ? (
 <div className="p-4 text-xs text-text-muted animate-pulse">Loading stock ledger history...</div>
 ) : movements.length === 0 ? (
 <div className="p-4 bg-surface-lavender rounded-xl text-xs text-text-secondary text-center border border-border-subtle">
 No movement history recorded yet.
 </div>
 ) : (
 <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
 {movements.map((m: any) => (
 <div key={m.id} className="p-3 bg-surface-lavender rounded-xl border border-border-subtle text-xs flex justify-between items-center">
 <div>
 <div className="font-bold text-text-primary flex items-center gap-1.5">
 <span className={`w-2 h-2 rounded-full ${m.quantity > 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}></span>
 {m.type} {m.reason ? `(${m.reason})` : ''}
 </div>
 <p className="text-[10px] text-text-muted mt-0.5">{new Date(m.createdAt).toLocaleString()}</p>
 </div>
 <span className={`font-mono font-bold text-sm ${m.quantity > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
 {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
 </span>
 </div>
 ))}
 </div>
 )}
 </div>
 </div>
 ) : (
 <form onSubmit={handleAdjustSubmit} className="space-y-6">
 {adjSuccess ? (
 <div className="bg-emerald-50 text-emerald-800 p-6 rounded-xl border border-emerald-200 text-center space-y-2 animate-in zoom-in duration-300">
 <div className="mx-auto w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mb-3">
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 </div>
 <h4 className="font-bold text-lg">Stock Updated</h4>
 <p className="text-sm">{adjSuccess}</p>
 </div>
 ) : (
 <>
 {adjError && (
 <div className="p-3 bg-rose-50 text-rose-700 rounded-lg text-sm border border-rose-100">
 {adjError}
 </div>
 )}

 <div className="space-y-4">
 <div>
 <label className="block text-sm font-medium text-text-primary mb-2">Adjustment Type</label>
 <div className="grid grid-cols-2 gap-2">
 <button
 type="button"
 onClick={() => setAdjType("ADD")}
 className={`py-2 px-4 text-sm font-medium rounded-lg border transition-colors ${adjType === "ADD" ? 'bg-primary text-white border-brand-navy' : 'bg-surface text-text-secondary border-border-strong hover:bg-surface-lavender'}`}
 >
 Add Stock
 </button>
 <button
 type="button"
 onClick={() => setAdjType("REMOVE")}
 className={`py-2 px-4 text-sm font-medium rounded-lg border transition-colors ${adjType === "REMOVE" ? 'bg-rose-600 text-white border-rose-600' : 'bg-surface text-text-secondary border-border-strong hover:bg-surface-lavender'}`}
 >
 Remove Stock
 </button>
 </div>
 </div>

 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">Quantity to {adjType === "ADD" ? "Add" : "Remove"}</label>
 <input
 required
 type="number"
 min="1"
 value={adjQty}
 onChange={e => setAdjQty(e.target.value)}
 className="w-full rounded-lg border-border-strong shadow-sm focus:border-accent focus:ring-accent sm:text-sm"
 />
 </div>

 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">Reason</label>
 <select
 required
 value={adjReason}
 onChange={e => setAdjReason(e.target.value)}
 className="w-full rounded-lg border-border-strong shadow-sm focus:border-accent focus:ring-accent sm:text-sm"
 >
 <option value="">Select a reason...</option>
 {adjType === "ADD" ? (
 <>
 <option value="STOCK_RECEIPT">Stock Receipt (New Delivery)</option>
 <option value="RETURN">Customer Return</option>
 <option value="INVENTORY_COUNT">Inventory Count Correction</option>
 </>
 ) : (
 <>
 <option value="DAMAGE">Damaged / Spoiled</option>
 <option value="THEFT">Theft / Loss</option>
 <option value="INVENTORY_COUNT">Inventory Count Correction</option>
 </>
 )}
 </select>
 </div>
 </div>

 <div className="bg-surface-muted rounded-lg p-4 border border-border-strong">
 <div className="flex justify-between items-center text-sm mb-1">
 <span className="text-text-secondary">Current</span>
 <span className="font-medium">{selectedItem.quantity}</span>
 </div>
 <div className="flex justify-between items-center text-sm mb-1 text-text-secondary">
 <span>Adjustment</span>
 <span>{adjType === "ADD" ? "+" : "-"}{parseInt(adjQty) || 0}</span>
 </div>
 <div className="pt-2 mt-2 border-t border-border-strong flex justify-between items-center font-bold">
 <span className="text-text-primary">Projected Stock</span>
 <span className={((selectedItem.quantity) + (adjType === "ADD" ? (parseInt(adjQty)||0) : -(parseInt(adjQty)||0))) < 0 ? 'text-rose-600' : 'text-primary'}>
 {(selectedItem.quantity) + (adjType === "ADD" ? (parseInt(adjQty)||0) : -(parseInt(adjQty)||0))}
 </span>
 </div>
 </div>

 <div className="flex flex-col gap-3 border-t border-border-subtle pt-4 sm:flex-row">
 <button
 type="button"
 onClick={() => setIsAdjusting(false)}
 className="flex-1 py-2.5 bg-surface border border-border-strong text-text-primary font-medium rounded-lg hover:bg-surface-lavender transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={adjLoading || ((selectedItem.quantity) + (adjType === "ADD" ? (parseInt(adjQty)||0) : -(parseInt(adjQty)||0))) < 0}
 className="flex-1 py-2.5 bg-accent text-white font-medium rounded-lg hover:bg-accent transition disabled:opacity-50 shadow-sm"
 >
 {adjLoading ? 'Applying...' : 'Apply Adjustment'}
 </button>
 </div>
 </>
 )}
 </form>
 )}
 </div>
 </div>
 </div>
 )}

 {/* 1. Universal Barcode Scanner Modal */}
 {scannerOpen && (
 <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
 <div className="w-full max-w-lg">
 <UniversalBarcodeScanner
 branchId={branchId}
 mode={scannerMode === "RECEIVING" ? "RECEIVING" : "INVENTORY"}
 title={scannerMode === "RECEIVING" ? "Receive Stock — Barcode Scanner" : "Inventory Barcode Scanner"}
 description="Scan product barcode to adjust stock or receive inventory."
 onProductFound={handleProductScanned}
 onRegisterProduct={handleOpenRegister}
 onClose={() => setScannerOpen(false)}
 />
 </div>
 </div>
 )}

 {/* 2. Stock Receiving Modal */}
 {receivingModalOpen && (
 <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
 <div className="w-full max-w-md bg-surface rounded-2xl shadow-2xl border border-border-strong max-h-[90vh] flex flex-col overflow-hidden">
 <div className="shrink-0 px-6 py-4 border-b border-border-strong flex justify-between items-center bg-surface">
 <div className="flex items-center gap-2.5">
 <div className="p-2 bg-emerald-500/10 text-emerald-600 rounded-xl">
 <PackageCheck size={20} />
 </div>
 <div>
 <h3 className="font-bold text-base text-primary">Receive Stock</h3>
 <p className="text-xs text-text-secondary">Branch: {branches.find(b => b.id === branchId)?.name || "Current Branch"}</p>
 </div>
 </div>
 <button
 type="button"
 onClick={() => { setReceivingModalOpen(false); setReceivingProduct(null); }}
 className="p-1.5 text-text-muted hover:text-text-primary rounded-lg transition"
 >
 <X size={18} />
 </button>
 </div>

 <form onSubmit={handleConfirmReceiving} className="flex flex-col flex-1 min-h-0 overflow-hidden">
 <div className="flex-1 overflow-y-auto p-6 space-y-4">
 {receivingError && (
 <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs flex items-center gap-2">
 <AlertCircle size={16} />
 <span>{receivingError}</span>
 </div>
 )}
 {receivingSuccess && (
 <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl text-xs flex items-center gap-2">
 <CheckCircle2 size={16} />
 <span>{receivingSuccess}</span>
 </div>
 )}

 {receivingProduct && (
 <div className="p-3 bg-surface-muted/60 border border-border-subtle rounded-xl flex items-center justify-between">
 <div>
 <p className="text-sm font-bold text-primary">{receivingProduct.name}</p>
 <p className="text-xs font-mono text-text-secondary">SKU: {receivingProduct.sku} {receivingProduct.barcode && `• ${receivingProduct.barcode}`}</p>
 </div>
 <div className="text-right">
 <span className="text-xs text-text-muted">Current Stock:</span>
 <p className="text-sm font-bold text-primary">{receivingProduct.quantity} units</p>
 </div>
 </div>
 )}

 <div>
 <label className="block text-xs font-semibold text-primary mb-1">Quantity Received *</label>
 <input
 type="number"
 required
 min="1"
 step="1"
 value={receivingQty}
 onChange={(e) => setReceivingQty(e.target.value)}
 className="w-full px-3.5 py-2 bg-surface border border-border-strong rounded-xl text-sm font-semibold text-primary focus:ring-2 focus:ring-accent/20 focus:border-accent"
 placeholder="e.g. 50"
 />
 </div>

 <div>
 <label className="block text-xs font-semibold text-primary mb-1">PO / Delivery Reference</label>
 <input
 type="text"
 value={receivingRef}
 onChange={(e) => setReceivingRef(e.target.value)}
 className="w-full px-3.5 py-2 bg-surface border border-border-strong rounded-xl text-sm text-primary focus:ring-2 focus:ring-accent/20 focus:border-accent"
 placeholder="e.g. PO-2026-0042"
 />
 </div>

 <div>
 <label className="block text-xs font-semibold text-primary mb-1">Receiving Notes</label>
 <textarea
 rows={2}
 value={receivingNotes}
 onChange={(e) => setReceivingNotes(e.target.value)}
 className="w-full px-3.5 py-2 bg-surface border border-border-strong rounded-xl text-sm text-primary focus:ring-2 focus:ring-accent/20 focus:border-accent"
 placeholder="e.g. Delivered via courier, cartons intact"
 />
 </div>
 </div>

 <div className="shrink-0 px-6 py-4 border-t border-border-strong bg-surface flex justify-end gap-3 z-10">
 <button
 type="button"
 onClick={() => { setReceivingModalOpen(false); setReceivingProduct(null); }}
 className="px-4 py-2 border border-border-strong text-text-secondary rounded-xl text-xs font-semibold hover:bg-surface-muted transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={receivingLoading || !receivingProduct}
 className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold transition disabled:opacity-50 flex items-center gap-1.5 shadow-sm"
 >
 {receivingLoading ? <Loader2 size={14} className="animate-spin" /> : <PackageCheck size={14} />}
 <span>Confirm Receiving</span>
 </button>
 </div>
 </form>
 </div>
 </div>
 )}

 {/* 3. Product Registration Modal */}
 {registerModalOpen && (
 <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
 <div className="w-full max-w-md bg-surface rounded-2xl shadow-2xl border border-border-strong max-h-[90vh] flex flex-col overflow-hidden">
 <div className="shrink-0 px-6 py-4 border-b border-border-strong flex justify-between items-center bg-surface">
 <div className="flex items-center gap-2.5">
 <div className="p-2 bg-accent/10 text-accent rounded-xl">
 <PackagePlus size={20} />
 </div>
 <div>
 <h3 className="font-bold text-base text-primary">Register New Product</h3>
 <p className="text-xs text-text-secondary">Pre-filled with scanned barcode</p>
 </div>
 </div>
 <button
 type="button"
 onClick={() => setRegisterModalOpen(false)}
 className="p-1.5 text-text-muted hover:text-text-primary rounded-lg transition"
 >
 <X size={18} />
 </button>
 </div>

 <form onSubmit={handleConfirmRegistration} className="flex flex-col flex-1 min-h-0 overflow-hidden">
 <div className="flex-1 overflow-y-auto p-6 space-y-4">
 {registerError && (
 <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs flex items-center gap-2">
 <AlertCircle size={16} />
 <span>{registerError}</span>
 </div>
 )}
 {registerSuccess && (
 <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl text-xs flex items-center gap-2">
 <CheckCircle2 size={16} />
 <span>{registerSuccess}</span>
 </div>
 )}

 <div>
 <label className="block text-xs font-semibold text-primary mb-1">Barcode *</label>
 <input
 type="text"
 required
 value={registerBarcode}
 onChange={(e) => setRegisterBarcode(e.target.value)}
 className="w-full px-3.5 py-2 bg-surface border border-border-strong rounded-xl text-sm font-mono text-primary focus:ring-2 focus:ring-accent/20 focus:border-accent"
 placeholder="e.g. 9312345001021"
 />
 </div>

 <div>
 <label className="block text-xs font-semibold text-primary mb-1">Product Name *</label>
 <input
 type="text"
 required
 value={registerName}
 onChange={(e) => setRegisterName(e.target.value)}
 className="w-full px-3.5 py-2 bg-surface border border-border-strong rounded-xl text-sm font-semibold text-primary focus:ring-2 focus:ring-accent/20 focus:border-accent"
 placeholder="e.g. Premium Thermal Travel Mug 500ml"
 />
 </div>

 <div>
 <label className="block text-xs font-semibold text-primary mb-1">SKU *</label>
 <input
 type="text"
 required
 value={registerSku}
 onChange={(e) => setRegisterSku(e.target.value)}
 className="w-full px-3.5 py-2 bg-surface border border-border-strong rounded-xl text-sm font-mono text-primary focus:ring-2 focus:ring-accent/20 focus:border-accent"
 placeholder="e.g. MUG-BLK-500"
 />
 </div>

 <div>
 <label className="block text-xs font-semibold text-primary mb-1">Selling Price (AUD $) *</label>
 <input
 type="number"
 required
 min="0.01"
 step="0.01"
 value={registerPrice}
 onChange={(e) => setRegisterPrice(e.target.value)}
 className="w-full px-3.5 py-2 bg-surface border border-border-strong rounded-xl text-sm font-semibold text-primary focus:ring-2 focus:ring-accent/20 focus:border-accent"
 placeholder="29.95"
 />
 </div>

 <div>
 <label className="block text-xs font-semibold text-primary mb-1">Initial Stock for Current Branch</label>
 <input
 type="number"
 min="0"
 step="1"
 value={registerInitialStock}
 onChange={(e) => setRegisterInitialStock(e.target.value)}
 className="w-full px-3.5 py-2 bg-surface border border-border-strong rounded-xl text-sm text-primary focus:ring-2 focus:ring-accent/20 focus:border-accent"
 placeholder="10"
 />
 </div>
 </div>

 <div className="shrink-0 px-6 py-4 border-t border-border-strong bg-surface flex justify-end gap-3 z-10">
 <button
 type="button"
 onClick={() => setRegisterModalOpen(false)}
 className="px-4 py-2 border border-border-strong text-text-secondary rounded-xl text-xs font-semibold hover:bg-surface-muted transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={registerLoading}
 className="px-4 py-2 bg-accent hover:bg-accent/90 text-white rounded-xl text-xs font-semibold transition disabled:opacity-50 flex items-center gap-1.5 shadow-sm"
 >
 {registerLoading ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
 <span>Register Product</span>
 </button>
 </div>
 </form>
 </div>
 </div>
 )}
 <StockImportModal
 open={importModalOpen}
 branchId={branchId}
 branchName={branches.find((b) => b.id === branchId)?.name || ""}
 onClose={() => setImportModalOpen(false)}
 onImported={() => {
 if (branchId) void fetchInventory(branchId);
 }}
 />
 </div>
 );
}

export default function InventoryWorkspace() {
 return (
 <RetailGuard requirePermissions={['INVENTORY_VIEW']}>
 <InventoryWorkspaceContent />
 </RetailGuard>
 );
}
