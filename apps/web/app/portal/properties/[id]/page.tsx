'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';

import { SafeImage } from '../../../../components/ui/SafeImage';
import PageHeader from '@/components/ui/PageHeader';
import StatusBadge from '@/components/ui/StatusBadge';
import LocationPicker from '@/components/ui/LocationPicker';
import { LocationAutocomplete, LocationResult } from '@/components/location/LocationAutocomplete';
import { getAccessToken, clearAuth, buildAuthHeaders, hasBrowserAuth } from '@/utils/auth';

import { getApiUrl, handleApiError } from '@/utils/api';
import HierarchyManager from './HierarchyManager';
import ResidentManager from './ResidentManager';
import HouseRulesManager from './HouseRulesManager';
import { buildUpdatePropertyPayload } from './property-update-payload';

export default function AccommodationManagementPage() {
 const router = useRouter();
 const onAuthError = () => { clearAuth(); router.replace('/login'); };
 const params = useParams();
 const id = params.id as string;
 const [property, setProperty] = useState<any>(null);
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState('');
 const [toast, setToast] = useState('');
 const [submitConfirm, setSubmitConfirm] = useState(false);
 const [unpublishConfirm, setUnpublishConfirm] = useState(false);
 const [publishConfirm, setPublishConfirm] = useState(false);

 // Forms
 const [newRoom, setNewRoom] = useState({ name: '', description: '', price: '', inventory: '' });
 const [availDate, setAvailDate] = useState('');
 const [availCount, setAvailCount] = useState('');
 const [isSubmitting, setIsSubmitting] = useState(false);
 const [isEditingProp, setIsEditingProp] = useState(false);
 const [editPropForm, setEditPropForm] = useState<any>({ name: '', address: '', postcode: '', lat: '', lng: '', description: '', showContactDetails: false });
 const [allAmenities, setAllAmenities] = useState<any[]>([]);
 const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
 const [isEditingAmenities, setIsEditingAmenities] = useState(false);
 const [states, setStates] = useState<any[]>([]);
 const [cities, setCities] = useState<any[]>([]);
 const [suburbs, setSuburbs] = useState<any[]>([]);
 const [selectedStateId, setSelectedStateId] = useState('');
 const [selectedCityId, setSelectedCityId] = useState('');
 const [statesLoading, setStatesLoading] = useState(true);
 const [citiesLoading, setCitiesLoading] = useState(false);
 const [suburbsLoading, setSuburbsLoading] = useState(false);
 const [isManualLocation, setIsManualLocation] = useState(false);
 const latestGeocodeReq = useRef(0);


 useEffect(() => {
 fetch(`${getApiUrl()}/api/v1/locations/amenities`)
 .then(res => res.json())
 .then(data => setAllAmenities(data))
 .catch(err => console.log('Failed to load amenities. Ensure API is running.', err.message));

 fetch(`${getApiUrl()}/api/v1/locations/states`)
 .then(res => res.json())
 .then(data => { setStates(data); setStatesLoading(false); })
 .catch(() => setStatesLoading(false));
 }, []);

 const fetchProperty = async () => {
 const token = getAccessToken();
 if (!hasBrowserAuth()) return;

 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}`, {
 headers: buildAuthHeaders()
 });
 const status = await handleApiError(res, onAuthError);
 if (status === 'ok') {
 const data = await res.json();
 setProperty(data);
 setEditPropForm({
 name: data.name, address: data.address, postcode: data.postcode,
 lat: data.lat, lng: data.lng, description: data.description,
 suburbId: data.suburbId || data.suburb?.id || '',
 propertyType: data.propertyType || '',
 offeringType: data.offeringType || '',
 furnishingType: data.furnishingType || '',
 availableFrom: data.availableFrom ? new Date(data.availableFrom).toISOString().split('T')[0] : '',
 minimumStay: data.minimumStay || '',
 maximumStay: data.maximumStay || '',
 maximumOccupancy: data.maximumOccupancy || '',
 pricePerWeek: data.roomTypes?.[0]?.pricePerWeek ? (data.roomTypes[0].pricePerWeek / 100).toString() : '',
 bedrooms: data.configuration?.bedrooms ?? '',
 bathrooms: data.configuration?.bathrooms ?? '',
 parkingSpaces: data.configuration?.parkingSpaces ?? '',
 showContactDetails: data.showContactDetails || false,
 });
 setSelectedAmenities(data.amenities?.map((a: any) => a.amenityId) || []);

 if (data.suburb?.city?.stateId) setSelectedStateId(data.suburb.city.stateId);
 if (data.suburb?.cityId) setSelectedCityId(data.suburb.cityId);

 if (data.suburb?.city?.stateId) {
 fetch(`${getApiUrl()}/api/v1/locations/cities?stateId=${data.suburb.city.stateId}`)
 .then(r => r.json())
 .then(cData => setCities(Array.isArray(cData) ? cData : []));
 }
 if (data.suburb?.cityId) {
 fetch(`${getApiUrl()}/api/v1/locations/suburbs?cityId=${data.suburb.cityId}`)
 .then(r => r.json())
 .then(sData => setSuburbs(Array.isArray(sData) ? sData : []));
 }
 } else {
 setError('Failed to fetch property');
 }
 } catch (err: any) {
 setError(err.message);
 } finally {
 setLoading(false);
 }
 };

 useEffect(() => {
 fetchProperty();
 }, [id]);

 const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
 const file = e.target.files?.[0];
 if (!file) return;

 const token = getAccessToken();
 const formData = new FormData();
 formData.append('file', file);

 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}/media`, {
 method: 'POST',
 headers: buildAuthHeaders(),
 body: formData
 });
 const status = await handleApiError(res, onAuthError);
 if (status === 'ok') {
 setToast('Image uploaded successfully');
 setTimeout(() => setToast(''), 3000);
 } else {
 const err = await res.json();
 setError(err.message || 'Upload failed');
 }
 fetchProperty();
 } catch (err) {
 console.error(err);
 setError('Upload failed');
 }
 };


 const handleStateChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
 const stateId = e.target.value;
 setSelectedStateId(stateId);
 setSelectedCityId('');
 setEditPropForm((prev: any) => ({ ...prev, suburbId: '', postcode: '' }));
 setSuburbs([]);
 setIsManualLocation(true);
 if (!stateId) { setCities([]); return; }
 setCitiesLoading(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/locations/cities?stateId=${stateId}`);
 const data = await res.json();
 setCities(Array.isArray(data) ? data : []);
 } catch (err) {} finally { setCitiesLoading(false); }
 };

 const handleCityChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
 const cityId = e.target.value;
 setSelectedCityId(cityId);
 setEditPropForm((prev: any) => ({ ...prev, suburbId: '', postcode: '' }));
 setIsManualLocation(true);
 if (!cityId) { setSuburbs([]); return; }
 setSuburbsLoading(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/locations/suburbs?cityId=${cityId}`);
 const data = await res.json();
 setSuburbs(Array.isArray(data) ? data : []);
 } catch (err) {} finally { setSuburbsLoading(false); }
 };

 const handleSuburbChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
 const sId = e.target.value;
 setIsManualLocation(true);
 const selectedSuburb = suburbs.find(s => s.id === sId);
 setEditPropForm((prev: any) => {
 const next = { ...prev, suburbId: sId };
 if (selectedSuburb) {
 if (selectedSuburb.postcode) next.postcode = selectedSuburb.postcode;
 // Since we just set it to true, we know it's a manual location change.
 // We do NOT want to overwrite the map coordinates with generic suburb coordinates here,
 // because the user might have placed a precise pin.
 }
 return next;
 });
 };

 const handleLocationChange = async (lat: number, lng: number, locationResult?: any) => {
 setIsManualLocation(false);
 setEditPropForm((prev: any) => ({ ...prev, lat: String(lat), lng: String(lng) }));
 setError('');

 const reqId = Date.now();
 latestGeocodeReq.current = reqId;

 if (locationResult && locationResult.suburb) {
 try {
 const url = new URL(`${getApiUrl()}/api/v1/locations/match`);
 url.searchParams.append('suburb', locationResult.suburb);
 if (locationResult.city) url.searchParams.append('city', locationResult.city);

 const res = await fetch(url.toString());
 if (res.ok) {
 const match = await res.json();
 if (latestGeocodeReq.current !== reqId) return;

 setSelectedStateId(match.stateId);
 setSelectedCityId(match.cityId);
 setCities([{ id: match.cityId, name: match.city }]);
 setSuburbs([{ id: match.suburbId, name: match.suburb }]);

 setEditPropForm((prev: any) => ({
 ...prev,
 suburbId: match.suburbId,
 postcode: locationResult.postcode || match.postcode || prev.postcode
 }));
 return; // Skip Nominatim reverse geocoding
 }
 } catch (err) {
 console.log('[Location] Failed to match location to database, falling back to reverse geocode', err);
 }
 }

 try {
 const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&addressdetails=1`);
 if (!res.ok) throw new Error('Geocoding failed');
 const data = await res.json();

 if (latestGeocodeReq.current !== reqId) return;

 if (data && data.address) {
 if (data.address.country_code !== 'au') {
 setError("Couldn't automatically detect the location. Please select it manually.");
 return;
 }

 const stateName = data.address.state;
 if (stateName) {
 const matchedState = states.find(s =>
 s.name.toLowerCase() === stateName.trim().toLowerCase() ||
 s.code.toLowerCase() === stateName.trim().toLowerCase() ||
 stateName.trim().toLowerCase().includes(s.name.toLowerCase())
 );

 if (matchedState) {
 setSelectedStateId(matchedState.id);

 setCitiesLoading(true);
 const cityRes = await fetch(`${getApiUrl()}/api/v1/locations/cities?stateId=${matchedState.id}`);
 const cityData = await cityRes.json();
 const loadedCities = Array.isArray(cityData) ? cityData : [];
 setCities(loadedCities);
 setCitiesLoading(false);

 if (latestGeocodeReq.current !== reqId) return;

 let matchedCity: any = null;
 let matchedSuburb: any = null;

 const cityName = data.address.city || data.address.town || data.address.municipality || data.address.locality || data.address.village;
 if (cityName) {
 matchedCity = loadedCities.find((c: any) =>
 c.name.toLowerCase() === cityName.trim().toLowerCase() ||
 cityName.trim().toLowerCase().includes(c.name.toLowerCase())
 );
 }

 if (matchedCity) {
 setSelectedCityId(matchedCity.id);

 setSuburbsLoading(true);
 const suburbRes = await fetch(`${getApiUrl()}/api/v1/locations/suburbs?cityId=${matchedCity.id}`);
 const suburbData = await suburbRes.json();
 const loadedSuburbs = Array.isArray(suburbData) ? suburbData : [];
 setSuburbs(loadedSuburbs);
 setSuburbsLoading(false);

 if (latestGeocodeReq.current !== reqId) return;

 const suburbName = data.address.suburb || data.address.neighbourhood || data.address.locality || data.address.village || data.address.hamlet;
 if (suburbName) {
 matchedSuburb = loadedSuburbs.find((s: any) =>
 s.name.toLowerCase() === suburbName.trim().toLowerCase() ||
 suburbName.trim().toLowerCase().includes(s.name.toLowerCase())
 );
 }
 }

 // FALLBACK TO GEOGRAPHIC DISTANCE RESOLUTION
 if (!matchedSuburb) {
 try {
 const nearestRes = await fetch(`${getApiUrl()}/api/v1/locations/nearest?lat=${lat}&lng=${lng}&stateId=${matchedState.id}`);
 if (nearestRes.ok) {
 const nearestData = await nearestRes.json();
 if (nearestData && nearestData.id) {
 if (nearestData.cityId) {
 matchedCity = loadedCities.find((c: any) => c.id === nearestData.cityId);
 if (matchedCity) {
 setSelectedCityId(matchedCity.id);
 setSuburbsLoading(true);
 const suburbRes = await fetch(`${getApiUrl()}/api/v1/locations/suburbs?cityId=${matchedCity.id}`);
 const loadedSuburbs = await suburbRes.json();
 setSuburbs(loadedSuburbs);
 setSuburbsLoading(false);
 matchedSuburb = nearestData;
 }
 } else {
 matchedSuburb = nearestData;
 setSelectedCityId('');
 setSuburbs([nearestData]);
 }
 }
 }
 } catch (e) { console.log('[Location] Fallback resolution failed', e); }
 }

 if (latestGeocodeReq.current !== reqId) return;

 if (matchedSuburb) {
 setEditPropForm((prev: any) => ({
 ...prev,
 suburbId: matchedSuburb.id,
 postcode: data.address.postcode || matchedSuburb.postcode || prev.postcode
 }));
 } else if (matchedCity) {
 setEditPropForm((prev: any) => ({ ...prev, suburbId: '', postcode: data.address.postcode || prev.postcode }));
 } else {
 setSelectedCityId('');
 setSuburbs([]);
 setEditPropForm((prev: any) => ({ ...prev, suburbId: '', postcode: data.address.postcode || prev.postcode }));
 }
 } else {
 setSelectedStateId('');
 setCities([]);
 setSelectedCityId('');
 setSuburbs([]);
 setEditPropForm((prev: any) => ({ ...prev, suburbId: '', postcode: data.address.postcode || prev.postcode }));
 }
 }
 }
 } catch (err) {
 if (latestGeocodeReq.current === reqId) {
 setError("Couldn't automatically detect the location. Please select it manually.");
 }
 }
 };

 const handleUpdateProperty = async (e: React.FormEvent) => {
 e.preventDefault();
 setIsSubmitting(true);
 try {
 const payload = buildUpdatePropertyPayload(editPropForm);
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}`, {
 method: 'PUT',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify(payload)
 });
 if (await handleApiError(res, onAuthError) === 'ok') {
 setToast('Property updated successfully');
 setIsEditingProp(false);
 fetchProperty();
 } else {
 setError((await res.json()).message || 'Update failed');
 }
 } catch (err) { setError('Update failed'); } finally { setIsSubmitting(false); }
 };

 const handleDeleteRoom = async (roomId: string) => {
 if (!confirm('Are you sure you want to delete this room type?')) return;
 const token = getAccessToken();
 setIsSubmitting(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}/rooms/${roomId}`, {
 method: 'DELETE',
 headers: buildAuthHeaders()
 });
 if (await handleApiError(res, onAuthError) === 'ok') {
 setToast('Room deleted successfully');
 fetchProperty();
 } else {
 setError((await res.json()).message || 'Delete failed');
 }
 } catch (err) { setError('Delete failed'); } finally { setIsSubmitting(false); }
 };

 const handleUpdateAmenities = async () => {
 const token = getAccessToken();
 setIsSubmitting(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}/amenities`, {
 method: 'PUT',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify({ amenities: selectedAmenities })
 });
 if (await handleApiError(res, onAuthError) === 'ok') {
 setToast('Amenities updated');
 setIsEditingAmenities(false);
 fetchProperty();
 } else {
 setError((await res.json()).message || 'Failed to update amenities');
 }
 } catch (err) { setError('Failed to update amenities'); } finally { setIsSubmitting(false); }
 };

 const handleCreateRoom = async (e: React.FormEvent) => {
 e.preventDefault();
 const token = getAccessToken();
 setIsSubmitting(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}/rooms`, {
 method: 'POST',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify({
 name: newRoom.name,
 description: newRoom.description,
 pricePerWeek: Math.round(parseFloat(newRoom.price) * 100), // convert to cents
 inventory: parseInt(newRoom.inventory)
 })
 });
 const status = await handleApiError(res, onAuthError);
 if (status === 'ok') {
 setNewRoom({ name: '', description: '', price: '', inventory: '' });
 setToast('Room created successfully');
 setTimeout(() => setToast(''), 3000);
 fetchProperty();
 } else {
 const err = await res.json();
 setError(Array.isArray(err.message) ? err.message.join(', ') : err.message);
 }
 } catch (err) {
 console.error(err);
 setError('Failed to create room');
 } finally { setIsSubmitting(false); }
 };

 const handleUpdateAvailability = async (roomId: string) => {
 if (!availDate || !availCount) return setError('Date and count required');
 const token = getAccessToken();
 setIsSubmitting(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}/rooms/${roomId}/availability`, {
 method: 'PUT',
 headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
 body: JSON.stringify({
 date: availDate,
 available: parseInt(availCount)
 })
 });
 const status = await handleApiError(res, onAuthError);
 if (status === 'ok') {
 setAvailDate('');
 setAvailCount('');
 setToast('Availability updated');
 setTimeout(() => setToast(''), 3000);
 fetchProperty();
 } else {
 const err = await res.json();
 setError(Array.isArray(err.message) ? err.message.join(', ') : err.message);
 }
 } catch (err) {
 console.error(err);
 setError('Failed to update availability');
 } finally { setIsSubmitting(false); }
 };

 const handleSubmitReview = async () => {
 const token = getAccessToken();
 setIsSubmitting(true);
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}/submit`, {
 method: 'POST',
 headers: buildAuthHeaders()
 });
 const status = await handleApiError(res, onAuthError);
 if (status === 'ok') {
 setToast('Property submitted for review!');
 setSubmitConfirm(false);
 setTimeout(() => setToast(''), 3000);
 fetchProperty();
 } else {
 const err = await res.json();
 setError(err.message);
 setSubmitConfirm(false);
 }
 } catch (err) {
 console.error(err);
 setError('Failed to submit');
 setSubmitConfirm(false);
 } finally { setIsSubmitting(false); }
 };

 const handleUnpublishProperty = async () => {
 if (isSubmitting) return;
 setIsSubmitting(true);
 setError('');
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}/unpublish`, {
 method: 'POST',
 headers: buildAuthHeaders()
 });
 const status = await handleApiError(res, onAuthError);
 if (status === 'ok') {
 setToast('Property unpublished. It is no longer publicly visible.');
 setUnpublishConfirm(false);
 setTimeout(() => setToast(''), 4000);
 fetchProperty();
 } else {
 const err = await res.json();
 setError(err.message || 'Failed to unpublish property');
 setUnpublishConfirm(false);
 }
 } catch (err) {
 console.error(err);
 setError('Failed to unpublish property');
 setUnpublishConfirm(false);
 } finally {
 setIsSubmitting(false);
 }
 };

 const handlePublishProperty = async () => {
 if (isSubmitting) return;
 setIsSubmitting(true);
 setError('');
 try {
 const res = await fetch(`${getApiUrl()}/api/v1/properties/my/${id}/publish`, {
 method: 'POST',
 headers: buildAuthHeaders()
 });
 const status = await handleApiError(res, onAuthError);
 if (status === 'ok') {
 const updated = await res.json();
 setToast(
 updated?.status === 'PUBLISHED'
 ? 'Property published and is now publicly visible.'
 : 'Property submitted for admin review.'
 );
 setPublishConfirm(false);
 setTimeout(() => setToast(''), 4000);
 fetchProperty();
 } else {
 const err = await res.json();
 setError(err.message || 'Failed to publish property');
 setPublishConfirm(false);
 }
 } catch (err) {
 console.error(err);
 setError('Failed to publish property');
 setPublishConfirm(false);
 } finally {
 setIsSubmitting(false);
 }
 };

 if (loading) return <div className="p-12 text-center">Loading...</div>;
 if (error) return <div className="p-12 text-center text-red-600">{error}</div>;
 if (!property) return null;

 const isPending = property.status === 'PENDING_APPROVAL';
 const isPublished = property.status === 'PUBLISHED';
 const isUnlisted = property.status === 'UNLISTED';
 const isDraft = property.status === 'DRAFT';
 const canEditProperty = isDraft || isUnlisted;

 return (
 <>
 <PageHeader title={property.name} description={`${property.address}, ${property.suburb.name}`} onBack={() => router.push('/portal')} />
 <div className="max-w-5xl mx-auto py-6">
 <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-center mb-8">
 <div>
 <h1 className="text-3xl font-medium text-primary font-outfit">{property.name}</h1>
 <p className="text-text-secondary">{property.address}, {property.suburb.name}</p>
 </div>
 <div className="flex flex-wrap items-center gap-3">
 <StatusBadge status={property.status} />
 {canEditProperty && !isEditingProp && (
 <button onClick={() => setIsEditingProp(true)} className="bg-surface border border-border-strong text-text-primary px-4 py-2 rounded-md hover:bg-surface-muted text-sm">
 Edit Details
 </button>
 )}
 {isDraft && (
 <div className="relative">
 <button disabled={isSubmitting} onClick={() => setSubmitConfirm(true)} className="bg-accent text-white px-4 py-2 rounded-md hover:bg-accent text-sm disabled:opacity-50">
 Submit for Review
 </button>
 {submitConfirm && (
 <div className="absolute right-0 top-full mt-2 w-72 bg-surface border shadow-lg rounded-xl p-4 z-10">
 <h3 className="font-semibold text-sm mb-2">Submit for Review?</h3>
 <p className="text-xs text-text-secondary mb-4">You will not be able to edit it while pending.</p>
 <div className="flex gap-2 justify-end">
 <button disabled={isSubmitting} onClick={() => setSubmitConfirm(false)} className="text-xs px-3 py-1 text-text-secondary disabled:opacity-50">Cancel</button>
 <button disabled={isSubmitting} onClick={handleSubmitReview} className="text-xs px-3 py-1 bg-accent text-white rounded disabled:opacity-50">
 {isSubmitting ? 'Submitting...' : 'Submit'}
 </button>
 </div>
 </div>
 )}
 </div>
 )}
 {isUnlisted && (
 <button
 type="button"
 disabled={isSubmitting}
 onClick={() => setPublishConfirm(true)}
 className="bg-accent text-white px-4 py-2 rounded-md hover:bg-accent/90 text-sm font-medium disabled:opacity-50"
 >
 Publish
 </button>
 )}
 {isPublished && (
 <>
 <button
 type="button"
 disabled={isSubmitting}
 onClick={() => setUnpublishConfirm(true)}
 className="bg-surface border border-rose-300 text-rose-700 px-4 py-2 rounded-md hover:bg-rose-50 text-sm font-medium disabled:opacity-50"
 >
 Unpublish
 </button>
 <a href={`/property/${property.id}`} target="_blank" className="text-accent text-sm hover:underline">
 View Public Listing
 </a>
 </>
 )}
 </div>
 </div>

 {error && <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-lg mb-8 relative">
 {error}
 <button onClick={() => setError('')} className="absolute top-4 right-4 text-red-500 hover:text-red-700">✕</button>
 </div>}
 {toast && <div className="bg-green-50 border border-green-200 text-green-700 p-4 rounded-lg mb-8">{toast}</div>}

 {isPending && (
 <div className="bg-info-bg border border-border-strong text-brand-indigo p-4 rounded-lg mb-8">
 <h3 className="font-medium">Awaiting Admin Approval</h3>
 <p className="text-sm">This property is currently being reviewed by administrators. Editing is disabled until a decision is made.</p>
 </div>
 )}

 {isUnlisted && (
 <div className="bg-slate-50 border border-slate-200 text-slate-800 p-4 rounded-lg mb-8">
 <h3 className="font-medium">Property Unpublished</h3>
 <p className="text-sm text-slate-600">This property is currently hidden from public search and listings. All property details, images, rooms, and amenities are preserved. Click Publish whenever you are ready to make it public again.</p>
 </div>
 )}

 {unpublishConfirm && (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="unpublish-modal-title">
 <div className="w-full max-w-md rounded-xl bg-surface p-6 shadow-xl border border-border-strong">
 <h3 id="unpublish-modal-title" className="text-lg font-semibold text-primary mb-2">
 Unpublish Property?
 </h3>
 <p className="text-sm text-text-secondary mb-6">
 This property will no longer be publicly visible in search results or on its public listing page. All property information, images, amenities, and room configurations will be preserved and not deleted.
 </p>
 <div className="flex justify-end gap-3">
 <button
 type="button"
 disabled={isSubmitting}
 onClick={() => setUnpublishConfirm(false)}
 className="rounded-lg border border-border-strong px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-muted disabled:opacity-50"
 >
 Cancel
 </button>
 <button
 type="button"
 disabled={isSubmitting}
 onClick={handleUnpublishProperty}
 className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
 >
 {isSubmitting ? 'Unpublishing...' : 'Confirm Unpublish'}
 </button>
 </div>
 </div>
 </div>
 )}

 {publishConfirm && (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="publish-modal-title">
 <div className="w-full max-w-md rounded-xl bg-surface p-6 shadow-xl border border-border-strong">
 <h3 id="publish-modal-title" className="text-lg font-semibold text-primary mb-2">
 Publish Property?
 </h3>
 <p className="text-sm text-text-secondary mb-6">
 This will validate your property requirements and make the listing publicly visible on Jesmond again.
 </p>
 <div className="flex justify-end gap-3">
 <button
 type="button"
 disabled={isSubmitting}
 onClick={() => setPublishConfirm(false)}
 className="rounded-lg border border-border-strong px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-muted disabled:opacity-50"
 >
 Cancel
 </button>
 <button
 type="button"
 disabled={isSubmitting}
 onClick={handlePublishProperty}
 className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent/90 disabled:opacity-50"
 >
 {isSubmitting ? 'Publishing...' : 'Confirm Publish'}
 </button>
 </div>
 </div>
 </div>
 )}

 {isEditingProp && (
 <form onSubmit={handleUpdateProperty} className="bg-surface p-6 rounded-xl shadow-sm border border-border-strong mb-8 space-y-4">
 <h2 className="text-xl font-medium mb-4">Edit Details</h2>
 <div><label className="block text-sm text-text-primary mb-1">Name</label><input required type="text" value={editPropForm.name} onChange={e => setEditPropForm({...editPropForm, name: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" /></div>

 <div>
 <label className="block text-sm text-text-primary mb-1 mt-4">Search New Address</label>
 <LocationAutocomplete
 value={null}
 onChange={(res) => {
 setEditPropForm((prev: any) => ({ ...prev, address: res.label || '' }));
 if (res) {
 handleLocationChange(res.latitude, res.longitude, res);
 }
 }}
 placeholder="Type to update your address and map pin..."
 />
 </div>

 <div>
 <label className="block text-sm text-text-primary mb-1 mt-4">Street Address</label>
 <input required type="text" value={editPropForm.address} onChange={e => setEditPropForm({...editPropForm, address: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2 bg-surface-lavender" />
 </div>
 <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">State</label>
 <select value={selectedStateId} onChange={handleStateChange} className="w-full border border-border-strong rounded-md px-3 py-2 bg-surface">
 <option value="">{statesLoading ? 'Loading states...' : 'Select State'}</option>
 {states.map((s: any) => (<option key={s.id} value={s.id}>{s.name} ({s.code})</option>))}
 </select>
 </div>
 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">City</label>
 <select value={selectedCityId} onChange={handleCityChange} disabled={!selectedStateId || citiesLoading} className="w-full border border-border-strong rounded-md px-3 py-2 bg-surface">
 <option value="">Select City</option>
 {cities.map((c: any) => (<option key={c.id} value={c.id}>{c.name}</option>))}
 </select>
 </div>
 <div>
 <label className="block text-sm font-medium text-text-primary mb-1">Suburb</label>
 <select value={editPropForm.suburbId} onChange={handleSuburbChange} disabled={!selectedCityId || suburbsLoading} className="w-full border border-border-strong rounded-md px-3 py-2 bg-surface">
 <option value="">Select Suburb</option>
 {suburbs.map((s: any) => (<option key={s.id} value={s.id}>{s.name}</option>))}
 </select>
 </div>
 </div>

 <div><label className="block text-sm text-text-primary mb-1">Postcode</label><input required type="text" value={editPropForm.postcode} onChange={e => setEditPropForm((prev:any)=>({...prev, postcode: e.target.value}))} className="w-full border border-border-strong rounded px-3 py-2" /></div>

 <LocationPicker lat={editPropForm.lat} lng={editPropForm.lng} onChange={handleLocationChange} suburbLat={suburbs.find(s => s.id === editPropForm.suburbId)?.lat} suburbLng={suburbs.find(s => s.id === editPropForm.suburbId)?.lng} />
 <div><label className="block text-sm text-text-primary mb-1">Description</label><textarea required rows={4} value={editPropForm.description} onChange={e => setEditPropForm({...editPropForm, description: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" /></div>

 {(property.listingMode === 'INDIVIDUAL' || property.offeringType === 'ENTIRE_PLACE') && (
 <div>
 <label className="block text-sm text-text-primary mb-1">Price per Week ($)</label>
 <input type="number" step="0.01" min="0" value={editPropForm.pricePerWeek} onChange={e => setEditPropForm({...editPropForm, pricePerWeek: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" placeholder="e.g. 450" />
 </div>
 )}

 <h3 className="font-semibold text-lg mt-6">Structured Details</h3>
 <div className="grid grid-cols-2 gap-4">
 <div>
 <label className="block text-sm text-text-primary mb-1">Property Type</label>
 <select value={editPropForm.propertyType} onChange={e => setEditPropForm({...editPropForm, propertyType: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2">
 <option value="">Select Property Type</option>
 <option value="HOUSE">House</option>
 <option value="APARTMENT">Apartment</option>
 <option value="STUDIO">Studio</option>
 <option value="UNIT">Unit</option>
 <option value="OTHER">Other</option>
 </select>
 </div>
 <div>
 <label className="block text-sm text-text-primary mb-1">Offering Type</label>
 <select value={editPropForm.offeringType} onChange={e => setEditPropForm({...editPropForm, offeringType: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2">
 <option value="">Select Offering Type</option>
 <option value="ENTIRE_PLACE">Entire Place</option>
 <option value="ROOM_IN_SHARED_SPACE">Room in Shared Space</option>
 </select>
 </div>
 <div>
 <label className="block text-sm text-text-primary mb-1">Furnishing</label>
 <select value={editPropForm.furnishingType} onChange={e => setEditPropForm({...editPropForm, furnishingType: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2">
 <option value="">Select Furnishing</option>
 <option value="FULLY_FURNISHED">Fully Furnished</option>
 <option value="UNFURNISHED">Unfurnished</option>
 </select>
 </div>
 <div>
 <label className="block text-sm text-text-primary mb-1">Available From</label>
 <input type="date" value={editPropForm.availableFrom} onChange={e => setEditPropForm({...editPropForm, availableFrom: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" />
 </div>
 <div>
 <label className="block text-sm text-text-primary mb-1">Minimum Stay (months)</label>
 <input type="number" min="1" value={editPropForm.minimumStay} onChange={e => setEditPropForm({...editPropForm, minimumStay: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" />
 </div>
 <div>
 <label className="block text-sm text-text-primary mb-1">Maximum Stay (months)</label>
 <input type="number" min="1" value={editPropForm.maximumStay} onChange={e => setEditPropForm({...editPropForm, maximumStay: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" />
 </div>
 </div>

 <div className="grid grid-cols-3 gap-4">
 <div><label className="block text-sm text-text-primary mb-1">Bedrooms</label><input type="number" min="0" value={editPropForm.bedrooms} onChange={e => setEditPropForm({...editPropForm, bedrooms: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" /></div>
 <div><label className="block text-sm text-text-primary mb-1">Bathrooms</label><input type="number" min="0" value={editPropForm.bathrooms} onChange={e => setEditPropForm({...editPropForm, bathrooms: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" /></div>
 <div><label className="block text-sm text-text-primary mb-1">Parking</label><input type="number" min="0" value={editPropForm.parkingSpaces} onChange={e => setEditPropForm({...editPropForm, parkingSpaces: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" /></div>
 {property.listingType === 'CO_LIVING' && (
 <div className="col-span-3">
 <label className="block text-sm text-text-primary mb-1">Maximum Occupancy (Required)</label>
 <input type="number" min="1" value={editPropForm.maximumOccupancy} onChange={e => setEditPropForm({...editPropForm, maximumOccupancy: e.target.value})} className="w-full border border-border-strong rounded px-3 py-2" />
 </div>
 )}
 </div>

 <div className="mt-4 pt-4 border-t">
 <label className="flex items-start space-x-3 cursor-pointer">
 <input
 type="checkbox"
 checked={editPropForm.showContactDetails}
 onChange={(e) => setEditPropForm({...editPropForm, showContactDetails: e.target.checked})}
 className="mt-1 h-4 w-4 rounded border-border-strong text-accent"
 />
 <div className="flex flex-col">
 <span className="text-sm font-medium text-text-primary">Show my contact details on this property</span>
 <span className="text-sm text-text-secondary">
 If checked, your approved public contact phone and email will be visible to seekers.
 </span>
 </div>
 </label>
 </div>

 <div className="flex gap-4 justify-end">
 <button disabled={isSubmitting} type="button" onClick={() => setIsEditingProp(false)} className="px-4 py-2 text-text-secondary hover:text-primary disabled:opacity-50">Cancel</button>
 <button disabled={isSubmitting} type="submit" className="bg-accent text-white px-4 py-2 rounded-md hover:bg-accent disabled:opacity-50">
 {isSubmitting ? 'Saving...' : 'Save'}
 </button>
 </div>
 </form>
 )}

 <div className="space-y-8">
 {/* Images Section */}
 <section className="bg-surface rounded-xl shadow-sm border border-border-strong p-6">
 <h2 className="text-xl font-medium mb-4">Images</h2>
 <div className="flex flex-wrap gap-4 mb-4">
 {property.media.map((m: any) => (
 <div key={m.id} className="relative w-32 h-32 bg-surface-muted rounded-lg overflow-hidden border border-border-strong">
 <SafeImage src={m.url} alt="Property" fill className="object-cover w-full h-full" />
 </div>
 ))}
 </div>
 {!isPending && (
 <div>
 <label className="bg-accent/10 text-accent px-4 py-2 rounded-md cursor-pointer hover:bg-surface-muted transition inline-block">
 <span>+ Upload Image</span>
 <input type="file" className="hidden" accept="image/*" onChange={handleImageUpload} disabled={isPending} />
 </label>
 <p className="text-xs text-text-muted mt-2">Note: S3 storage must be configured to upload real images.</p>
 </div>
 )}
 </section>

 {/* Amenities Section */}
 <section className="bg-surface rounded-xl shadow-sm border border-border-strong p-6">
 <div className="flex justify-between items-center mb-4">
 <h2 className="text-xl font-medium">Amenities</h2>
 {!isPending && !isEditingAmenities && (
 <button onClick={() => setIsEditingAmenities(true)} className="text-sm text-accent hover:underline">Edit Amenities</button>
 )}
 </div>

 {isEditingAmenities ? (
 <div>
 <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
 {allAmenities.map(am => (
 <label key={am.id} className="flex items-center gap-2 text-sm border p-2 rounded cursor-pointer hover:bg-surface-muted">
 <input
 type="checkbox"
 checked={selectedAmenities.includes(am.id)}
 onChange={(e) => {
 if (e.target.checked) setSelectedAmenities([...selectedAmenities, am.id]);
 else setSelectedAmenities(selectedAmenities.filter(id => id !== am.id));
 }}
 />
 {am.name}
 </label>
 ))}
 </div>
 <div className="flex gap-3 justify-end">
 <button disabled={isSubmitting} onClick={() => {
 setSelectedAmenities(property.amenities?.map((a: any) => a.amenityId) || []);
 setIsEditingAmenities(false);
 }} className="text-sm text-text-secondary disabled:opacity-50">Cancel</button>
 <button disabled={isSubmitting} onClick={handleUpdateAmenities} className="text-sm bg-accent text-white px-4 py-1.5 rounded hover:bg-accent disabled:opacity-50">
 {isSubmitting ? 'Saving...' : 'Save'}
 </button>
 </div>
 </div>
 ) : (
 <div className="flex flex-wrap gap-2">
 {property.amenities?.length > 0 ? (
 property.amenities.map((pa: any) => (
 <span key={pa.amenityId} className="bg-accent/10 text-accent px-3 py-1 rounded-full text-sm">
 {pa.amenity.name}
 </span>
 ))
 ) : (
 <p className="text-sm text-text-secondary">No amenities selected.</p>
 )}
 </div>
 )}
 </section>

 {/* Resident Manager Section */}
 {property.listingType === 'CO_LIVING' && (
 <>
 <ResidentManager propertyId={property.id} initialResidents={property.residents || []} onAuthError={onAuthError} onUpdate={fetchProperty} />
 <HouseRulesManager propertyId={property.id} initialHouseRule={property.houseRule} onAuthError={onAuthError} onUpdate={fetchProperty} />
 </>
 )}

 {/* Hierarchy Section */}
 {property.listingMode === 'MULTI_UNIT' && (
 <HierarchyManager property={property} fetchProperty={fetchProperty} isPending={isPending} />
 )}

 </div>
 </div>
 </>
 );
}
