# SPEC: Bramble Health Clinics

Calls 1 (latest 2026-12-10). Participants: Marcus Lee (VP Operations, customer), Ana Torres (Integration Engineer, customer), Alex Rivera (Solutions Engineer, vendor)

> The transcript is evidence. This spec is the contract. Build from this file.

## Summary

Bramble Health Clinics' front-desk staff retype Calendly website bookings into athenahealth by hand, which takes about two hours a day per clinic across fourteen clinics. They want new Calendly bookings and cancellations synced to athenahealth automatically within one minute, with no lost appointments and HIPAA compliance. Same-day slots are common, and they plan a two-clinic pilot in January before rolling out to all fourteen clinics.

## Requirements

### R-SYS-1 · Must · functional · agreed

When a new booking is created in Calendly, the system shall create the corresponding appointment in athenahealth automatically.

Acceptance criteria:
- [ ] Given a patient books through the Calendly website scheduler, when the booking is created, then a matching appointment exists in athenahealth without any manual entry by front-desk staff.

Source: call 1, Ana Torres at 00:00:31: "We want new Calendly bookings created in athenahealth automatically, and cancellations too."

### R-SYS-2 · Must · functional · agreed

When a booking is cancelled in Calendly, the system shall cancel the corresponding appointment in athenahealth automatically.

Acceptance criteria:
- [ ] Given an appointment that was synced from Calendly, when the booking is cancelled in Calendly, then the matching athenahealth appointment is cancelled without manual entry.

Source: call 1, Ana Torres at 00:00:31: "We want new Calendly bookings created in athenahealth automatically, and cancellations too."

### R-SLA-1 · Must · non-functional · agreed

When a booking is created in Calendly, the system shall create the appointment in athenahealth within one minute.

Acceptance criteria:
- [ ] Given athenahealth is available, when a Calendly booking is created, then the appointment appears in athenahealth within 60 seconds of the booking time.

Source: call 1, Marcus Lee at 00:00:43: "Realistically within one minute of booking, because same-day slots are common."

### R-VOL-1 · Must · non-functional · agreed

The system shall handle around 900 bookings per day across all fourteen clinics while meeting the one-minute sync target.

Acceptance criteria:
- [ ] Given a load of 900 bookings in one day spread across 14 clinics, when they are processed, then every booking is synced to athenahealth and each meets the 60-second target.

Source: call 1, Ana Torres at 00:00:54: "Volume is around nine hundred bookings a day across all clinics."

### R-SEC-1 · Must · non-functional · agreed

The system shall authenticate to the athenahealth API using OAuth.

Acceptance criteria:
- [ ] Given the integration calls the athenahealth API, when a request is made, then it is authorized with an OAuth token issued under Bramble's existing athenahealth developer account.

Source: call 1, Ana Torres at 00:01:02: "athenahealth uses OAuth for its API."

### R-CMP-1 · Must · non-functional · agreed

The system shall handle all patient data in compliance with HIPAA.

Acceptance criteria:
- [ ] Given the integration processes patient booking data, when it is reviewed against HIPAA requirements, then the review finds the integration compliant before go-live.
- [ ] Given any vendor touches the patient data, when the integration goes live, then a signed BAA is in place with that vendor.

Source: call 1, Marcus Lee at 00:01:10: "This is patient data, so it has to be HIPAA compliant"

### R-ERR-1 · Must · functional · agreed

When athenahealth is unavailable, the system shall hold incoming bookings and replay them to athenahealth once it is available again.

Acceptance criteria:
- [ ] Given athenahealth is down, when Calendly bookings arrive, then they are held. When athenahealth is back, then every held booking is created in athenahealth.

Source: call 1, Ana Torres at 00:01:24: "Hold the bookings and replay them when it's back."

### R-ERR-2 · Must · non-functional · agreed

The system shall not lose any booking received from Calendly.

Acceptance criteria:
- [ ] Given N bookings and cancellations are received from Calendly in a test period that includes an athenahealth outage, when the period ends, then all N are present in athenahealth or reported as failed, with 0 lost.

Source: call 1, Ana Torres at 00:01:24: "We can't lose a single appointment."

### R-RPT-1 · Should · functional · agreed

The system shall email Marcus Lee a weekly report with the count of synced and failed bookings per clinic.

