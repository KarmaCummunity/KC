// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ListingKindOption } from '@kc/domain';
import { useLayoutEffect, useRef, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { repo, auth, upload, track, activation, remember } = vi.hoisted(() => ({
  repo: { listKindsForWorld: vi.fn(), createListing: vi.fn(), getListingDetail: vi.fn(), updateMyListing: vi.fn() },
  auth: { current: 'u1' as string | null }, upload: vi.fn(), track: vi.fn(), activation: vi.fn(), remember: vi.fn(),
}));
vi.hoisted(() => { (globalThis as { __DEV__?: boolean }).__DEV__ = false; });
const attach = vi.hoisted(() => vi.fn());
vi.mock('../../lib/attachPendingImport', () => ({ attachPendingImport: attach }));
vi.mock('../../components/giving/RideCreateSection', () => ({ RIDE_CREATE_DETAIL_KEYS: [] }));
vi.mock('../../services/postsComposition', async () => (await import('../../lib/unifiedCreate/__tests__/listingExposureDoubles')).postsCompositionDouble);
vi.mock('../../services/userComposition', async () => (await import('../../lib/unifiedCreate/__tests__/listingExposureDoubles')).userCompositionDouble);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../store/authStore', () => ({ useAuthStore: Object.assign((selector: (s: { session: { userId: string } | null }) => unknown) => selector({ session: auth.current ? { userId: auth.current } : null }), { getState: () => ({ session: { accountCreatedAt: 'today' } }) }) }));
vi.mock('../../services/marketplaceComposition', () => ({ marketplaceRepository: () => repo }));
vi.mock('../../services/listingImageUpload', () => ({ uploadListingImages: upload }));
vi.mock('../../lib/analyticsCoreLoop', () => ({ trackCoreLoop: track, trackActivationIfFirst: activation }));
vi.mock('../../lib/rides/rideStartDetails', () => ({ rememberRideRoute: remember }));
vi.mock('../../services/rideSeriesComposition', () => ({ rideSeriesUseCases: { create: () => ({ execute: vi.fn() }) } }));
vi.mock('../../services/postSeriesComposition', () => ({ postSeriesUseCases: {} }));
import { useListingCreateForm } from '../useListingCreateForm';
function wrapper({ children }: PropsWithChildren) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return <QueryClientProvider client={client}>{children}</QueryClientProvider>; }
const kind = { kindId: 'k1', slug: 'food_offer', direction: 'give', detailSchema: { properties: { food_type: {}, expires_at: {} } } } as unknown as ListingKindOption;
describe('useListingCreateForm', () => {
  it('retains validation when publishing immediately after kind initialization', async () => {
    const { result } = renderHook(() => {
      const form = useListingCreateForm({ worldSlug: 'food', direction: 'give', title: ' ', summary: '', onPublished: vi.fn() });
      const publish = useRef(form.publish);
      publish.current = form.publish;
      useLayoutEffect(() => { if (form.canPublish) void publish.current(); }, [form.canPublish]);
      return form;
    }, { wrapper });
    await waitFor(() => expect(result.current.kind?.kindId).toBe('k1'));
    expect(result.current.error).toEqual({ message: 'post.unifiedCreate.errors.titleRequired', field: 'title' });
    expect(repo.createListing).not.toHaveBeenCalled();
  });

  beforeEach(() => { vi.clearAllMocks(); auth.current = 'u1'; repo.listKindsForWorld.mockResolvedValue([kind]); repo.createListing.mockResolvedValue('l1'); });
  it('reports title, required field, and city guards without publishing', async () => {
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: ' ', summary: '', onPublished: vi.fn() }), { wrapper });
    await waitFor(() => expect(result.current.kind?.kindId).toBe('k1'));
    await act(() => result.current.publish());
    expect(result.current.error).toEqual({ message: 'post.unifiedCreate.errors.titleRequired', field: 'title' });
    result.current.setDetail('title', 'unused');
    const validTitle = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: 'Bread', summary: '', onPublished: vi.fn() }), { wrapper });
    await waitFor(() => expect(validTitle.result.current.kind).toBeTruthy());
    await act(() => validTitle.result.current.publish());
    expect(validTitle.result.current.error?.message).toContain('fieldRequired');
    expect(validTitle.result.current.error?.field).toMatch(/^detail:/);
    act(() => { validTitle.result.current.setDetail('food_type', 'fresh'); validTitle.result.current.setDetail('expires_at', '2030-01-01'); });
    // Editing the form clears the previous problem.
    expect(validTitle.result.current.error).toBeNull();
    await act(() => validTitle.result.current.publish());
    await waitFor(() =>
      expect(validTitle.result.current.error).toEqual({
        message: 'post.unifiedCreate.errors.cityRequired',
        field: 'city',
      }),
    );
    expect(repo.createListing).not.toHaveBeenCalled();
  });
  it('publishes valid details and maps repository errors while releasing busy lock', async () => {
    const onPublished = vi.fn();
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: ' Bread ', summary: ' fresh ', onPublished }), { wrapper });
    await waitFor(() => expect(result.current.kind).toBeTruthy());
    act(() => { result.current.setDetail('expires_at', '2030-01-01'); result.current.setCity({ id: 'city-1', name: 'Town' }); });
    // A food offer names its type with the world sub-category (D137, KC#1398).
    await act(() => result.current.publish());
    expect(result.current.error).toEqual({ message: 'marketplace.errors.food_subcategory_required', field: 'subcategory' });
    act(() => { result.current.setSubcategoryId('cat-cooked'); });
    // A food offer without a photo is refused at the photo picker (D132, KC#1937).
    await act(() => result.current.publish());
    expect(result.current.error).toEqual({ message: 'marketplace.errors.offer_photo_required', field: 'photos' });
    expect(repo.createListing).not.toHaveBeenCalled();
    upload.mockResolvedValue([{ path: 'u1/bread.jpg', mimeType: 'image/jpeg', sizeBytes: 81920 }]);
    act(() => { result.current.setPhotos([{ uri: 'file://bread.jpg' } as never]); });
    await act(() => result.current.publish());
    expect(upload).toHaveBeenCalledWith('u1', [{ uri: 'file://bread.jpg' }]);
    expect(repo.createListing).toHaveBeenCalledWith({ kindId: 'k1', title: 'Bread', summary: 'fresh', details: { expires_at: '2030-01-01' }, direction: null, cityId: 'city-1', lat: null, lng: null, maxRadiusKm: 25, media: [{ path: 'u1/bread.jpg', mimeType: 'image/jpeg', sizeBytes: 81920 }], externalBodyId: null, categoryId: 'cat-cooked', visibility: 'Public', locationDisplayLevel: 'CityAndStreet' });
    expect(onPublished).toHaveBeenCalledWith('l1');
    // FR-IMPORT-007 AC3 — the published post id is handed to the import attach step.
    // FR-IMPORT-010 AC4 — with the published values the import draft's fields are compared to.
    expect(attach).toHaveBeenCalledWith('l1', {
      world: 'food', direction: 'give', kind: 'food_offer', subcategory: 'cat-cooked', title: 'Bread', description: ' fresh ', city: 'city-1',
    });
    expect(track).toHaveBeenCalledWith('listing_created', { world: 'food', cityId: 'city-1' });
    expect(activation).toHaveBeenCalledWith({ world: 'food', cityId: 'city-1', accountCreatedAt: 'today' });
    repo.createListing.mockRejectedValueOnce(new Error('offline'));
    await act(() => result.current.publish());
    expect(result.current.error).toEqual({ message: 'marketplace.errors.generic', field: null });
    expect(result.current.busy).toBe(false);
  });
  it('does not publish while signed out', async () => {
    auth.current = null;
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: 'Bread', summary: '', onPublished: vi.fn() }), { wrapper });
    await waitFor(() => expect(result.current.kindsQuery.isSuccess).toBe(true));
    expect(result.current.canPublish).toBe(false);
    await act(() => result.current.publish());
    expect(repo.createListing).not.toHaveBeenCalled();
  });
});

