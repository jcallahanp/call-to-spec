# SPEC: Bramble Health Clinics

Calls 1 (latest 2026-12-10). Participants: Marcus Lee (VP Operations, customer), Ana Torres (Integration Engineer, customer), Alex Rivera (Solutions Engineer, vendor)

> The transcript is evidence. This spec is the contract. Build from this file.

## Summary

Bramble's front-desk staff retype Calendly website bookings into athenahealth, costing about two hours a day per clinic across fourteen clinics. Bramble wants new bookings and cancellations created in athenahealth automatically, within one minute, HIPAA compliant and with no lost appointments. A pilot at two clinics is planned for January, followed by rollout to all fourteen.

## Requirements

### R-SYS-1 · Must · functional · agreed

When a new booking is created in Calendly, the system shall create the corresponding appointment in athenahealth automatically.

Acceptance criteria:
- [ ] Given a patient books through the Calendly website scheduler, when the sync runs, then a matching appointment exists in athenahealth with no manual entry by front-desk staff.

Source: call 1, Ana Torres at 00:00:31: "We want new Calendly bookings created in athenahealth automatically, and cancellations too."

### R-SYS-2 · Must · functional · agreed

When a booking is cancelled in Calendly, the system shall cancel the corresponding appointment in athenahealth automatically.

Acceptance criteria:
- [ ] Given a synced booking is cancelled in Calendly, when the sync runs, then the corresponding athenahealth appointment is cancelled with no manual action by staff.

Source: call 1, Ana Torres at 00:00:31: "We want new Calendly bookings created in athenahealth automatically, and cancellations too."

### R-SLA-1 · Must · non-functional · agreed

When a booking is created in Calendly, the system shall create the appointment in athenahealth within one minute.

Acceptance criteria:
- [ ] Given a Calendly booking created at time T, then the appointment is present in athenahealth no later than T + 60 seconds.

Source: call 1, Marcus Lee at 00:00:43: "Realistically within one minute of booking, because same-day slots are common."

### R-VOL-1 · Must · non-functional · agreed

The system shall process around nine hundred bookings per day across all clinics.

Acceptance criteria:
- [ ] Given a day with 900 bookings across all 14 clinics, then every booking is synced to athenahealth and each meets the one-minute target of R-SLA-1.

Source: call 1, Ana Torres at 00:00:54: "Volume is around nine hundred bookings a day across all clinics."

### R-SEC-1 · Must · non-functional · agreed

The system shall authenticate to the athenahealth API using OAuth through Bramble's existing developer account.

Acceptance criteria:
- [ ] Given the integration calls the athenahealth API, then every request is authorised with an OAuth token issued under Bramble's athenahealth developer account.

Source: call 1, Ana Torres at 00:01:02: "athenahealth uses OAuth for its API."

### R-CMP-1 · Must · non-functional · agreed

The system shall handle patient data in a HIPAA-compliant manner.

Acceptance criteria:
- [ ] Given a compliance review before go-live, then Bramble confirms the integration's handling of patient data is HIPAA compliant.
- [ ] Given any vendor touches patient data, then a signed BAA with that vendor exists before any patient data is processed.

Source: call 1, Marcus Lee at 00:01:10: "This is patient data, so it has to be HIPAA compliant, and we'll need a BAA with any vendor that touches it."

### R-ERR-1 · Must · functional · agreed

When athenahealth is unavailable, the system shall hold incoming bookings and replay them once athenahealth is available again, without losing any appointment.

Acceptance criteria:
- [ ] Given athenahealth is down, when Calendly bookings arrive, then they are held and none are dropped.
- [ ] Given athenahealth recovers, then all held bookings are replayed and the count of appointments in athenahealth equals the count of bookings received (0 lost).

Source: call 1, Ana Torres at 00:01:24: "Hold the bookings and replay them when it's back."

### R-RPT-1 · Should · functional · agreed

When each week ends, the system shall email Marcus Lee a count of synced and failed bookings per clinic.

