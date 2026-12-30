// Fictional businesses. The mix of pages, fields, forms and rules follows real
// websites of each industry; names, words and people are made up.
const field = (key, label, type = "text", more = {}) => ({ key, label, type, ...more });
const pick = (key, label, ...values) => field(key, label, "select", { options: values.map((value) => ({ value: value.toLowerCase().replace(/[^a-z0-9]+/g, "-"), label: value })) });
const c = (id, label, ...fields) => ({ id: `custom-${id}`, label, fields: [...fields] });
const long = (key, label) => field(key, label, "textarea");
const num = (key, label) => field(key, label, "number");
const yes = (key, label) => field(key, label, "boolean");
const when = (key, label) => field(key, label, "datetime");
const form = (id, label, ...fields) => ({ id: `custom-${id}`, label, fields });
const week = [1, 2, 3, 4, 5], daily = [1, 2, 3, 4, 5, 6, 7];
const open = (id, days, from, to, more = {}) => ({ id, days, from, to, ...more });
const rules = { closed: [], opens: 60, closes: 60 };
const appointments = (services, atOnce = 1, times = [open("week", week, "09:00", "17:00")]) => ({ type: "appointments", ...rules, atOnce, times, services: services.map(([label, length, pause], i) => ({ id: `s${i}`, label, length, ...(pause && { break: pause }) })) });
const tables = (items, length = 90, maxLength = 180, times = [open("lunch", daily, "12:00", "15:00"), open("dinner", daily, "18:00", "23:00")], more = {}) => ({ type: "reservations", ...rules, length, maxLength, times, items: items.map(([label, quantity, min, max], i) => ({ id: `t${i}`, label, quantity, ...(max && { people: { min, max } }) })), ...more });
const sessions = (...times) => ({ type: "sessions", ...rules, times: times.map(([days, from, to, slots], i) => open(`c${i}`, days, from, to, { slots })) });
const stay = (items, minimum = 1) => ({ type: "multi-day", ...rules, opens: 365, minimum, start: "15:00", end: "10:00", items: items.map(([label, quantity, min, max], i) => ({ id: `r${i}`, label, quantity, ...(max && { people: { min, max } }) })) });
const hire = (items, minimum = 1) => ({ type: "multi-day", ...rules, minimum, times: [open("counter", [1, 2, 3, 4, 5, 6], "07:00", "17:00")], items: items.map(([label, quantity], i) => ({ id: `h${i}`, label, quantity })) });
const goods = (...rows) => rows.map(([title, price, inventory, category = "general"]) => ({ title, price, inventory, category }));
const site = (kind, industry, name, more) => ({ kind, industry, name, ...more });