Acceptance criteria:
- [ ] Given one week of sync activity, when the weekly report is sent, then Marcus Lee receives an email listing synced and failed booking counts for each clinic.
- [ ] The per-clinic counts in the report match the counts recorded in the integration's logs for that week.

Source: call 1, Marcus Lee at 00:01:45: "A weekly count of synced and failed bookings per clinic, emailed to me."

## Constraints

- **C-1** (compliance): A BAA is required with any vendor that touches patient data.  
  Source: Marcus Lee at 00:01:10: "we'll need a BAA with any vendor that touches it."
- **C-2** (technology): Bramble already has an athenahealth developer account, and the integration should use it.  
  Source: Ana Torres at 00:01:02: "We already have a developer account."
- **C-3** (timeline): The rollout starts with two pilot clinics in January and then extends to all fourteen clinics.  
  Source: Marcus Lee at 00:01:33: "We'd like to start with two pilot clinics in January, then roll out to all fourteen."

## Assumptions

- **A-1**: 'January' for the pilot means January 2027, the month after this call (2026-12-10). (risk if wrong: The project plan and build schedule would target the wrong pilot date.)
- **A-2**: Calendly exposes bookings and cancellations to the integration in a way that can support the one-minute target, for example through webhooks. (risk if wrong: If only polling or batch export is available, the one-minute latency may not be achievable.)
- **A-3**: Each Calendly booking can be mapped to the correct clinic and athenahealth department or provider. (risk if wrong: Appointments could be created at the wrong clinic, and per-clinic reporting would be inaccurate.)
- **A-4**: The one-minute target is measured from booking creation in Calendly to the appointment existing in athenahealth, and applies only while athenahealth is available. (risk if wrong: The SLA could be judged as missed during outages, or measured from a different start point.)

## Topic coverage

| Topic | Status | Requirements |
|---|---|---|
| systems | covered | R-SYS-1, R-SYS-2 |
| data | partial | R-SYS-1, R-SYS-2 |
| volume | partial | R-VOL-1 |
| latency_sla | covered | R-SLA-1 |
| auth_security | partial | R-SEC-1 |
| error_handling | partial | R-ERR-1, R-ERR-2 |
| compliance | partial | R-CMP-1 |
| budget | missing | - |
| timeline | partial | - |
| success_criteria | partial | - |

## Open questions

- **Q-1** [budget] What is the budget for this integration? _Why: Budget was not discussed, and it constrains the architecture, hosting and vendor choices._
- **Q-2** [timeline] What are the exact pilot start date, the two pilot clinics, and the target date for full rollout to all fourteen clinics? _Why: Only 'January' was given for the pilot, with no date for full rollout._
- **Q-3** [success_criteria] How will success be measured, for example a target cut in the roughly two hours a day per clinic of manual entry, or a maximum sync failure rate? _Why: No measurable success criteria were agreed for pilot sign-off._
- **Q-4** [data] Which booking fields must map to athenahealth, and how should patients be matched: existing patient lookup, or creating new patients? _Why: Field mapping and patient matching define the core data transformation and the risk of duplicate patient records._
- **Q-5** [data] Should reschedules in Calendly be synced, and how should they be handled? _Why: Only new bookings and cancellations were mentioned. Reschedules may otherwise go unsynced._
- **Q-6** [data] How do Calendly event types or calendars map to the fourteen clinics and to athenahealth departments or providers? _Why: This mapping is needed to create appointments in the right place and to report per clinic._
- **Q-7** [auth_security] How should the integration authenticate to Calendly, and what are the security requirements for stored patient data and credentials (encryption, access control, audit logging)? _Why: Only athenahealth OAuth was discussed, and HIPAA requires safeguards for PHI the integration handles._
- **Q-8** [error_handling] How should non-outage failures be handled, such as validation errors or a slot that is unavailable in athenahealth, and who should be alerted and how quickly? _Why: Only athenahealth downtime was covered. Other failures need a defined path so no appointment is lost._
- **Q-9** [volume] What is the peak booking rate, for example per hour or at morning open, and is growth expected beyond about 900 bookings a day? _Why: Peak load, not the daily average, drives sizing for the one-minute target._
- **Q-10** [compliance] Are there HIPAA-related requirements on data retention, audit logs, or where data may be hosted? _Why: These shape the logging and hosting design and the BAA scope._
