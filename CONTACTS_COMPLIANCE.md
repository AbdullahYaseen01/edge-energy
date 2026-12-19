# Contact discovery: compliance controls

Week 4 finds and verifies mailing addresses, phone numbers and emails for owners on **Qualified** or **Watchlist** opportunities. This file lists what the code enforces, what is stubbed, and what counsel must review before any paid provider is switched on or any owner is contacted.

**This is not legal advice.** The controls below are engineering safeguards; they do not by themselves make outreach lawful.

## Commands

```bash
python -m agents contacts run [--limit N] [--dry-run]   # discover + verify; --dry-run calls no provider and writes nothing
python -m agents contacts report                        # cost per call and per owner, by UTC day, provider and operation
```

## Enforced in code

| Control | Where |
| --- | --- |
| **Scope.** Only owners on an active opportunity (`opportunities.active`) whose latest `opportunity_scores.status` is `qualified` or `watchlist`. | `agents/contacts/repository.py` `PostgresRepository.scoped_owners` |
| **Provenance on every row.** `source`, `source_ref` (provider request refs), `obtained_at` and `permissible_use` (from config) are set on every `contacts` insert and refresh. | `agents/contacts/run.py` `ContactRunner._store`; `agents/contacts/models.py` `ContactRecord` |
| **Owner Do Not Contact.** Owners with `owners.do_not_contact = true`, or whose id or normalized name is on `dnc_list` (kind `owner`), are skipped before any provider call. Heirs are checked the same way. | `agents/contacts/compliance.py` `DncList.blocks_owner`; `run.py` `ContactRunner.targets` |
| **Value Do Not Contact.** Any phone, email or address whose normalized value is on `dnc_list` is not stored or validated; an existing row is marked (`dnc_status = internal_dnc`/`national_dnc`, `opted_out` for `opt_out` entries). Entries past `expires_at` are ignored. | `compliance.py` `DncList`; `run.py` `ContactRunner.lookup`; `normalize.py` |
| **Opt-outs are permanent.** A value already `opted_out` is skipped by later lookups, and the upsert keeps `opted_out = contacts.opted_out OR EXCLUDED.opted_out`, so no lookup can clear it. Lookups never change `consent_status`. | `run.py` `ContactRunner.lookup`; `repository.py` `upsert_contact` |
| **Phones.** `line_type` (mobile/landline/voip/unknown) is recorded. `dnc_status` is `internal_dnc` when on the internal list, otherwise `not_scrubbed` until a real National DNC scrub exists. | `run.py` `_store`; `compliance.py` `phone_dnc_status` |
| **`may_call(contact) -> (bool, reason)`.** False unless the contact is a phone, not opted out, `dnc_status = 'clear'` from a scrub no older than 31 days, and line type is known. It permits a *manual* call only; for mobiles the reason repeats that autodialed, prerecorded or text contact needs prior express written consent. | `compliance.py` `may_call` |
| **No automated outreach.** There is no dialer, SMS, voice or email-sending code in `agents/contacts/`. Contact data is for human review. | whole package |
| **Email.** `consent_status` defaults to `none`; only a person may record consent. Email validation result is evidence only. | `models.py`, `repository.py` |
| **Deceased owners.** A decedent (`owners.is_deceased`) is never looked up and their address is never used. Heirs named in `probate_cases.heirs` that exist as (living) owners are looked up instead and their contacts carry `for_heir_of = <decedent id>`; heirs with no owner record are reported by name only. | `run.py` `ContactRunner.targets` |
| **Budgets.** Before every billable call the daily and monthly USD caps (`config.yaml` `budgets`) are checked against today's and this month's `contact_provider_usage`; a call that would pass a cap stops the run. Every billed call is logged with provider, operation, owner, cost and request ref. | `compliance.py` `Budget`; `run.py` `ContactRunner._bill` |
| **Verification is explained.** Each stored contact gets a `contact_verifications` row with status, confidence and an evidence dict (document match with document id, provider agreement, recency, validator result, caps). | `agents/contacts/verify.py` `verify_contact` |
| **Access.** Contact data is visible only to analysts and admins and profile views are logged in `pii_access_log` (Week 3 app controls; unchanged here). | app layer |

Verification weights: recorded document address 0.40, provider agreement 0.30, recency 0.20, validator 0.10. `verified` >= 0.75, `likely` >= 0.45, else `unverified`. NCOA move caps an address at 0.30; an invalid/undeliverable result caps at 0.10. Thresholds are in `agents/contacts/config.yaml`.

## Stubbed

- **Paid providers.** Every category (`skip_trace`, `address`, `phone`, `email`) uses the deterministic `Mock*` classes in `agents/contacts/providers.py`. Mock phones are fictional 555-01xx numbers and emails use `example.com`. Mock costs in `config.yaml` ($0.15 skip trace, $0.01 address, $0.008 phone, $0.005 email) are **placeholders** for budgeting. To add a real provider: implement the category Protocol, register a factory in `REGISTRY`, and name it in `config.yaml`.
- **National DNC scrub.** `NationalDncChecker` (`providers.py`) is the interface; `MockNationalDnc` always returns `not_scrubbed`, so `may_call` refuses every number today. A real scrub needs the org's own Subscription Account Number (SAN) from telemarketing.donotcall.gov, annual area-code fees, and re-scrubbing at least every 31 days. State DNC lists (Texas has its own) and reassigned-number checks (FCC Reassigned Numbers Database) are not implemented.
- **NCOA / CASS.** The mock address validator fakes deliverability and moves; real CASS/NCOA requires a licensed provider.
- **Opt-out capture.** There is no UI or inbound handler yet that writes `contacts.opted_out` / `dnc_list` from an owner's request; staff must add them.
- **Retention.** No purge of contact data for owners who leave scope.

## Counsel review checklist

- [ ] **TCPA (47 U.S.C. 227, 47 CFR 64.1200).** Is offer-to-purchase outreach "telephone solicitation"? Consent needed for calls/texts to mobiles using an ATDS or prerecorded voice; calling-hour limits; internal DNC policy requirements; reassigned-number safe harbor.
- [ ] **Telemarketing Sales Rule (16 CFR 310)** and National DNC Registry: whether a SAN is required for our use case; 31-day scrub cadence; record-keeping.
- [ ] **State telemarketing / DNC laws**: Texas Bus. & Com. Code ch. 304 (Texas no-call list) and ch. 302 (registration), Louisiana R.S. 45:844 and others for every state where owners live.
- [ ] **CAN-SPAM** for any email: identification, physical address, working opt-out honored within 10 business days; whether consent should be required anyway.
- [ ] **FCRA.** Confirm skip-trace data is not a "consumer report" in our use, or that use stays within a permissible purpose; no use for eligibility decisions.
- [ ] **GLBA and DPPA permissible purpose.** Confirm the `permissible_use` text in `config.yaml` matches an allowed purpose under each provider's contract and the data's GLBA/DPPA restrictions.
- [ ] **State privacy laws**: Texas Data Privacy and Security Act (TDPSA), plus CCPA/CPRA and other state laws for owners resident there — notices, data subject rights (access, deletion, opt-out), data broker interactions, retention.
- [ ] **Provider terms of service**: permitted use, resale/storage limits, retention, audit rights, required end-user certifications.
- [ ] **Deceased owners and heirs**: appropriateness and timing of contacting heirs, probate status, and wording for estate outreach.
- [ ] **Internal DNC and opt-out policy**: written policy, training, how requests are captured and how long entries last (`expires_at`).
- [ ] **Data security and access**: who can see contact data, logging (`pii_access_log`), breach notification obligations.
