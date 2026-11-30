// Local no-op for the Google sign-in script: the page's auth-status probe
// loads this instead of accounts.google.com. Minimal API surface so callers
// that wait for the script never fail, and nothing network happens.
window.google = window.google || {};
window.google.accounts = window.google.accounts || {};
window.google.accounts.id = {
  initialize: function () {},
  renderButton: function () {},
  prompt: function () {},
  cancel: function () {},
};
window.google.accounts.oauth2 = {
  initTokenClient: function () { return {}; },
  requestAccessToken: function () {},
  revoke: function () {},
};
