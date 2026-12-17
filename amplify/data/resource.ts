import { type ClientSchema, a, defineData } from '@aws-amplify/backend';

const schema = a.schema({
  User: a
    .model({
      email: a.string().required(),
      roles: a.string().array().required(),
      name: a.string().required(),
      area: a.string().required(),
      lat: a.float(),
      lng: a.float(),
      adultConfirmed: a.boolean().required(),
      isDemo: a.boolean(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.groups(['admin']),
    ]),

  VolunteerProfile: a
    .model({
      userId: a.id().required(),
      helpTypes: a.string().array().required(),
      freeSlots: a.string().array().required(),
      skills: a.string().array().required(),
      hours: a.float().required(),
      adultConfirmed18Plus: a.boolean().required(),
      isDemo: a.boolean(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.groups(['admin', 'organisation']).to(['read']),
    ]),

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
    })
    .authorization((allow) => [
      allow.groups(['admin']),
      allow.owner().to(['create', 'read']),
      allow.authenticated().to(['read']),
    ]),

  VolunteerApproval: a
    .model({
      orgId: a.id().required(),
      userId: a.id().required(),
      status: a.enum(['pending', 'approved', 'rejected']),
      reviewedAt: a.string(),
    })
    .authorization((allow) => [
      allow.groups(['admin']),
      allow.owner().to(['create', 'read']),
    ]),

  Need: a
    .model({
      orgId: a.id().required(),
      title: a.string().required(),
      urgency: a.enum(['low', 'medium', 'high']),
      status: a.enum(['draft', 'open', 'fulfilled', 'closed']),
      isDemo: a.boolean(),
    })
    .authorization((allow) => [
      allow.groups(['admin']),
      allow.authenticated().to(['read']),
    ]),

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
    .authorization((allow) => [
      allow.groups(['admin']),
      allow.authenticated().to(['read']),
    ]),

  Listing: a
    .model({
      donorId: a.id().required(),
      photoKeys: a.string().array().required(),
      category: a.string().required(),
      condition: a.string().required(),
      quantity: a.integer().required(),
      title: a.string().required(),
      description: a.string().required(),
      area: a.string().required(),
      pickupSlot: a.string(),
      lat: a.float(),
      lng: a.float(),
      status: a.enum(['draft', 'available', 'reserved', 'donated', 'removed']),
      isDemo: a.boolean(),
    })
    .authorization((allow) => [
      allow.groups(['admin']),
      allow.owner().to(['create', 'read', 'update', 'delete']),
      allow.authenticated().to(['read']),
    ]),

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
    })
    .authorization((allow) => [
      allow.groups(['admin']),
    ]),

  Session: a
    .model({
      orgId: a.id().required(),
      title: a.string().required(),
      skills: a.string().array().required(),
      startsAt: a.string().required(),
      hours: a.float().required(),
      seats: a.integer().required(),
      seatsBooked: a.integer().required(),
    })
    .authorization((allow) => [
      allow.groups(['admin']),
      allow.authenticated().to(['read']),
    ]),

  Booking: a
    .model({
      sessionId: a.id().required(),
      orgId: a.id().required(),
      userId: a.id().required(),
      status: a.enum(['booked', 'attended', 'cancelled']),
      hoursConfirmed: a.float().required(),
    })
    .authorization((allow) => [
      allow.groups(['admin']),
      allow.owner().to(['read']),
    ]),

  Certificate: a
    .model({
      userId: a.id().required(),
      volunteerName: a.string().required(),
      hours: a.float().required(),
      issuedAt: a.string().required(),
    })
    .authorization((allow) => [
      allow.groups(['admin']),
      allow.publicApiKey().to(['read']),
      allow.authenticated().to(['read']),
    ]),

  Message: a
    .model({
      requestId: a.id().required(),
      senderId: a.id().required(),
      senderRole: a.string().required(),
      text: a.string().required(),
      createdAt: a.string().required(),
    })
    .authorization((allow) => [
      allow.groups(['admin']),
    ]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
    apiKeyAuthorizationMode: {
      expiresInDays: 30,
    },
  },
});
