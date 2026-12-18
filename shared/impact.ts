import {
  ALLOWED_CATEGORIES,
  CATEGORY_LABELS,
  HYDERABAD_AREA_NAMES,
  type AllowedCategory,
} from './constants';
import type { NeedUrgency } from './types';

export interface ImpactOrgInput {
  id: string;
  name: string;
  area: string;
  status?: string | null;
  isDemo?: boolean | null;
}

export interface ImpactNeedInput {
  id: string;
  orgId: string;
  title: string;
  urgency?: NeedUrgency | string | null;
  status?: string | null;
  isDemo?: boolean | null;
  createdAt?: string | null;
}

export interface ImpactNeedItemInput {
  id: string;
  needId: string;
  orgId: string;
  category: string;
  title: string;
  quantityWanted: number;
  quantityPledged: number;
  quantityReceived: number;
}

export interface ImpactListingInput {
  id: string;
  category: string;
  quantity: number;
  area: string;
  status?: string | null;
  isDemo?: boolean | null;
}

export interface ImpactVolunteerInput {
  userId: string;
  hours: number;
  adultConfirmed18Plus: boolean;
  isDemo?: boolean | null;
}

export interface ImpactUserInput {
  id: string;
  area: string;
  isDemo?: boolean | null;
}

export interface ImpactRequestInput {
  id: string;
  listingId: string;
  needItemId: string;
  orgId: string;
  status?: string | null;
}

export interface ImpactSourceData {
  organisations: ImpactOrgInput[];
  needs: ImpactNeedInput[];
  needItems: ImpactNeedItemInput[];
  listings: ImpactListingInput[];
  volunteerProfiles: ImpactVolunteerInput[];
  users: ImpactUserInput[];
  requests: ImpactRequestInput[];
}

export interface ImpactTotals {
  itemsDelivered: number;
  itemsPledged: number;
  itemsWanted: number;
  needsCompleted: number;
  openNeeds: number;
  confirmedVolunteerHours: number;
  activeVolunteers: number;
  approvedOrganisations: number;
  availableListings: number;
  availableListingItems: number;
  deliveriesCompleted: number;
  deliveriesInProgress: number;
}

export interface CategoryImpact {
  category: AllowedCategory;
  label: string;
  itemsDelivered: number;
  itemsPledged: number;
  itemsWanted: number;
  availableListings: number;
  availableListingItems: number;
}

export interface LocalityImpact {
  area: string;
  itemsDelivered: number;
  itemsPledged: number;
  itemsWanted: number;
  approvedOrganisations: number;
  openNeeds: number;
  needsCompleted: number;
  availableListings: number;
  volunteerCount: number;
  volunteerHours: number;
}

export interface NeedHighlight {
  id: string;
  title: string;
  orgName: string;
  orgArea: string;
  urgency: NeedUrgency;
  quantityWanted: number;
  quantityPledged: number;
  quantityReceived: number;
}

export interface ImpactSummary {
  generatedAt: string;
  includeDemo: boolean;
  hasDemoData: boolean;
  hasLiveData: boolean;
  includesDemoData: boolean;
  totals: ImpactTotals;
  byCategory: CategoryImpact[];
  byLocality: LocalityImpact[];
  fulfilledNeeds: NeedHighlight[];
  closestNeeds: NeedHighlight[];
}

function isAllowedCategory(value: string): value is AllowedCategory {
  return (ALLOWED_CATEGORIES as readonly string[]).includes(value);
}

function normalizeUrgency(value: string | null | undefined): NeedUrgency {
  if (value === 'high' || value === 'medium' || value === 'low') return value;
  return 'medium';
}

