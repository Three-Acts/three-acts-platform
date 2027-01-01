/**
 * What brought someone to a website, kept beside a form, a booking or an order they sent. It is never one of
 * their answers. The website sends it, so everything in it is only what a browser claimed.
 */

/** Carries `VisitSource` as JSON in plain ASCII. The body stays what the visitor typed, so a retry still matches. */
export const VISIT_SOURCE_HEADER = "X-Visit-Source";

/** A link's own campaign tags, such as `utm_source`. */
export type VisitCampaign = {
  source: string; medium?: string; campaign?: string; content?: string; term?: string;
  /** The day they came through it, such as 2026-12-31. */
  day?: string;
  /** How many of `pages` came before it, so the ones it led to can be told apart. */
  after?: number;
};

export type VisitSource = {
  /** The tagged links they came through, oldest first. */
  ads: VisitCampaign[];
  /** The website that linked to them, when no link had tags. */
  referrer?: string;
  /** The day `referrer` linked to them, or the day they first came. Only when no link had tags. */
  day?: string;
  /** Paths without a query, in the order they were opened. */
  pages: string[];
  /** Pages left out after the first one, to keep the list short. */
  skipped?: number;
};

const LONGEST = 8_000;
const PAGES = 30;
const ADS = 10;
const tags = ["medium", "campaign", "content", "term"] as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** One line of plain text. Empty for an email address or a whole link with a query, which some put in their tags. */
function line(value: unknown, longest: number): string {
  if (typeof value !== "string") return "";
  // Half a character can't be stored, and marks that turn the reading direction would disguise the rest.
  const text = value.slice(0, longest * 2).replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").replace(/[\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "").trim();
  return /@|:\/\/|[?&#][^=]*=|%(?:25)*(?:40|3f)/i.test(text) ? "" : [...text].slice(0, longest).join("");
}

const list = (value: unknown, longest: number): unknown[] => Array.isArray(value) ? value.slice(0, longest) : [];

const count = (value: unknown) => Number.isInteger(value) && Number(value) > 0 ? Math.min(Number(value), 9_999) : 0;

const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value));

function campaign(value: unknown): VisitCampaign | undefined {
  if (!isObject(value)) return undefined;
  const source = line(value.source, 100);
  if (!source) return undefined;
  const { day } = value;
  return {
    source,
    ...Object.fromEntries(tags.map((tag) => [tag, line(value[tag], 100)] as const).filter(([, text]) => text)),
    ...(isDay(day) && { day }),
    ...(count(value.after) && { after: count(value.after) })
  };
}

function page(value: unknown): string {
  const path = line(value, 200);
  return /^\/(?!\/)(?!.*%(?:25)*(?:40|3f|23))[^?#\\]*$/.test(path) ? path : "";
}

/** Reads what a website sent or what is stored. Null when nothing in it can be used, and never an error. */
export function readVisitSource(input: unknown): VisitSource | null {
  if (typeof input !== "string" || !input || input.length > LONGEST) return null;
  let sent: unknown;
  try {
    sent = JSON.parse(input);
  } catch {
    return null;
  }
  if (!isObject(sent)) return null;
  const opened = list(sent.pages, PAGES).map(page);
  const pages = opened.filter(Boolean);
  const ads = list(sent.ads, ADS).flatMap((ad) => campaign(ad) ?? []).map(({ after, ...ad }): VisitCampaign => {
    // Pages that are left out here no longer count.
    const before = opened.slice(0, after ?? 0).filter(Boolean).length;
    return before ? { ...ad, after: before } : ad;
  });
  const referrer = typeof sent.referrer === "string" && /^(?=.{4,100}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(sent.referrer) ? sent.referrer : undefined;
  if (!ads.length && !referrer && !pages.length) return null;
  return {
    ads, ...(!ads.length && referrer && { referrer }), ...(!ads.length && isDay(sent.day) && { day: sent.day }), pages, ...(count(sent.skipped) && { skipped: count(sent.skipped) })
  };
}

const names: Readonly<Record<string, string>> = {
  google: "Google", facebook: "Facebook", fb: "Facebook", instagram: "Instagram", ig: "Instagram", linkedin: "LinkedIn", tiktok: "TikTok",
  youtube: "YouTube", bing: "Bing", x: "X", twitter: "X", pinterest: "Pinterest", whatsapp: "WhatsApp", reddit: "Reddit", snapchat: "Snapchat"
};

/** Ad services write a paid click in several ways. */
export const isPaidCampaign = ({ medium }: VisitCampaign): boolean => /^(?:cpc|ppc|cpm|paid.*)$/i.test(medium ?? "");

/** "Facebook ad", or "Facebook link" and "Newsletter" when the link doesn't say anyone paid for it. */
export function campaignName(campaign: VisitCampaign): string {
  const { source } = campaign;
  const known = source.toLowerCase();
  const name = Object.hasOwn(names, known) ? names[known] : source[0].toUpperCase() + source.slice(1);
  if (isPaidCampaign(campaign)) return `${name} ad`;
  // These sell ads too, so their name alone leaves it open.
  return Object.hasOwn(names, known) ? `${name} link` : name;
}

/** One line for a table, in order: "Facebook ad → Instagram link → Google ad", or "Facebook ad → 2 more → Google ad" for more than fit. */
export function visitSourceText(input: unknown): string {
  const visit = readVisitSource(input);
  if (!visit) return "";
  const { ads, referrer } = visit;
  if (!ads.length) return referrer ?? "Not known";
  const names = ads.map(campaignName).filter((name, index, all) => name !== all[index - 1]);
  return (names.length > 3 ? [names[0], `${names.length - 2} more`, names.at(-1)] : names).join(" → ");
}

/** One line for a spreadsheet, with every ad and its campaign as it is written in the ad account. */
export function visitSourceDetails(input: unknown): string {
  const ads = readVisitSource(input)?.ads;
  return ads?.length ? ads.map((ad) => ad.campaign ? `${campaignName(ad)} (${ad.campaign})` : campaignName(ad)).join(", then ") : visitSourceText(input);
}