export const blueprints = [
  // Simple marketing
  site("marketing", "Law firm", "Harrow & Finch", { collections: [c("practice-areas", "Practice areas", long("summary", "Summary")), c("people", "People", field("role", "Role"), num("admitted", "Admitted"))], forms: [form("case-review", "Case review", pick("area", "Area", "Family", "Property", "Tax"), long("details", "Details"))] }),
  site("marketing", "Architecture studio", "Plinth Works", { collections: [c("projects", "Projects", num("year", "Year"), pick("sector", "Sector", "Housing", "Public", "Retail"), field("cover", "Cover", "image"))], forms: [form("brief", "New brief", field("budget", "Budget"), long("site", "The site"))] }),
  site("marketing", "Construction", "Stonegate Build", { collections: [c("works", "Works", field("place", "Place"), num("value", "Value"))], forms: [form("tender", "Tender request", field("company", "Company", "text", { required: true }), long("scope", "Scope"))] }),
  site("marketing", "Dental practice", "Bright Lane Dental", { collections: [c("treatments", "Treatments", num("minutes", "Minutes"), num("fee", "Fee from")), c("fees", "Fees")], forms: [form("call-back", "Request a call back", field("phone", "Phone", "text", { required: true }), pick("found", "How did you find us?", "Search", "Friend", "Referral", "Other"))] }),
  site("marketing", "Estate agent", "Cobble Row Homes", { collections: [c("listings", "Listings", num("price", "Price"), num("bedrooms", "Bedrooms"), pick("state", "State", "For sale", "Under offer", "Sold")), c("areas", "Area guides", long("schools", "Schools"))], forms: [form("valuation", "Valuation", field("address", "Address", "text", { required: true }), pick("timing", "Timing", "Now", "This year", "Just curious"))] }),
  site("marketing", "Software company", "Ledgerleaf", { collections: [c("changelog", "Changelog", when("released", "Released")), c("integrations", "Integrations", pick("category", "Category", "Bank", "Payroll"))], forms: [form("demo", "Book a demo", field("company", "Company"), pick("size", "Team size", "1 to 10", "11 to 50", "Over 50"))] }),
  site("marketing", "Charity", "Rivermouth Trust", { collections: [c("campaigns", "Campaigns", num("goal", "Goal"), yes("urgent", "Urgent")), c("reports", "Reports", num("year", "Year"))], forms: [form("volunteer", "Volunteer", yes("weekends", "Weekends"), long("why", "Why"))] }),
  site("marketing", "Photographer", "North Light", { collections: [c("series", "Series", field("cover", "Cover", "image"), long("story", "Story"))], forms: [form("commission", "Commission", field("date", "Date"), long("idea", "Idea"))] }),
  site("marketing", "Winery", "Saltbush Estate", { collections: [c("wines", "Wines", num("vintage", "Vintage"), long("notes", "Tasting notes"))], forms: [form("trade", "Trade enquiry", field("company", "Company"), pick("volume", "Volume", "Cases", "Pallets"))] }),
  site("marketing", "Manufacturer", "Torque & Tin", { collections: [c("machines", "Machines", num("weight", "Weight"), num("power", "Power")), c("downloads", "Downloads", field("sheet", "Sheet", "file"))], forms: [form("quote", "Quote", field("quantity", "Quantity"), long("spec", "Specification"))] }),
  site("marketing", "Recruitment agency", "Second Desk", { collections: [c("jobs", "Jobs", num("salary", "Salary"), pick("contract", "Contract", "Permanent", "Temporary"), when("closes", "Closes"))], forms: [form("apply", "Apply", field("job", "Job", "text", { required: true }), long("cover", "Cover letter"))] }),
  site("marketing", "Local news", "The Harbour Post", { collections: [c("stories", "Stories", long("body", "Body"), pick("desk", "Desk", "News", "Sport", "Culture"), when("published", "Published"))], forms: [form("tip", "Send a tip", long("tip", "Tip"))], many: true }),
  site("marketing", "Festival", "Lantern Weekend", { collections: [c("acts", "Acts", when("plays", "Plays"), pick("stage", "Stage", "River", "Hill")), c("sponsors", "Sponsors", num("tier", "Tier"))], forms: [form("stall", "Stall", field("trade", "What you sell"))] }),
  // Bookings
  site("booking", "Restaurant", "Ember Table", { collections: [c("menu", "Menu", num("price", "Price"), pick("course", "Course", "Starter", "Main", "Dessert"))], booking: tables([["Table for two", 4, 1, 2], ["Table for four", 3, 2, 4], ["Long table", 1, 5, 10]]) }),
  site("booking", "Hair salon", "Comb & Co", { collections: [c("styles", "Styles")], booking: appointments([["Cut", 45, 15], ["Colour", 120, 15], ["Fringe", 15]], 3, [open("days", [2, 3, 4, 5, 6], "09:00", "18:00")]) }),
  site("booking", "Dentist", "Molar House", { collections: [c("treatments", "Treatments", num("fee", "Fee"))], booking: appointments([["Check-up", 30], ["Scale and polish", 45, 15], ["Sedation", 60, 30]], 2) }),
  site("booking", "Yoga studio", "Quiet Floor", { collections: [c("teachers", "Teachers", long("bio", "Bio"))], booking: sessions([daily, "07:00", "08:00", 12], [week, "18:00", "19:15", 14], [[6], "10:00", "12:00", 20]) }),
  site("booking", "Guest house", "Dune Rooms", { collections: [c("rooms", "Rooms", num("rate", "Rate"), num("sleeps", "Sleeps"))], booking: stay([["Garden suite", 2, 1, 2], ["Family room", 1, 2, 5], ["Attic", 1, 1, 1]], 2) }),
  site("booking", "Tool hire", "Lift & Shift Hire", { collections: [c("tools", "Tools", num("day", "Per day"))], booking: hire([["Digger", 2], ["Trailer", 3], ["Breaker", 1]]) }),
  site("booking", "Vet", "Paw Street", { booking: appointments([["Consultation", 20, 10], ["Vaccination", 10, 5]], 1), collections: [c("advice", "Advice", long("body", "Body"))] }),
  site("booking", "Escape rooms", "Locked In", { booking: tables([["The Vault", 1, 2, 6], ["The Attic", 1, 2, 5]], 60, 60, [open("late", daily, "10:00", "01:00")], { chooseItem: true }), collections: [c("rooms", "Rooms", num("level", "Level"))] }),
  site("booking", "Padel club", "Glass Court", { booking: tables([["Court", 4]], 60, 120, [open("all", daily, "06:00", "23:00")]), collections: [c("leagues", "Leagues")] }),
  site("booking", "Museum tours", "Old Mint Museum", { booking: sessions([daily, "10:00", "11:00", 25], [daily, "14:00", "15:00", 25]), collections: [c("exhibits", "Exhibits", when("until", "Until"))] }),
  site("booking", "Driving school", "Clutch Point", { booking: appointments([["Lesson", 60, 15], ["Double lesson", 120, 15]], 2, [open("all", [1, 2, 3, 4, 5, 6], "08:00", "19:00")]), collections: [c("areas", "Areas")] }),
  site("booking", "Night bar", "After Ten", { booking: tables([["Booth", 3, 2, 6]], 120, 240, [open("night", [4, 5, 6], "20:00", "03:00")]), collections: [c("events", "Events", when("starts", "Starts"))] }),
  site("booking", "Campsite", "Fern Hollow", { booking: stay([["Tent pitch", 6, 1, 6], ["Cabin", 2, 1, 4]], 1), collections: [c("pitches", "Pitches")] }),
  site("booking", "Coworking", "Common Desk", { booking: hire([["Meeting room", 1], ["Studio", 2]]), collections: [c("locations", "Locations")] }),
  // Memberships
  site("membership", "Professional association", "Guild of Surveyors", { collections: [c("events", "Events", when("starts", "Starts")), c("resources", "Resources", long("body", "Body"))], levels: ["Associate", "Fellow"] }),
  site("membership", "Gym", "Iron Pier", { collections: [c("programmes", "Programmes")], levels: ["Off peak", "All hours"], booking: sessions([daily, "06:30", "07:15", 10]) }),
  site("membership", "Online course", "Slow Letters", { collections: [c("lessons", "Lessons", num("order", "Order"), long("body", "Body"))], levels: ["Free", "Full course"] }),
  site("membership", "Alumni network", "Westbrook Alumni", { collections: [c("chapters", "Chapters")], levels: ["Graduate", "Mentor"] }),
  site("membership", "Wine club", "Cellar Nine", { collections: [c("cases", "Cases")], levels: ["Taster", "Collector"], products: goods(["Mixed case", 95, 12, "wine"], ["Reserve red", 38, 4, "wine"]) }),
  site("membership", "Trade union", "Dockhands Local", { collections: [c("notices", "Notices", long("body", "Body"))], levels: ["Member", "Steward"] }),
  site("membership", "Investor club", "Second Round", { collections: [c("deals", "Deals", num("raise", "Raise"))], levels: ["Observer", "Investor"] }),
  // Shops
  site("shop", "Coffee roaster", "Tin Roof Coffee", { collections: [c("brew-guides", "Brew guides", long("steps", "Steps"))], forms: [form("wholesale", "Wholesale", field("company", "Company"), field("kilos", "Kilos a week"))], products: goods(["House espresso", 14.5, 40, "coffee"], ["Filter bundle", 32, 9, "coffee"], ["Last of the harvest", 21.95, 1, "coffee"], ["Dripper", 24, 15, "gear"]) }),
  site("shop", "Bookshop", "Margin Notes", { collections: [c("picks", "Staff picks", long("review", "Review"))], products: goods(["Sea Atlas", 45, 3, "books"], ["Pocket Verse", 9.99, 60, "books"], ["Signed first edition", 250, 1, "rare"]) }),
  site("shop", "Ceramics", "Kiln Yard", { collections: [c("makers", "Makers")], products: goods(["Speckled mug", 28, 12, "tableware"], ["Moon jar", 480, 1, "vessels"], ["Seconds bowl", 12, 7, "tableware"]) }),
  site("shop", "Plant nursery", "Moss & Fern", { collections: [c("care", "Care guides", long("body", "Body"))], products: goods(["Fig tree", 65, 5, "trees"], ["Seed mix", 4.25, 200, "seeds"]) }),
  site("shop", "Bike shop", "Spoke Lane", { collections: [c("rides", "Rides")], products: goods(["Gravel bike", 1899, 2, "bikes"], ["Inner tube", 7.5, 90, "parts"], ["Bell", 11, 14, "parts"]), booking: appointments([["Bike service", 60]], 2) }),
  site("shop", "Fashion label", "Hemline Nine", { collections: [c("looks", "Looks", field("cover", "Cover", "image"))], products: goods(["Linen coat", 310, 3, "coats"], ["Wool scarf", 72, 8, "scarves"], ["Tote", 0.99, 25, "bags"]) }),
  site("shop", "Bakery", "Crumb Office", { collections: [c("breads", "Breads")], products: goods(["Sourdough", 6.5, 10, "bread"], ["Celebration cake", 54, 2, "cakes"]), forms: [form("cake", "Cake order", field("date", "Date", "text", { required: true }), long("message", "Message on the cake"))] }),
  site("shop", "Tickets", "Small Hall", { collections: [c("shows", "Shows", when("starts", "Starts"))], products: goods(["Friday seat", 22, 6, "tickets"], ["Balcony", 15, 3, "tickets"]) }),
  site("shop", "Furniture", "Oak & Ash", { collections: [c("rooms", "Rooms")], products: goods(["Desk", 740, 2, "tables"], ["Stool", 129.5, 11, "seating"]) }),
  // Portals: everything at once
  site("portal", "University department", "School of Rivers", { collections: [c("courses", "Courses", num("credits", "Credits")), c("staff", "Staff", field("role", "Role")), c("papers", "Papers", long("abstract", "Abstract"))], levels: ["Student", "Tutor"], forms: [form("extension", "Extension", long("reason", "Reason"))], booking: appointments([["Tutorial", 30]], 2), products: goods(["Field guide", 18, 20, "books"]) }),
  site("portal", "Sports federation", "Paddle League", { collections: [c("clubs", "Clubs"), c("fixtures", "Fixtures", when("starts", "Starts"))], levels: ["Player", "Referee"], forms: [form("transfer", "Transfer", field("club", "Club", "text", { required: true }))], booking: sessions([[6, 7], "09:00", "12:00", 16]), products: goods(["Licence", 35, 500, "licences"], ["Team shirt", 42, 9, "kit"]) }),
  site("portal", "Private clinic", "Aster Clinic", { collections: [c("doctors", "Doctors", field("speciality", "Speciality")), c("conditions", "Conditions", long("body", "Body"))], levels: ["Patient", "Referrer"], forms: [form("referral", "Referral", long("notes", "Notes"))], booking: appointments([["First visit", 45, 15], ["Follow-up", 20, 10]], 3), products: goods(["Home test", 59, 30, "tests"]) }),
  site("portal", "Spa resort", "Warm Stone", { collections: [c("suites", "Suites", num("rate", "Rate")), c("rituals", "Rituals", num("minutes", "Minutes"))], levels: ["Guest", "Resident"], forms: [form("event", "Private event", field("guests", "Guests"))], booking: stay([["Suite", 3, 1, 3]], 1), products: goods(["Gift card", 100, 1000, "gifts"], ["Bath salts", 19.9, 6, "gifts"]) }),
  site("portal", "Property management", "Keyholder", { collections: [c("buildings", "Buildings"), c("notices", "Notices", long("body", "Body"))], levels: ["Tenant", "Owner"], forms: [form("repair", "Repair", pick("room", "Room", "Kitchen", "Bathroom", "Other"), long("problem", "Problem", { required: true }))], booking: hire([["Parking bay", 2], ["Moving lift", 1]]), products: goods(["Spare fob", 25, 40, "keys"]) }),
  site("portal", "Community theatre", "The Prompt Corner", { collections: [c("productions", "Productions", when("opens", "Opens")), c("crew", "Crew")], levels: ["Friend", "Patron"], forms: [form("audition", "Audition", field("part", "Part"))], booking: sessions([[5, 6], "19:30", "22:00", 30]), products: goods(["Programme", 5, 80, "print"], ["Patron evening", 60, 5, "events"]) })
];