Acceptance criteria:
- [ ] Given a week has ended, then Marcus Lee receives an email listing, for each clinic, the number of synced bookings and the number of failed bookings for that week.

Source: call 1, Marcus Lee at 00:01:45: "A weekly count of synced and failed bookings per clinic, emailed to me."

## Constraints

- **C-1** (compliance): A BAA is required with any vendor that touches patient data.  
  Source: Marcus Lee at 00:01:10: "we'll need a BAA with any vendor that touches it"
- **C-2** (timeline): Start with two pilot clinics in January, then roll out to all fourteen clinics.  
  Source: Marcus Lee at 00:01:33: "We'd like to start with two pilot clinics in January, then roll out to all fourteen."
- **C-3** (technology): Bramble already has an athenahealth developer account, which the integration will use.  
  Source: Ana Torres at 00:01:02: "We already have a developer account."

## Assumptions

- **A-1**: 'January' for the pilot means January 2027, the month following the call. (risk if wrong: Pilot schedule and build plan would be misaligned with the customer's expectation.)
- **A-2**: Each Calendly booking can be attributed to a specific clinic, enabling per-clinic routing in athenahealth and per-clinic reporting. (risk if wrong: Appointments could be created at the wrong clinic and the weekly per-clinic report could not be produced.)
- **A-3**: The one-minute target is measured from booking creation in Calendly to the appointment existing in athenahealth, under normal operation (not during an athenahealth outage). (risk if wrong: Acceptance testing could fail or the SLA could be disputed during outages handled by R-ERR-1.)
- **A-4**: The volume of around nine hundred bookings a day is the total for all fourteen clinics; pilot volume will be lower. (risk if wrong: Capacity planning could be undersized if peak or per-clinic volumes differ significantly.)

## Topic coverage

| Topic | Status | Requirements |
|---|---|---|
| systems | covered | R-SYS-1, R-SYS-2 |
| data | partial | R-SYS-1 |
| volume | covered | R-VOL-1 |
| latency_sla | covered | R-SLA-1 |
| auth_security | partial | R-SEC-1 |
| error_handling | partial | R-ERR-1 |
| compliance | covered | R-CMP-1 |
| budget | missing | - |
| timeline | partial | - |
| success_criteria | partial | R-ERR-1, R-SLA-1 |

## Open questions

- **Q-1** [data] Which booking fields must be mapped from Calendly to athenahealth, and how should patients be matched to existing athenahealth patient records (or created when new)? _Why: Without a field mapping and patient-matching rule, appointments cannot be created correctly and duplicate patients may result._
- **Q-2** [systems] How should reschedules in Calendly be handled, and how do Calendly event types map to athenahealth departments, providers and appointment types per clinic? _Why: Reschedules and clinic/provider routing determine whether the right appointment is updated in the right place._
- **Q-3** [auth_security] How will the integration authenticate to Calendly (account structure, one account or per clinic), and are there security requirements for credential storage and access? _Why: Only athenahealth OAuth was discussed; Calendly access and secret handling are needed to build the connector securely._
- **Q-4** [error_handling] For non-outage failures (e.g. validation errors, slot conflicts), what should happen and who should be alerted and how quickly? How long may bookings be held during an athenahealth outage? _Why: Only the outage case was specified; other failure modes and alerting are needed to guarantee no appointment is lost._
- **Q-5** [budget] What is the budget for the project? _Why: Budget was not discussed and affects scope and solution design._
- **Q-6** [timeline] What is the exact pilot start date, which two clinics are in the pilot, and what is the target date for rollout to all fourteen clinics? _Why: Only 'January' was given; dates and pilot sites are needed for planning._
- **Q-7** [success_criteria] What measurable outcomes define success for the pilot and the full rollout (e.g. reduction in manual retyping time, sync success rate)? _Why: No explicit success criteria were stated, so go/no-go for rollout after the pilot cannot be judged._
