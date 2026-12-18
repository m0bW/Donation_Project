/**
 * English source strings. Plain words, active voice, sentence case (docs/DESIGN.md).
 * Telugu and Hindi files translate these keys; any missing key falls back to English.
 */
export const en = {
  // Navigation
  'nav.home': 'Home',
  'nav.give': 'Give',
  'nav.needs': 'Needs',
  'nav.volunteer': 'Volunteer',
  'nav.organisation': 'Organisation',
  'nav.admin': 'Admin',
  'nav.impact': 'Impact',
  'nav.matches': 'Find matches',
  'nav.you': 'You',
  'nav.signIn': 'Sign in',
  'nav.signOut': 'Sign out',
  'nav.menu': 'Menu',
  'nav.close': 'Close',
  'nav.howItWorks': 'How it works',
  'nav.language': 'Language',
  'nav.demoPerson': 'View as a demo person…',
  'nav.demoHint': 'See the app as a donor, volunteer, organisation or admin.',
  'footer.rules': 'Items and time only. Never money, cooked food or medicines.',

  // Notifications
  'bell.title': 'Notifications',
  'bell.open': 'Open notifications',
  'bell.unread': '{n} unread',
  'bell.empty': "Nothing new. Updates about your items and deliveries appear here.",
  'bell.markAll': 'Mark all as read',

  // Home (role-based)
  'home.morning': 'Good morning, {name}',
  'home.afternoon': 'Good afternoon, {name}',
  'home.evening': 'Good evening, {name}',
  'home.next': 'What to do next',
  'home.caughtUp': "You're all caught up",
  'home.caughtUpBody': 'When something needs you, it shows up here.',
  'home.quick': 'Quick actions',
  'home.giveItem': 'Give an item',
  'home.postNeed': 'Post a need',
  'home.findPickups': 'Find pickups',
  'home.browseNeeds': 'See what homes need',
  'home.loadError': "Couldn't load your list. Try again in a moment.",
  'home.done': 'Done',
  'home.roleDonor': 'As a donor',
  'home.roleVolunteer': 'As a volunteer',
  'home.roleOrganisation': 'For your organisation',
  'home.roleAdmin': 'As an admin',

  // First-visit guide
  'guide.title': 'How SevaSetu works',
  'guide.step1Title': 'A home asks',
  'guide.step1': "Verified children's homes in Hyderabad post what they need: clothes, books, toys, stationery, blankets or utensils.",
  'guide.step2Title': 'A neighbour gives',
  'guide.step2': 'Photograph something you no longer use. The app fills in the details and shows which homes need it.',
  'guide.step3Title': 'It reaches the home',
  'guide.step3': 'Drop it off yourself, or an adult volunteer collects it. A 6-digit code at each handover keeps it safe.',
  'guide.choose': 'How would you like to help?',
  'guide.asDonor': 'I want to give items',
  'guide.asVolunteer': 'I want to volunteer (18+)',
  'guide.asOrg': "I work at a children's home",
  'guide.browse': 'Just look around',

  // Giving to a need
  'give.thisButton': 'I can give this',
  'give.offerBanner': 'You are giving to {org} for "{item}".',
  'give.offerSent': 'Offered to {org}. You will be told when they accept.',

  // Search and filters
  'filter.searchItems': 'Search items',
  'filter.searchNeeds': 'Search needs',
  'filter.allCategories': 'All categories',
  'filter.allAreas': 'All of Hyderabad',
  'filter.anyUrgency': 'Any urgency',
  'filter.clear': 'Clear',
  'filter.noResults': 'Nothing matches. Try fewer words or another area.',

  // Categories and urgency
  'cat.clothes': 'Clothes',
  'cat.books': 'Books',
  'cat.toys': 'Toys',
  'cat.stationery': 'Stationery',
  'cat.blankets': 'Blankets',
  'cat.utensils': 'Utensils',
  'urgency.high': 'Urgent',
  'urgency.medium': 'Soon',
  'urgency.low': 'When possible',

  // Account
  'account.details': 'Your details',
  'account.name': 'Name',
  'account.area': 'Locality',
  'account.address': 'Pickup address (private)',
  'account.addressHint': 'Only shown to the volunteer collecting from you.',
  'account.save': 'Save details',
  'account.saved': 'Saved.',
  'account.password': 'Change password',
  'account.currentPassword': 'Current password',
  'account.newPassword': 'New password',
  'account.passwordHint': 'At least 8 characters. Other devices will be signed out.',
  'account.passwordChanged': 'Password changed. Other devices were signed out.',
  'auth.forgot': 'Forgot your password?',
  'auth.forgotTitle': 'Reset your password',
  'auth.forgotBody': 'Enter the email you signed up with. We will send a link that works for 30 minutes.',
  'auth.sendLink': 'Send reset link',
  'auth.devLink': 'Local test mode has no email. Use this link instead:',
  'auth.resetTitle': 'Choose a new password',
  'auth.resetButton': 'Save new password',
  'auth.backToSignIn': 'Back to sign in',

  // Common actions
  'action.cancel': 'Cancel',
  'action.save': 'Save',
  'action.edit': 'Edit',
  'action.withdraw': 'Withdraw',
  'action.report': 'Report a problem',
  'action.send': 'Send',
  'report.title': 'Report a problem',
  'report.hint': 'What is wrong? The SevaSetu team will look at it.',
  'report.sent': 'Thanks. The team will review it.',
} as const;

export type MessageKey = keyof typeof en;
