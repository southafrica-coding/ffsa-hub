// Shown when a required policy is published but this account can't read it
// (the consent gate fails closed). Shared by the profile-completion gate and
// the onboarding wizard so both say the same thing.
export const AGREEMENTS_UNAVAILABLE_MESSAGE =
  "We couldn't load the policies you need to accept, so the Hub is paused for your account. Reload the page to try again. If this keeps happening, ask a Hub admin to check that your account is active.";