describe('republish an expired listing (D127)', () => {
  const source = {
    listingId: 'old-1', ownerId: 'u1', worldSlug: 'food', kindSlug: 'food_offer', direction: 'give', cityId: 'city-1',
    worldSubcategoryId: 'cat-cooked',
    details: { food_type: 'cooked', expires_at: '2026-11-01T10:00:00Z' },
    media: [
      { storagePath: 'u1/b/1.jpg', sortOrder: 1, mimeType: 'image/jpeg', sizeBytes: 2048 },
      { storagePath: 'u1/b/0.jpg', sortOrder: 0, mimeType: 'image/jpeg', sizeBytes: 1024 },
    ],
  };
  beforeEach(() => {
    vi.clearAllMocks();
    auth.current = 'u1';
    repo.listKindsForWorld.mockResolvedValue([kind]);
    repo.createListing.mockResolvedValue('new-1');
    repo.getListingDetail.mockResolvedValue(source);
  });

  it('starts from the source minus its dates and publishes a NEW listing with its photos', async () => {
    const onPublished = vi.fn();
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: 'Soup', summary: '', onPublished, republishFromListingId: 'old-1' }), { wrapper });
    await waitFor(() => expect(result.current.details).toEqual({ food_type: 'cooked' }));
    expect(result.current.city?.id).toBe('city-1');
    expect(result.current.carriedMedia.map((m) => m.path)).toEqual(['u1/b/0.jpg', 'u1/b/1.jpg']);
    act(() => result.current.setDetail('expires_at', '2099-11-20T10:00:00Z'));
    // The source's food type (its world subcategory) is carried, so publishing does not ask for it again (KC#2042).
    expect(result.current.subcategoryId).toBe('cat-cooked');
    await act(() => result.current.publish());
    expect(result.current.error).toBeNull();
    expect(repo.updateMyListing).not.toHaveBeenCalled();
    const payload = repo.createListing.mock.calls[0]![0];
    expect(payload.details).toEqual({ food_type: 'cooked', expires_at: '2099-11-20T10:00:00Z' });
    expect(payload.categoryId).toBe('cat-cooked');
    expect(payload.media).toEqual([
      { path: 'u1/b/0.jpg', mimeType: 'image/jpeg', sizeBytes: 1024 },
      { path: 'u1/b/1.jpg', mimeType: 'image/jpeg', sizeBytes: 2048 },
    ]);
    expect(onPublished).toHaveBeenCalledWith('new-1');
    expect(attach).toHaveBeenCalledWith('new-1', expect.objectContaining({ world: 'food', title: 'Soup' }));
  });

  it('asks for the food type when the source has none', async () => {
    repo.getListingDetail.mockResolvedValue({ ...source, worldSubcategoryId: null });
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: 'Soup', summary: '', onPublished: vi.fn(), republishFromListingId: 'old-1' }), { wrapper });
    await waitFor(() => expect(result.current.details).toEqual({ food_type: 'cooked' }));
    act(() => result.current.setDetail('expires_at', '2099-11-20T10:00:00Z'));
    await act(() => result.current.publish());
    expect(result.current.error).toEqual({ message: 'marketplace.errors.food_subcategory_required', field: 'subcategory' });
    expect(repo.createListing).not.toHaveBeenCalled();
  });

  it('refuses a republished offer once every carried photo is removed (D132)', async () => {
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: 'Soup', summary: '', onPublished: vi.fn(), republishFromListingId: 'old-1' }), { wrapper });
    await waitFor(() => expect(result.current.carriedMedia).toHaveLength(2));
    act(() => { result.current.setDetail('expires_at', '2099-11-20T10:00:00Z'); result.current.setSubcategoryId('cat-cooked'); result.current.removeCarriedMedia('u1/b/0.jpg'); result.current.removeCarriedMedia('u1/b/1.jpg'); });
    await act(() => result.current.publish());
    expect(result.current.error).toEqual({ message: 'marketplace.errors.offer_photo_required', field: 'photos' });
    expect(repo.createListing).not.toHaveBeenCalled();
  });

  it('keeps edit mode on the source with its dates and saves through updateMyListing', async () => {
    const onSaved = vi.fn();
    // An open listing being edited: its expiry is still ahead.
    const open = { ...source, details: { food_type: 'cooked', expires_at: '2099-01-01T10:00:00Z' } };
    repo.getListingDetail.mockResolvedValue(open);
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: 'Soup', summary: '', onPublished: vi.fn(), editListingId: 'old-1', onSaved }), { wrapper });
    await waitFor(() => expect(result.current.details).toEqual(open.details));
    // An edit shows the listing's own photos (FR-POST-007 AC1).
    expect(result.current.carriedMedia).toHaveLength(2);
    await act(() => result.current.publish());
    expect(repo.createListing).not.toHaveBeenCalled();
    expect(repo.updateMyListing).toHaveBeenCalledWith('old-1', expect.objectContaining({ details: open.details }));
    expect(onSaved).toHaveBeenCalled();
    // An edit is not a new post: no import is ever attached to it.
    expect(attach).not.toHaveBeenCalled();
  });

  it('an edit shows the listing photos, saves a changed gallery and refuses removing the last one (FR-POST-007 AC1, D132)', async () => {
    repo.getListingDetail.mockResolvedValue({ ...source, details: { food_type: 'cooked', expires_at: '2099-01-01T10:00:00Z' } });
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: 'Soup', summary: '', onPublished: vi.fn(), editListingId: 'old-1', onSaved: vi.fn() }), { wrapper });
    await waitFor(() => expect(result.current.carriedMedia.map((m) => m.path)).toEqual(['u1/b/0.jpg', 'u1/b/1.jpg']));
    // Untouched photos are not rewritten.
    await act(() => result.current.publish());
    expect(repo.updateMyListing.mock.calls[0]?.[1]).not.toHaveProperty('media');
    // Remove one, add one: the saved gallery is the kept photo, then the new one.
    upload.mockResolvedValue([{ path: 'u1/new.jpg', mimeType: 'image/jpeg', sizeBytes: 5 }]);
    act(() => { result.current.removeCarriedMedia('u1/b/1.jpg'); result.current.setPhotos([{ uri: 'file://new.jpg' } as never]); });
    await act(() => result.current.publish());
    expect(repo.updateMyListing.mock.calls[1]?.[1].media.map((m: { path: string }) => m.path)).toEqual(['u1/b/0.jpg', 'u1/new.jpg']);
    // Removing every photo of an offer is refused before anything is sent.
    act(() => { result.current.removeCarriedMedia('u1/b/0.jpg'); result.current.setPhotos([]); });
    await act(() => result.current.publish());
    expect(result.current.error).toEqual({ message: 'marketplace.errors.offer_photo_required', field: 'photos' });
    expect(repo.updateMyListing).toHaveBeenCalledTimes(2);
  });

  it('an edit saves the audience the owner picked (FR-POST-009: either way, at any time)', async () => {
    repo.getListingDetail.mockResolvedValue({ ...source, visibility: 'Public', details: { food_type: 'cooked', expires_at: '2099-01-01T10:00:00Z' } });
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'food', direction: 'give', title: 'Soup', summary: '', onPublished: vi.fn(), editListingId: 'old-1', onSaved: vi.fn() }), { wrapper });
    await waitFor(() => expect(result.current.canPublish).toBe(true));
    act(() => result.current.exposure.setVisibility('OnlyMe'));
    await act(() => result.current.publish());
    expect(repo.updateMyListing).toHaveBeenCalledWith('old-1', expect.objectContaining({ visibility: 'OnlyMe' }));
  });
});

