import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import { aiAssist } from '../functions/ai-assist/resource';
import { secureApi } from '../functions/secure-api/resource';

/**
 * Authorization model
 * - Clients get READ access only (scoped per model). Every privileged write goes
 *   through a custom mutation backed by `secureApi` / `aiAssist`, which re-checks
 *   the same rules as the local dev server (shared Zod schemas + role/approval gates).
 * - Nobody can write `roles`, `Organisation.status`, `Need*` or `Listing` directly.
 * - Exact donor location lives in `ListingPrivate` (owner + admin only).
 */
const schema = a
  .schema({
    User: a
      .model({
        owner: a.string(),
        email: a.string().required(),
        roles: a.string().array().required(),
        name: a.string().required(),
        area: a.string().required(),
        lat: a.float(),
        lng: a.float(),
        adultConfirmed: a.boolean().required(),
        addressPrivate: a.string(),
        suspended: a.boolean(),
        isDemo: a.boolean(),
      })
      .authorization((allow) => [allow.owner().to(['read']), allow.groups(['admin'])]),

    VolunteerProfile: a
      .model({
        owner: a.string(),
        userId: a.id().required(),
        helpTypes: a.string().array().required(),
        freeSlots: a.string().array().required(),
        skills: a.string().array().required(),
        hours: a.float().required(),
        adultConfirmed18Plus: a.boolean().required(),
        urgentEmailAlerts: a.boolean(),
        isDemo: a.boolean(),
      })
      // Homes see the volunteers who asked to join them through listVolunteerApprovalsView.
      .authorization((allow) => [allow.owner().to(['read']), allow.groups(['admin'])]),

    Organisation: a
      .model({
        ownerId: a.id().required(),
        name: a.string().required(),
        description: a.string(),
        area: a.string().required(),
        address: a.string().required(),
        lat: a.float().required(),
        lng: a.float().required(),
        status: a.enum(['pending', 'approved', 'rejected']),
        adultStaffConfirmed: a.boolean().required(),
        reviewedBy: a.string(),
        reviewedAt: a.string(),
        rejectionReason: a.string(),
        isDemo: a.boolean(),
        // Trust: legal registration (public) and what the admin checked before approving.
        registrationType: a.enum(['cci', 'trust', 'society', 'section8']),
        registrationNumber: a.string(),
        darpanId: a.string(),
        verification: a.json(),
      })
      // Everyone else reads homes through listOrganisationsView, which leaves out unapproved ones.
      .authorization((allow) => [allow.groups(['admin'])]),

    // Contact phone and certificate location: admins only, never readable by other users.
    OrganisationPrivate: a
      .model({
        orgId: a.id().required(),
        contactPhone: a.string().required(),
        certificateKey: a.string().required(),
      })
      .authorization((allow) => [allow.groups(['admin'])]),

    VolunteerApproval: a
      .model({
        owner: a.string(),
        orgId: a.id().required(),
        userId: a.id().required(),
        status: a.enum(['pending', 'approved', 'rejected']),
        reviewedAt: a.string(),
        idChecked: a.boolean(),
        idCheckedBy: a.string(),
      })
      .authorization((allow) => [allow.groups(['admin']), allow.owner().to(['read'])]),

    Need: a
      .model({
        orgId: a.id().required(),
        title: a.string().required(),
        urgency: a.enum(['low', 'medium', 'high']),
        urgentAlertedAt: a.string(),
        status: a.enum(['draft', 'open', 'fulfilled', 'closed']),
        aiAssisted: a.boolean(),
        isDemo: a.boolean(),
      })
      .authorization((allow) => [allow.groups(['admin']), allow.authenticated().to(['read']), allow.publicApiKey().to(['read'])]),

    NeedItem: a
      .model({
        needId: a.id().required(),
        orgId: a.id().required(),
        category: a.string().required(),
        title: a.string().required(),
        quantityWanted: a.integer().required(),
        quantityPledged: a.integer().required(),
        quantityReceived: a.integer().required(),
      })
      .authorization((allow) => [allow.groups(['admin']), allow.authenticated().to(['read']), allow.publicApiKey().to(['read'])]),

    Listing: a
      .model({
        owner: a.string(),
        donorId: a.id().required(),
        photoKeys: a.string().array().required(),
        category: a.string().required(),
        condition: a.string().required(),
        quantity: a.integer().required(),
        title: a.string().required(),
        description: a.string().required(),
        area: a.string().required(),
        pickupSlot: a.string(),
        deliveryPreference: a.enum(['donor', 'volunteer']),
        offeredToNeedItemId: a.id(),
        removedReason: a.string(),
        status: a.enum(['draft', 'available', 'reserved', 'donated', 'removed']),
        aiAssisted: a.boolean(),
        isDemo: a.boolean(),
      })
      .authorization((allow) => [
        allow.groups(['admin']),
        allow.owner().to(['read', 'delete']),
        allow.authenticated().to(['read']),
      ]),

    ListingPrivate: a
      .model({
        owner: a.string(),
        listingId: a.id().required(),
        addressPrivate: a.string(),
        lat: a.float(),
        lng: a.float(),
      })
      .authorization((allow) => [allow.owner().to(['read']), allow.groups(['admin'])]),

    Request: a
      .model({
        listingId: a.id().required(),
        needItemId: a.id().required(),
        orgId: a.id().required(),
        donorId: a.id().required(),
        delivery: a.enum(['donor', 'volunteer']),
        volunteerId: a.id(),
        status: a.enum(['pending', 'accepted', 'picked_up', 'delivered', 'cancelled']),
        meetingPlace: a.string(),
        meetingTime: a.string(),
        pickupCodeHash: a.string(),
        deliveryCodeHash: a.string(),
        codeSalt: a.string(),
        attempts: a.integer().required(),
        timeline: a.json(),
        pickupDeadline: a.string(),
        timeoutScheduleName: a.string(),
        // Live tracking: the current trip (phase, last position, ETA, flags, handoff photos) and earlier
        // trips by volunteers who handed it back. Positions themselves live in the Amazon Location tracker.
        trip: a.json(),
        pastTrips: a.json(),
      })
      .authorization((allow) => [allow.groups(['admin'])]),

    // Exact pickup / drop-off spots ("user:<sub>" or "org:<id>"). Only the Lambdas and admins read
    // them; volunteers see a pin only through their own trip.
    PlacePin: a
      .model({
        lat: a.float().required(),
        lng: a.float().required(),
        source: a.enum(['geocode', 'manual']),
        confirmedAt: a.string().required(),
      })
      .authorization((allow) => [allow.groups(['admin'])]),

    // Sent after every trip change. It carries no position: subscribers re-read getTrip, which applies
    // the per-role rules, so a subscription can never leak where someone is.
    TripSignal: a.customType({
      requestId: a.id().required(),
      phase: a.string(),
      at: a.string(),
    }),

    Session: a
      .model({
        orgId: a.id().required(),
        title: a.string().required(),
        skills: a.string().array().required(),
        startsAt: a.string().required(),
        hours: a.float().required(),
        seats: a.integer().required(),
        seatsBooked: a.integer().required(),
        description: a.string(),
      })
      .authorization((allow) => [allow.groups(['admin']), allow.authenticated().to(['read'])]),

    Booking: a
      .model({
        owner: a.string(),
        sessionId: a.id().required(),
        orgId: a.id().required(),
        userId: a.id().required(),
        status: a.enum(['booked', 'attended', 'cancelled']),
        hoursConfirmed: a.float().required(),
      })
      .authorization((allow) => [allow.groups(['admin']), allow.owner().to(['read'])]),

    Certificate: a
      .model({
        owner: a.string(),
        userId: a.id().required(),
        volunteerName: a.string().required(),
        hours: a.float().required(),
        issuedAt: a.string().required(),
      })
      .authorization((allow) => [allow.groups(['admin']), allow.owner().to(['read'])]),

    Message: a
      .model({
        requestId: a.id().required(),
        senderId: a.id().required(),
        senderRole: a.string().required(),
        text: a.string().required(),
        createdAt: a.string().required(),
      })
      .authorization((allow) => [allow.groups(['admin'])]),

    // Usability: in-app notifications and user reports (read and written only through secure-api).
    Notification: a
      .model({
        userId: a.id().required(),
        kind: a.string().required(),
        title: a.string().required(),
        body: a.string(),
        link: a.string(),
        readAt: a.string(),
      })
      .authorization((allow) => [allow.groups(['admin'])]),

    Report: a
      .model({
        reporterId: a.id().required(),
        targetType: a.string().required(),
        targetId: a.id().required(),
        reason: a.string().required(),
        status: a.enum(['open', 'removed', 'dismissed']),
        resolvedAt: a.string(),
        resolvedBy: a.string(),
      })
      .authorization((allow) => [allow.groups(['admin'])]),

    CertificateVerification: a.customType({
      volunteerName: a.string().required(),
      hours: a.float().required(),
      issuedAt: a.string().required(),
    }),

    // --- Custom operations (server-side enforcement) ---------------------------------
    assignSelfRoles: a
      .mutation()
      .arguments({
        roles: a.string().array().required(),
        adultConfirmed: a.boolean().required(),
        name: a.string(),
        area: a.string(),
        volunteerHelpTypes: a.string().array(),
        volunteerFreeSlots: a.string().array(),
        volunteerSkills: a.string().array(),
      })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    registerOrganisation: a
      .mutation()
      .arguments({
        name: a.string().required(),
        description: a.string().required(),
        area: a.string().required(),
        address: a.string().required(),
        registrationType: a.string().required(),
        registrationNumber: a.string().required(),
        darpanId: a.string(),
        contactPhone: a.string().required(),
        certificateKey: a.string().required(),
        adultStaffConfirmed: a.boolean().required(),
      })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    reviewOrganisation: a
      .mutation()
      .arguments({
        orgId: a.id().required(),
        status: a.string().required(),
        rejectionReason: a.string(),
        certificateChecked: a.boolean(),
        registrationChecked: a.boolean(),
        phoneChecked: a.boolean(),
        note: a.string(),
      })
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    removeListing: a
      .mutation()
      .arguments({ listingId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    createNeedSecure: a
      .mutation()
      .arguments({
        orgId: a.id().required(),
        title: a.string().required(),
        urgency: a.string().required(),
        items: a.json().required(),
        aiAssisted: a.boolean(),
      })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    updateNeedItemSecure: a
      .mutation()
      .arguments({ id: a.id().required(), title: a.string(), quantityWanted: a.integer() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    createListingSecure: a
      .mutation()
      .arguments({
        photoKeys: a.string().array(),
        offerToNeedItemId: a.id(),
        deliveryPreference: a.string(),
        category: a.string().required(),
        condition: a.string().required(),
        quantity: a.integer().required(),
        title: a.string().required(),
        description: a.string().required(),
        pickupSlot: a.string(),
        addressPrivate: a.string(),
        aiAssisted: a.boolean(),
      })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    analyzeListingPhoto: a
      .mutation()
      .arguments({ photoKey: a.string().required(), hint: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(aiAssist)),

    proposeNeedKit: a
      .mutation()
      .arguments({ orgId: a.id().required(), sentence: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(aiAssist)),

    verifyCertificate: a
      .query()
      .arguments({ id: a.id().required() })
      .returns(a.ref('CertificateVerification'))
      .authorization((allow) => [allow.publicApiKey(), allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    // --- Flows 6 & 7: Chain of custody, participant-only chat & address reveal ---
    listMyRequests: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    getRequestDetail: a
      .query()
      .arguments({ requestId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    getRequestCodes: a
      .query()
      .arguments({ requestId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    verifyPickupCode: a
      .mutation()
      .arguments({ requestId: a.id().required(), code: a.string().required(), lat: a.float(), lng: a.float(), accuracy: a.float() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    verifyDeliveryCode: a
      .mutation()
      .arguments({ requestId: a.id().required(), code: a.string().required(), lat: a.float(), lng: a.float(), accuracy: a.float() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listRequestMessages: a
      .query()
      .arguments({ requestId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    sendRequestMessage: a
      .mutation()
      .arguments({ requestId: a.id().required(), text: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    // --- Flows 4 & 5: matching, enrolment, atomic reservation and claims ---------------
    saveVolunteerProfile: a
      .mutation()
      .arguments({
        area: a.string().required(),
        helpTypes: a.string().array().required(),
        freeSlots: a.string().array().required(),
        skills: a.string().array(),
        urgentEmailAlerts: a.boolean(),
        adultConfirmed18Plus: a.boolean().required(),
      })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    reserveListing: a
      .mutation()
      .arguments({
        listingId: a.id().required(),
        needItemId: a.id().required(),
        delivery: a.string(),
        meetingPlace: a.string(),
        meetingTime: a.string(),
      })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    acceptDeliveryRequest: a
      .mutation()
      .arguments({ requestId: a.id().required(), locationConsent: a.boolean() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listDeliveryFeed: a
      .query()
      .arguments({ showAll: a.boolean() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    matchListingsForNeedItem: a
      .query()
      .arguments({ needItemId: a.id().required(), radiusKm: a.float(), mode: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(aiAssist)),

    matchNeedsForListing: a
      .query()
      .arguments({ listingId: a.id().required(), radiusKm: a.float(), mode: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(aiAssist)),

    // --- Flow 9: sessions, approvals, bookings, certificates, pooled routes --------------
    createSessionSecure: a
      .mutation()
      .arguments({
        orgId: a.id().required(),
        title: a.string().required(),
        description: a.string(),
        skills: a.string().array(),
        startsAt: a.string().required(),
        hours: a.float().required(),
        seats: a.integer().required(),
      })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listSessionsView: a
      .query()
      .arguments({ scope: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    requestVolunteerApproval: a
      .mutation()
      .arguments({ orgId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    reviewVolunteerApproval: a
      .mutation()
      .arguments({ id: a.id().required(), status: a.string().required(), idSeen: a.boolean() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    bookSession: a
      .mutation()
      .arguments({ sessionId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    cancelBooking: a
      .mutation()
      .arguments({ bookingId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    confirmBooking: a
      .mutation()
      .arguments({ bookingId: a.id().required(), attended: a.boolean().required(), hours: a.float() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    issueCertificate: a
      .mutation()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listVolunteerApprovalsView: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listSessionBookings: a
      .query()
      .arguments({ sessionId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    getPooledRoute: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    // --- Usability (items 1-5, 10) -----------------------------------------------------
    getHomeTasks: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listMyNotifications: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    markNotificationsRead: a
      .mutation()
      .arguments({ id: a.id() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    updateMyProfile: a
      .mutation()
      .arguments({ name: a.string(), area: a.string(), addressPrivate: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    updateListingSecure: a
      .mutation()
      .arguments({ id: a.id().required(), title: a.string(), description: a.string(), quantity: a.integer(), category: a.string(), condition: a.string(), pickupSlot: a.string(), deliveryPreference: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    withdrawListing: a
      .mutation()
      .arguments({ id: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    cancelDelivery: a
      .mutation()
      .arguments({ requestId: a.id().required(), reason: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    releasePickup: a
      .mutation()
      .arguments({ requestId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    unlockDelivery: a
      .mutation()
      .arguments({ requestId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    setNeedPriority: a
      .mutation()
      .arguments({ needId: a.id().required(), urgency: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    setNeedStatus: a
      .mutation()
      .arguments({ needId: a.id().required(), open: a.boolean().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listOffers: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    respondToOffer: a
      .mutation()
      .arguments({ listingId: a.id().required(), accept: a.boolean().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    createReportSecure: a
      .mutation()
      .arguments({ targetType: a.string().required(), targetId: a.id().required(), reason: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listReportsView: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    resolveReport: a
      .mutation()
      .arguments({ id: a.id().required(), action: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    listUsersAdmin: a
      .query()
      .arguments({ q: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    suspendUser: a
      .mutation()
      .arguments({ id: a.id().required(), suspended: a.boolean().required() })
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    listStuckDeliveries: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    // --- Live delivery tracking ------------------------------------------------------------
    updateTripLocation: a
      .mutation()
      .arguments({ requestId: a.id().required(), points: a.json().required() })
      .returns(a.json())
      .authorization((allow) => [allow.group('volunteer')])
      .handler(a.handler.function(secureApi)),

    getTrip: a
      .query()
      .arguments({ requestId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    getTripTrail: a
      .query()
      .arguments({ requestId: a.id().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    attachHandoffPhoto: a
      .mutation()
      .arguments({ requestId: a.id().required(), stage: a.string().required(), photoKey: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.group('volunteer')])
      .handler(a.handler.function(secureApi)),

    listLiveTrips: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    resolveTripFlag: a
      .mutation()
      .arguments({ requestId: a.id().required(), flagId: a.string().required(), resolution: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.function(secureApi)),

    setMyPin: a
      .mutation()
      .arguments({ lat: a.float().required(), lng: a.float().required(), source: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    setOrganisationPin: a
      .mutation()
      .arguments({ orgId: a.id().required(), lat: a.float().required(), lng: a.float().required(), source: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.group('organisation')])
      .handler(a.handler.function(secureApi)),

    geocodeAddress: a
      .query()
      .arguments({ address: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    // Called by the Lambdas (schema-level resource access); admins may call it for testing.
    publishTripSignal: a
      .mutation()
      .arguments({ requestId: a.id().required(), phase: a.string(), at: a.string() })
      .returns(a.ref('TripSignal'))
      .authorization((allow) => [allow.group('admin')])
      .handler(a.handler.custom({ entry: './publishTripSignal.js' })),

    onTripSignal: a
      .subscription()
      .for(a.ref('publishTripSignal'))
      .arguments({ requestId: a.id().required() })
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.custom({ entry: './onTripSignal.js' })),

    // Phase 10: voice need posting. The browser uploads a clip to voice/<identity>/..., this starts an
    // Amazon Transcribe job; the browser then polls getVoiceTranscription until the text is ready.
    startVoiceTranscription: a
      .mutation()
      .arguments({ orgId: a.id().required(), audioKey: a.string().required(), language: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(aiAssist)),

    getVoiceTranscription: a
      .query()
      .arguments({ jobId: a.string().required() })
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(aiAssist)),

    // Website views that match the local server's responses (amplify/functions/secure-api/views.ts).
    getMe: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    listListingsView: a
      .query()
      .arguments({ scope: a.string() })
      .returns(a.json())
      .authorization((allow) => [allow.publicApiKey(), allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    // Approved homes, plus the caller's own. Admins see every home.
    listOrganisationsView: a
      .query()
      .returns(a.json())
      .authorization((allow) => [allow.publicApiKey(), allow.authenticated()])
      .handler(a.handler.function(secureApi)),

    getImpactSummary: a
      .query()
      .arguments({ includeDemo: a.boolean() })
      .returns(a.json())
      .authorization((allow) => [allow.publicApiKey(), allow.authenticated()])
      .handler(a.handler.function(secureApi)),
  })
  .authorization((allow) => [allow.resource(secureApi), allow.resource(aiAssist).to(['query'])]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
    apiKeyAuthorizationMode: {
      expiresInDays: 365,
    },
  },
});
