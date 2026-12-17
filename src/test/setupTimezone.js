// Business logic runs on Cairo time (Africa/Cairo). Pin it before any test
// file loads so results do not depend on the machine's time zone.
process.env.TZ = 'Africa/Cairo';
