import { z } from "zod";
import { cms, confirm, site } from "./client.mjs";

const role = z.string().max(64).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const email = z.email();
const version = z.int().nonnegative();

/** What an administrator of one website looks after from day to day. */
export function operations({ request, read, change }) {
  const members = cms + "/members", live = cms + "/live", activity = cms + "/activity", details = cms + "/people/details";

  read("list_website_members", "List the accounts of a website with member roles: the roles given by hand, the ones they have in effect, and until when. For people who work in Source use list_members.", site,
    a => request(a, members));
  change("set_website_member", "Replace the roles given to one website member by hand, suspend them or let them back in. Send all the roles, and the versions from list_website_members. Roles that come from a purchase or plan aren't changed here.",
    { ...site, personId: z.uuid(), roles: z.array(role), suspended: z.boolean(), endsOn: z.iso.date().nullable().optional().describe("The last day of these roles, or null for no end. Left out, it stays as it is."),
      expectedVersion: version, policyVersion: version, ...confirm },
    a => request(a, members, "PATCH", { id: a.personId, roles: a.roles, suspended: a.suspended, endsOn: a.endsOn, version: a.expectedVersion, policyVersion: a.policyVersion }));

  read("find_person_details", "Count what a website holds under one exact email address: account, profile, messages, bookings, reviews and orders. Gives the revision that delete_person_details needs.",
    { ...site, email }, a => request(a, details, "POST", { email: a.email }));
  change("delete_person_details", "Delete someone's account, profile, messages, bookings and reviews for good, for a privacy request. Orders stay. Read find_person_details first and show the user what goes.",
    { ...site, email, revision: z.string().min(1).max(256), ...confirm }, a => request(a, details + "/delete", "POST", { email: a.email, revision: a.revision }));

  // A value the website's people can't edit may be protected or internal, whoever asks.
  read("list_live_values", "List a website's live values, such as opening hours or places left, with what is available. A value that isn't editable here is left out.", site, async a => {
    const { configured, items } = await request(a, live);
    return { configured, items: items.map(({ key, label, version, value, available, capacity, editable }) => ({
      key, label, version, available, capacity, editable, ...(editable && ["string", "number", "boolean"].includes(typeof value) ? { value } : {})
    })) };
  });
  change("update_live_value", "Change an editable live value or its capacity, with the version from list_live_values. Visitors see it at once.",
    { ...site, key: z.string().max(80).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/), expectedVersion: version.positive(),
      value: z.union([z.string().max(4096), z.number(), z.boolean()]).optional().describe("Keep its type."),
      capacity: z.int().min(0).max(2147483647).optional().describe("Not below what is already reserved."), ...confirm },
    async a => {
      const saved = await request(a, live, "PATCH", { key: a.key, version: a.expectedVersion, value: a.value, capacity: a.capacity });
      return { key: a.key, version: saved.version };
    });

  read("list_activity", "List the last 100 automation events of a website, such as order emails and webhooks, and whether each was delivered.", site, a => request(a, activity));
  change("retry_activity", "Send one failed automation event again. Each can be retried once, within 30 days. Agency administrators only.",
    { ...site, id: z.uuid(), ...confirm }, a => request(a, activity, "POST", { id: a.id }));
  read("list_unsettled_payments", "List payments without an order, and why. What happens to one is decided in Source, under Orders, after checking the payment provider.", site,
    a => request(a, "/api/finance/recovery"));
}
