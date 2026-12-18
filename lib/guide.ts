// Plain-language help shown in the sidebar, on every page header, and on /guide.
// Keep wording for a non-technical client: what the page is for, then what to do.

export interface PageGuide {
  /** One line under the nav label and in tooltips. */
  summary: string;
  /** Short ordered steps for "How to use this page". */
  steps: string[];
  /** Glossary terms used on the page (keys of GLOSSARY). */
  terms: string[];
}

export const PAGE_GUIDE: Record<string, PageGuide> = {
  "/guide": {
    summary: "What every page does and how to use it",
    steps: [
      "Read the three-step workflow: Discover, Evaluate, Execute.",
      "Open any page from the list to jump straight to it.",
      "Use the glossary when a term or abbreviation is unclear.",
    ],
    terms: [],
  },
  "/": {
    summary: "Daily snapshot: best targets, market and alerts",
    steps: [
      "Check the headline cards for the size and value of today's target list.",
      "Use the basin buttons and date range in the top bar to narrow every number on the page.",
      "Click a row in Top 10 opportunities to open its full analysis.",
      "Click Review new targets to open the full ranked list in the Opportunity Explorer.",
    ],
    terms: ["Sample", "Qualified", "Score", "IRR", "Payout", "WTI", "Permit"],
  },
  "/opportunities": {
    summary: "Searchable table of every acquisition target",
    steps: [
      "Use the quick filters or the filter row (basin, type, value, IRR, payout) to narrow the list.",
      "Switch between table and card view with the icons at the top right.",
      "Click a row to preview it, then Open full analysis or Value.",
      "Tick several rows to Add to pipeline, Export CSV or Send to outreach review (nothing is sent until you approve).",
      "Untick Hide closed deals in the filters to include closed deals.",
    ],
    terms: ["Score", "Confidence", "NRA", "IRR", "Payout", "MI", "RI", "ORRI", "Offer", "Probate", "Suspended funds"],
  },
  "/map": {
    summary: "Wells, permits and targets on a live Texas map",
    steps: [
      "Zoom and drag the map; wells for the visible area load automatically.",
      "Click any dot to see the well or target details, then open its page.",
      "Turn layers on or off in the Layers panel and pick a basemap style (Bright is easiest to read).",
      "Click Select area, click points on the map to draw a shape, then Close shape to total the targets inside.",
    ],
    terms: ["Producing", "Permit", "DUC", "Lateral", "Section grid", "Basin", "Score", "API number"],
  },
  "/market": {
    summary: "Who is drilling where, with real Texas RRC data",
    steps: [
      "Compare operators by active and producing wells and recent permits.",
      "Use the basin filter in the top bar to focus on one area.",
    ],
    terms: ["Operator", "Permit", "Producing", "RRC", "WTI", "Henry Hub"],
  },
  "/owners": {
    summary: "Mineral owners and signals that they may sell",
    steps: [
      "Search or scroll the owner list; each owner shows their interests and seller signals.",
      "Seller signals such as Recent probate or Absentee suggest an owner may be open to an offer.",
      "Open an owner's asset to value it, or mark them Do not contact to block outreach.",
    ],
    terms: ["Seller signal", "Probate", "Suspended funds", "NRA", "Do not contact"],
  },
  "/valuation": {
    summary: "Model what a target is worth and what to offer",
    steps: [
      "Pick an asset, then move the sliders (oil and gas price, decline, discount rate, offer).",
      "Bear, Base and Bull show low, expected and high cases side by side.",
      "Use Strip, Operator deck or Stress to load a preset price outlook.",
      "Move the Offer slider to see the return you would earn at that purchase price.",
    ],
    terms: ["IRR", "NPV", "PV10", "Payout", "Multiple", "Decline", "b factor", "NRI", "Bear / Base / Bull", "WTI", "Henry Hub"],
  },
  "/review": {
    summary: "Approve or reject what the AI agents found",
    steps: [
      "Each item is a fact an AI agent read from a document but was not sure about, shown next to its source.",
      "Approve to accept it, Reject to discard it, or edit the values and Save edits.",
      "Keyboard shortcuts: A approve, R reject, E edit, J and K move between items.",
      "Use Upload to add a new deed or document for the agents to read.",
    ],
    terms: ["Confidence", "Agent", "Evidence"],
  },
  "/pipeline": {
    summary: "Every deal by stage, from identified to closed",
    steps: [
      "Each column is a deal stage; scroll sideways to see all ten stages.",
      "Drag a card to another column to move the deal forward or back.",
      "Click the asset ID on a card to open the deal's analysis.",
      "Switch to List for a sortable table view of every deal.",
    ],
    terms: ["Est. value", "Offer", "Days in stage", "Closed lost"],
  },
  "/outreach": {
    summary: "Letters to owners waiting for your approval",
    steps: [
      "Pick a draft letter from the Pending tab and read it.",
      "Click Edit to change the text, then Approve or Reject. Approved letters move to the Approved tab.",
      "Nothing is sent to an owner until you approve it.",
    ],
    terms: ["Do not contact", "Offer"],
  },
  "/agents": {
    summary: "Status of the AI agents that gather data",
    steps: [
      "Each card shows what an agent does, when it last ran and whether it succeeded.",
      "Click Run now to start an agent immediately, or Pause to stop it. No agent ever contacts an owner.",
      "Failed runs show the error so the team can fix the source.",
    ],
    terms: ["Agent", "RRC"],
  },
  "/sources": {
    summary: "Where the data comes from and how fresh it is",
    steps: [
      "Each row is one public data source with its last successful load.",
      "Healthy means loaded on schedule; Delayed means the last nightly load is late; Failed needs the team to fix it.",
    ],
    terms: ["RRC", "Sample"],
  },
  "/reports": {
    summary: "Printable daily desk brief",
    steps: [
      "Read the daily brief; its numbers match the Command Center.",
      "Click Print or use the browser print dialog to save it as a PDF and share it.",
    ],
    terms: [],
  },
  "/criteria": {
    summary: "Your buy box: which targets count as qualified",
    steps: [
      "Choose basins, counties, asset types, value range, minimum IRR and maximum payout.",
      "Adjust the score weights to say what matters most to you.",
      "The preview on the right re-ranks immediately so you can see which targets pass.",
    ],
    terms: ["Score", "Qualified", "IRR", "Payout", "Confidence", "MI", "RI", "ORRI"],
  },
  "/settings": {
    summary: "Theme and alert preferences",
    steps: ["Change the color theme and which alerts you receive.", "The desk signs in with a PIN, so there are no accounts to manage."],
    terms: [],
  },
  "/operators": {
    summary: "One operator's wells, leases and permits",
    steps: [
      "See how many wells this operator runs, by county, and its recent permits.",
      "Click Map next to a county or permit to see it on the map.",
    ],
    terms: ["Operator", "Lease", "Producing", "Permit", "API number"],
  },
  "/assets": {
    summary: "Full analysis of one acquisition target",
    steps: [
      "Read Why this screens (why the target passed your criteria), then check the value, recommended offer and IRR.",
      "Use the tabs for overview, ownership, production, valuation, activity, documents and audit trail.",
      "Next steps, in order: Add to Pipeline, Generate Offer Package, then Approve Outreach (nothing is sent until approved).",
    ],
    terms: ["Score", "Confidence", "NRA", "NRI", "PV10", "IRR", "Payout", "Multiple", "Tract", "Abstract", "Decline"],
  },
  "/tracts": {
    summary: "One tract of land and the interests in it",
    steps: ["Review the legal description, owners and wells on this tract.", "Open an owner or well to go deeper."],
    terms: ["Tract", "Abstract", "NRA", "Lease"],
  },
};