describe('rideAutoTitle (#1411)', () => {
  const fmt = (o: string, d: string) => `${o} → ${d}`;
  it('builds the title from the route labels', async () => {
    const { rideAutoTitle } = await import('../useListingCreateForm');
    expect(rideAutoTitle({ origin_label: ' Lod ', dest_label: 'Tel Aviv' }, fmt)).toBe('Lod → Tel Aviv');
  });
  it('is empty until both ends are chosen', async () => {
    const { rideAutoTitle } = await import('../useListingCreateForm');
    expect(rideAutoTitle({ origin_label: 'Lod' }, fmt)).toBe('');
    expect(rideAutoTitle({}, fmt)).toBe('');
  });
});

describe('leave now for rides (#1411)', () => {
  const rideKind = { kindId: 'k-ride', slug: 'give_ride', direction: 'give', detailSchema: { properties: {} } } as unknown as ListingKindOption;
  const route = { origin_lat: 32.08, origin_lng: 34.78, dest_lat: 31.77, dest_lng: 35.21, origin_label: 'Tel Aviv', dest_label: 'Jerusalem' };

  beforeEach(() => {
    vi.clearAllMocks();
    auth.current = 'u1';
    repo.listKindsForWorld.mockResolvedValue([rideKind]);
    repo.createListing.mockResolvedValue('ride-1');
  });
  afterEach(() => vi.useRealTimers());

  it('publishes the departure at the moment of publishing plus the lead, not the time the switch was turned on', async () => {
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'rides', direction: 'give', title: '', summary: '', onPublished: vi.fn() }), { wrapper });
    await waitFor(() => expect(result.current.kind?.kindId).toBe('k-ride'));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-04T20:00:00Z'));
    // The switch was turned on at 20:00 (departure 20:05); the member publishes ten minutes later.
    act(() => {
      result.current.setDetails({ ...route, departs_at: '2026-11-04T20:05:00.000Z', arrives_at: '2026-11-04T21:15:00.000Z', seats_available: 3 });
      result.current.setLeaveNow(true);
    });
    vi.setSystemTime(new Date('2026-11-04T20:10:00Z'));

    await act(() => result.current.publish());

    expect(result.current.error).toBeNull();
    const sent = repo.createListing.mock.calls[0]![0].details;
    expect(sent.departs_at).toBe('2026-11-04T20:15:00.000Z');
    expect(sent.arrives_at).toBe('2026-11-04T21:25:00.000Z');
  });

  it('keeps the departure the member picked when leave now is off', async () => {
    const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'rides', direction: 'give', title: '', summary: '', onPublished: vi.fn() }), { wrapper });
    await waitFor(() => expect(result.current.kind?.kindId).toBe('k-ride'));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-04T20:00:00Z'));
    act(() => result.current.setDetails({ ...route, departs_at: '2026-11-05T07:00:00.000Z', seats_available: 3 }));

    await act(() => result.current.publish());

    expect(repo.createListing.mock.calls[0]![0].details.departs_at).toBe('2026-11-05T07:00:00.000Z');
  });
});