function nonNeg(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * Pure, PII-free city-wide impact aggregator shared by local-server and AWS Lambda.
 * Works with Phase 1–3 seed data and automatically reflects Phase 4–7 deliveries/fulfillments
 * without double-counting donated listings that are already linked to a delivered Request.
 */
export function computeImpactSummary(
  data: ImpactSourceData,
  options: { includeDemo?: boolean; now?: string } = {},
): ImpactSummary {
  const includeDemo = options.includeDemo ?? true;
  const userById = new Map(data.users.map((u) => [u.id, u]));

  const hasDemoData =
    data.organisations.some((o) => o.status === 'approved' && Boolean(o.isDemo)) ||
    data.needs.some((n) => (n.status === 'open' || n.status === 'fulfilled') && Boolean(n.isDemo)) ||
    data.listings.some((l) => l.status !== 'removed' && l.status !== 'draft' && Boolean(l.isDemo)) ||
    data.volunteerProfiles.some((v) => v.adultConfirmed18Plus && Boolean(v.isDemo));

  const hasLiveData =
    data.organisations.some((o) => o.status === 'approved' && !o.isDemo) ||
    data.needs.some((n) => (n.status === 'open' || n.status === 'fulfilled') && !n.isDemo) ||
    data.listings.some((l) => l.status !== 'removed' && l.status !== 'draft' && !l.isDemo) ||
    data.volunteerProfiles.some((v) => v.adultConfirmed18Plus && !v.isDemo && !userById.get(v.userId)?.isDemo);

  // 1. Approved organisations only (never leak or count pending/rejected orgs).
  const approvedOrgs = data.organisations.filter(
    (o) => o.status === 'approved' && (includeDemo || !o.isDemo),
  );
  const approvedOrgById = new Map(approvedOrgs.map((o) => [o.id, o]));

  // 2. Visible needs belonging to approved orgs (exclude drafts).
  const visibleNeeds = data.needs.filter(
    (n) => n.status !== 'draft' && approvedOrgById.has(n.orgId) && (includeDemo || !n.isDemo),
  );
  const visibleNeedById = new Map(visibleNeeds.map((n) => [n.id, n]));

  // 3. NeedItems belonging to visible needs.
  const visibleNeedItems = data.needItems.filter((ni) => visibleNeedById.has(ni.needId));
  const itemsByNeedId = new Map<string, ImpactNeedItemInput[]>();
  for (const item of visibleNeedItems) {
    const list = itemsByNeedId.get(item.needId) ?? [];
    list.push(item);
    itemsByNeedId.set(item.needId, list);
  }

  // 4. Visible listings (exclude removed and draft).
  const visibleListings = data.listings.filter(
    (l) => l.status !== 'removed' && l.status !== 'draft' && (includeDemo || !l.isDemo),
  );
  const listingById = new Map(visibleListings.map((l) => [l.id, l]));

  // 5. Visible requests for approved orgs.
  const visibleRequests = data.requests.filter((r) => {
    if (!approvedOrgById.has(r.orgId)) return false;
    if (includeDemo) return true;
    const listing = listingById.get(r.listingId);
    const item = visibleNeedItems.find((ni) => ni.id === r.needItemId);
    return Boolean(listing || item);
  });

  const deliveredListingIds = new Set(
    visibleRequests.filter((r) => r.status === 'delivered').map((r) => r.listingId),
  );

  // Category & Locality accumulators
  const categoryMap = new Map<AllowedCategory, CategoryImpact>(
    ALLOWED_CATEGORIES.map((category) => [
      category,
      {
        category,
        label: CATEGORY_LABELS[category],
        itemsDelivered: 0,
        itemsPledged: 0,
        itemsWanted: 0,
        availableListings: 0,
        availableListingItems: 0,
      },
    ]),
  );

  const localityMap = new Map<string, LocalityImpact>();
  const ensureLocality = (area: string): LocalityImpact => {
    const existing = localityMap.get(area);
    if (existing) return existing;
    const created: LocalityImpact = {
      area,
      itemsDelivered: 0,
      itemsPledged: 0,
      itemsWanted: 0,
      approvedOrganisations: 0,
      openNeeds: 0,
      needsCompleted: 0,
      availableListings: 0,
      volunteerCount: 0,
      volunteerHours: 0,
    };
    localityMap.set(area, created);
    return created;
  };
  for (const area of HYDERABAD_AREA_NAMES) {
    ensureLocality(area);
  }

  for (const org of approvedOrgs) {
    ensureLocality(org.area).approvedOrganisations += 1;
  }

  let itemsDelivered = 0;
  let itemsPledged = 0;
  let itemsWanted = 0;
  let needsCompleted = 0;
  let openNeeds = 0;

  const fulfilledNeeds: NeedHighlight[] = [];
  const openNeedCandidates: (NeedHighlight & { ratio: number })[] = [];

  for (const need of visibleNeeds) {
    const org = approvedOrgById.get(need.orgId);
    if (!org) continue;
    const items = itemsByNeedId.get(need.id) ?? [];

    let needWanted = 0;
    let needPledged = 0;
    let needReceived = 0;

    for (const item of items) {
      const wanted = nonNeg(item.quantityWanted);
      const pledged = nonNeg(item.quantityPledged);
      const received = nonNeg(item.quantityReceived);

      itemsDelivered += received;
      if (need.status !== 'closed') {
        itemsPledged += pledged;
        itemsWanted += wanted;
      }

      needWanted += wanted;
      needPledged += pledged;
      needReceived += received;

      const loc = ensureLocality(org.area);
      loc.itemsDelivered += received;
      if (need.status !== 'closed') {
        loc.itemsPledged += pledged;
        loc.itemsWanted += wanted;
      }

      if (isAllowedCategory(item.category)) {
        const cat = categoryMap.get(item.category)!;
        cat.itemsDelivered += received;
        if (need.status !== 'closed') {
          cat.itemsPledged += pledged;
          cat.itemsWanted += wanted;
        }
      }
    }

    const isFulfilled =
      need.status === 'fulfilled' ||
      (need.status === 'open' &&
        items.length > 0 &&
        items.every((item) => nonNeg(item.quantityReceived) >= nonNeg(item.quantityWanted)));

    if (isFulfilled) {
      needsCompleted += 1;
      ensureLocality(org.area).needsCompleted += 1;
      fulfilledNeeds.push({
        id: need.id,
        title: need.title,
        orgName: org.name,
        orgArea: org.area,
        urgency: normalizeUrgency(need.urgency),
        quantityWanted: needWanted,
        quantityPledged: needPledged,
        quantityReceived: needReceived,
      });
    } else if (need.status === 'open') {
      openNeeds += 1;
      ensureLocality(org.area).openNeeds += 1;
      const ratio = needWanted > 0 ? Math.min(1, Math.max(needReceived, needPledged) / needWanted) : 0;
      openNeedCandidates.push({
        id: need.id,
        title: need.title,
        orgName: org.name,
        orgArea: org.area,
        urgency: normalizeUrgency(need.urgency),
        quantityWanted: needWanted,
        quantityPledged: needPledged,
        quantityReceived: needReceived,
        ratio,
      });
    }
  }

  // Listings: count available inventory + unlinked donated listings without double-counting delivered requests.
  let availableListings = 0;
  let availableListingItems = 0;
  for (const listing of visibleListings) {
    const qty = nonNeg(listing.quantity);
    if (listing.status === 'available') {
      availableListings += 1;
      availableListingItems += qty;
      ensureLocality(listing.area).availableListings += 1;
      if (isAllowedCategory(listing.category)) {
        const cat = categoryMap.get(listing.category)!;
        cat.availableListings += 1;
        cat.availableListingItems += qty;
      }
    } else if (listing.status === 'donated' && !deliveredListingIds.has(listing.id)) {
      itemsDelivered += qty;
      ensureLocality(listing.area).itemsDelivered += qty;
      if (isAllowedCategory(listing.category)) {
        categoryMap.get(listing.category)!.itemsDelivered += qty;
      }
    }
  }

  // Verified 18+ volunteers & hours.
  let confirmedVolunteerHours = 0;
  let activeVolunteers = 0;
  for (const vp of data.volunteerProfiles) {
    if (!vp.adultConfirmed18Plus) continue;
    const user = userById.get(vp.userId);
    const isDemo = Boolean(vp.isDemo || user?.isDemo);
    if (!includeDemo && isDemo) continue;

    const hours = nonNeg(vp.hours);
    confirmedVolunteerHours += hours;
    activeVolunteers += 1;
    const area = user?.area || 'Madhapur';
    const loc = ensureLocality(area);
    loc.volunteerCount += 1;
    loc.volunteerHours += hours;
  }

  const deliveriesCompleted = visibleRequests.filter((r) => r.status === 'delivered').length;
  const deliveriesInProgress = visibleRequests.filter(
    (r) => r.status === 'accepted' || r.status === 'picked_up',
  ).length;

  const byLocality = Array.from(localityMap.values())
    .filter(
      (loc) =>
        loc.itemsDelivered > 0 ||
        loc.itemsWanted > 0 ||
        loc.approvedOrganisations > 0 ||
        loc.availableListings > 0 ||
        loc.volunteerCount > 0,
    )
    .sort(
      (a, b) =>
        b.itemsDelivered - a.itemsDelivered ||
        b.volunteerHours - a.volunteerHours ||
        b.itemsWanted - a.itemsWanted ||
        b.availableListings - a.availableListings ||
        a.area.localeCompare(b.area),
    );

  const closestNeeds = openNeedCandidates
    .sort((a, b) => b.ratio - a.ratio || b.quantityReceived - a.quantityReceived)
    .slice(0, 4)
    .map(({ ratio: _ratio, ...rest }) => rest);

  return {
    generatedAt: options.now ?? new Date().toISOString(),
    includeDemo,
    hasDemoData,
    hasLiveData,
    includesDemoData: includeDemo && hasDemoData,
    totals: {
      itemsDelivered,
      itemsPledged,
      itemsWanted,
      needsCompleted,
      openNeeds,
      confirmedVolunteerHours: Math.round(confirmedVolunteerHours * 10) / 10,
      activeVolunteers,
      approvedOrganisations: approvedOrgs.length,
      availableListings,
      availableListingItems,
      deliveriesCompleted,
      deliveriesInProgress,
    },
    byCategory: ALLOWED_CATEGORIES.map((c) => categoryMap.get(c)!),
    byLocality,
    fulfilledNeeds: fulfilledNeeds.slice(0, 6),
    closestNeeds,
  };
}
