// Cape of Care trust rules, written in Cedar (https://www.cedarpolicy.com), AWS's open-source policy language.
// The local server evaluates them with @cedar-policy/cedar-wasm; on AWS the same file can be loaded into
// Amazon Verified Permissions. Every write that matters asks these policies first.
//
// How to read them: a `permit` says who may do something at all; a `forbid` is a trust rule that
// overrides any permit. The @id of a forbid that blocked a request becomes the message the person sees.

// ---------------------------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------------------------

@id("donor-can-give")
permit (principal is User, action == Action::"CreateListing", resource)
when { principal.roles.contains("donor") };

@id("volunteer-can-claim")
permit (principal is User, action == Action::"ClaimPickup", resource)
when { principal.roles.contains("volunteer") };

@id("staff-can-register-home")
permit (principal is User, action == Action::"RegisterHome", resource)
when { principal.roles.contains("organisation") };

@id("home-acts-for-itself")
permit (
  principal is User,
  action in [Action::"PostNeed", Action::"ReserveItem", Action::"ApproveVolunteer"],
  resource is Organisation
)
when { resource.owner == principal && resource.approved };

@id("admin-reviews-homes")
permit (principal is User, action == Action::"ApproveOrganisation", resource is Organisation)
when { principal.roles.contains("admin") };

// ---------------------------------------------------------------------------------------------
// Live delivery tracking: who shares, who sees what, and when
// ---------------------------------------------------------------------------------------------

// Only the volunteer carrying the item sends its location, and only while the trip is on.
@id("volunteer-shares-own-trip")
permit (principal is User, action == Action::"UpdateLocation", resource is Trip)
when { resource.volunteer == principal && resource.active };

// The volunteer on the trip confirms each handoff (with the code and a photo of the item).
@id("volunteer-hands-over")
permit (principal is User, action in [Action::"VerifyPickup", Action::"VerifyDelivery"], resource is Trip)
when { resource.volunteer == principal };

// Everyone on the delivery sees its progress and arrival time.
@id("participants-follow-trip")
permit (principal is User, action == Action::"ViewTrip", resource is Trip)
when {
  resource.volunteer == principal ||
  resource.donor == principal ||
  resource.home == principal ||
  principal.roles.contains("admin")
};

// The exact moving position: the donor until the item is collected, then the home.
@id("donor-sees-volunteer-coming")
permit (principal is User, action == Action::"ViewLivePosition", resource is Trip)
when { resource.donor == principal && resource.active && resource.beforePickup };

@id("home-sees-item-coming")
permit (principal is User, action == Action::"ViewLivePosition", resource is Trip)
when { resource.home == principal && resource.active && !resource.beforePickup };

@id("volunteer-sees-self")
permit (principal is User, action in [Action::"ViewLivePosition", Action::"ViewTrail"], resource is Trip)
when { resource.volunteer == principal };

// Admins see positions and the full route of every trip, for accountability.
@id("admin-sees-trips")
permit (principal is User, action in [Action::"ViewLivePosition", Action::"ViewTrail", Action::"ResolveTripFlag"], resource is Trip)
when { principal.roles.contains("admin") };

// ---------------------------------------------------------------------------------------------
// Trust rules
// ---------------------------------------------------------------------------------------------

// Nobody acts on another person's behalf until they have proved they own their email address.
@id("email-not-verified")
forbid (
  principal is User,
  action in [
    Action::"CreateListing",
    Action::"ClaimPickup",
    Action::"RegisterHome",
    Action::"PostNeed",
    Action::"ReserveItem",
    Action::"ApproveVolunteer"
  ],
  resource
)
unless { principal.emailVerified };

// A volunteer learns a donor's home address when they claim a pickup, so staff at a partner
// home must first have seen their original photo ID in person.
@id("id-not-checked")
forbid (principal is User, action == Action::"ClaimPickup", resource)
unless { principal.idChecked };

// New volunteers carry one item at a time, until they have completed two deliveries
// or homes have confirmed four hours of their time.
@id("new-volunteer-limit")
forbid (principal is User, action == Action::"ClaimPickup", resource)
when {
  principal.completedDeliveries < 2 &&
  principal.confirmedHours < 4 &&
  principal.activePickups >= 1
};

// Approving a volunteer means vouching for them: staff must confirm they saw the ID.
@id("volunteer-id-not-seen")
forbid (principal is User, action == Action::"ApproveVolunteer", resource)
unless { context.idSeen };

// A home goes live only after all three checks are done.
@id("home-checks-incomplete")
forbid (principal is User, action == Action::"ApproveOrganisation", resource)
unless { context.certificateChecked && context.registrationChecked && context.phoneChecked };

// A home cannot approve itself, even if its staff member is also an admin.
@id("no-self-approval")
forbid (principal is User, action == Action::"ApproveOrganisation", resource is Organisation)
when { resource.owner == principal };

// Claiming a pickup means agreeing to share live location until the item is delivered.
@id("location-consent-required")
forbid (principal is User, action == Action::"ClaimPickup", resource)
unless { context.locationConsent };

// Three unresolved trip warnings pause new claims until an admin has looked at them.
@id("volunteer-under-review")
forbid (principal is User, action == Action::"ClaimPickup", resource)
when { principal.openTripFlags >= 3 };

// Every handoff needs a photo of the item, taken by the volunteer at that moment.
@id("handoff-photo-required")
forbid (principal is User, action in [Action::"VerifyPickup", Action::"VerifyDelivery"], resource)
unless { context.photoTaken };

// Suspended accounts can do nothing.
@id("account-suspended")
forbid (principal is User, action, resource)
when { principal.suspended };