describe('stored lesson edit preserves schedule ownership', () => {
  const lessonKind = { kindId: 'lesson-k', slug: 'lesson_offer', direction: 'give', detailSchema: { type: 'object' } } as unknown as ListingKindOption;
  for (const weekly of [false, true]) {
    it(`saves an unchanged ${weekly ? 'weekly' : 'one-off'} lesson without inventing schedule inputs`, async () => {
      vi.clearAllMocks(); auth.current = 'u1';
      const slots = [{ starts_at: '2030-12-01T18:00:00Z', ends_at: '2030-12-01T19:00:00Z' }];
      const details = { modality: 'video', capacity_per_slot: 1, topic: 'Maths', ...(weekly ? {} : { slots }) };
      repo.listKindsForWorld.mockResolvedValue([lessonKind]);
      repo.getListingDetail.mockResolvedValue({ listingId: 'lesson-1', ownerId: 'u1', worldSlug: 'knowledge', kindSlug: 'lesson_offer', direction: 'give', cityId: 'city-1', details, media: [] });
      const saved = vi.fn();
      const { result } = renderHook(() => useListingCreateForm({ worldSlug: 'knowledge', direction: 'give', title: 'Maths', summary: '', onPublished: vi.fn(), editListingId: 'lesson-1', onSaved: saved }), { wrapper });
      await waitFor(() => expect(result.current.details.modality).toBe('video'));
      await act(() => result.current.publish());
      expect(result.current.error).toBeNull();
      expect(repo.updateMyListing).toHaveBeenCalledWith('lesson-1', expect.objectContaining({ details }));
      expect(repo.createListing).not.toHaveBeenCalled();
      expect(saved).toHaveBeenCalledOnce();
    });
  }
});