export function guideFor(pathname: string): PageGuide | undefined {
  if (PAGE_GUIDE[pathname]) return PAGE_GUIDE[pathname];
  const base = `/${pathname.split("/")[1] ?? ""}`;
  return PAGE_GUIDE[base];
}

export const GLOSSARY: Record<string, string> = {
  Abstract: "A numbered land survey in Texas used in legal descriptions of a tract.",
  Agent: "An automated AI worker that reads public records, deeds or production data and proposes findings for review.",
  "API number": "The unique ID the state gives every well, e.g. 42-123-45678.",
  "b factor": "How quickly the production decline slows over time. Higher means the well flattens out sooner.",
  Basin: "A large geological region with oil and gas, such as the Permian or Haynesville.",
  "Bear / Base / Bull": "Low, expected and high scenarios for prices and production.",
  "Closed lost": "A deal that ended without a purchase. It is excluded from pipeline value.",
  Confidence: "How sure the model is about the data behind a target: High, Medium or Low, based on how complete and recent the evidence is.",
  "Days in stage": "How long a deal has sat in its current stage. Long waits may need follow-up.",
  Decline: "The rate at which a well's production falls each year (Di is the starting rate).",
  "Do not contact": "Owner asked not to be contacted; outreach to them is blocked.",
  DUC: "Drilled but uncompleted well: drilled, not yet producing. Often a sign of production coming soon.",
  "Est. value": "The model's estimate of what the interest is worth today.",
  Evidence: "The documents and records an agent used, linked so you can check them.",
  "Henry Hub": "The benchmark US natural gas price, in dollars per million BTU.",
  IRR: "Internal rate of return: the yearly return on the purchase price. Higher is better.",
  Lateral: "The horizontal section of a well drilled sideways through the rock.",
  Lease: "The contract that lets an operator drill on land; several wells can share one lease.",
  MI: "Mineral interest: ownership of the oil and gas under the land.",
  Multiple: "Total cash returned divided by the price paid. 2.0× means you get back twice what you paid.",
  NPV: "Net present value: today's value of all future cash minus the price paid.",
  NRA: "Net royalty acres: a standard size of a royalty interest so different deals can be compared.",
  NRI: "Net revenue interest: the share of well revenue this interest receives (0.10 means 10%).",
  Offer: "The recommended purchase price the model suggests sending to the owner.",
  Operator: "The company that drills and runs the wells.",
  ORRI: "Overriding royalty interest: a share of production revenue tied to a lease, without owning the minerals.",
  Payout: "Months until the purchase price is earned back from cash flow. Shorter is better.",
  Permit: "State approval to drill a new well. New permits signal upcoming activity nearby.",
  Probate: "A court process that transfers a deceased person's assets; heirs are often open to selling.",
  Producing: "A well that reported oil or gas sales recently.",
  PV10: "Value of future cash flows discounted at 10% per year, the industry standard valuation.",
  Qualified: "A target whose score is 70 or higher and that fits your Investment Criteria.",
  RI: "Royalty interest: a share of production revenue without drilling costs.",
  RRC: "Railroad Commission of Texas, the state agency that publishes well, permit and production data.",
  Sample: "Placeholder figures that show how the screen works. Real data replaces them as sources load.",
  Score: "A 1–99 rating that blends IRR, payout, data confidence, seller signals and nearby drilling. 70+ is qualified.",
  "Section grid": "The land survey grid used to locate tracts on the map.",
  "Seller signal": "A public-record hint that an owner may sell, such as an inheritance or absentee owner.",
  "Suspended funds": "Royalty payments an operator is holding because the owner could not be found or paid.",
  Tract: "A defined parcel of land described in a deed or lease.",
  WTI: "West Texas Intermediate, the benchmark US oil price in dollars per barrel.",
};

export const WORKFLOW = [
  { step: "Discover", body: "Find targets: the AI scans public records, the map shows drilling activity, and the explorer ranks every target.", pages: ["/opportunities", "/map", "/market"] },
  { step: "Evaluate", body: "Research the owner, model the value and offer, and approve or reject what the AI found.", pages: ["/owners", "/valuation", "/review"] },
  { step: "Execute", body: "Approve letters to owners, then move each deal through the pipeline to closing.", pages: ["/outreach", "/pipeline"] },
];
